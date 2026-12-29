"""Audit the same scoring function used by the target CLI, with held-out outcomes."""

import hashlib
import json
import sys
from collections import Counter
from itertools import combinations
from pathlib import Path
from statistics import mean

from download import REV, ROOT, catalogs
from scipy.stats import binomtest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from experiment.target import scores


def digest(data):
    return hashlib.sha256(data).hexdigest()


def panel(name, agents, size):
    records = {}
    candidates = set()
    kinds = Counter()
    missing = []
    hashes = {}
    for agent in agents:
        base = ROOT / "data" / name / agent
        path = base / "results/results.json"
        if path.exists():
            d = json.loads(path.read_bytes())
            assert isinstance(d["resolved"], list)
            solved = set(d["resolved"])
            ids = frozenset(d.get("generated", []) + d["no_generation"])
            kind = (
                "lists"
                if "generated" not in d
                else "partial"
                if len(ids) != size
                else "full"
            )
        else:
            path = base / "per_instance_details.json"
            if not path.exists():
                missing.append(agent)
                continue
            d = json.loads(path.read_bytes())
            assert all(type(x["resolved"]) is bool for x in d.values())
            ids = frozenset(d)
            solved = {i for i, v in d.items() if v["resolved"]}
            kind = "details"
        if len(ids) == size:
            candidates.add(ids)
        elif kind == "details":
            raise ValueError("partial per-instance data")
        kinds[kind] += 1
        records[agent] = solved
        hashes[agent] = digest(path.read_bytes())
    assert len(candidates) == 1
    ids = candidates.pop()
    assert all(s <= ids for s in records.values())
    return (
        ids,
        records,
        {
            "kinds": dict(kinds),
            "missing": missing,
            "agents": len(records),
            "tasks": len(ids),
            "hash": digest(json.dumps(hashes, sort_keys=True).encode()),
        },
    )


def repo(t):
    return t.rsplit("-", 1)[0]


def evaluate(train, source, target, dest, project):
    assert train.isdisjoint(target)
    local = {t for t in train if repo(t) == project}
    if len(local) < 10 or len(target) < 5:
        return
    agents = sorted(source.keys() & dest.keys())
    # No evaluation label enters score construction.
    estimates = [
        scores(
            len(source[a] & local),
            len(source[a] & (train - local)),
            len(local),
            len(train - local),
        )
        for a in agents
    ]
    pairs = list(combinations(range(len(agents)), 2))
    close = [
        (i, j)
        for i, j in pairs
        if abs(estimates[i]["overall"] - estimates[j]["overall"]) * 100 <= 2
    ]
    actual = [len(dest[a] & target) for a in agents]

    def measure(pairs):
        result = {
            "train": len(train),
            "local": len(local),
            "test": len(target),
            "agents": len(agents),
            "pairs": len(pairs),
        }
        different = sum(actual[i] != actual[j] for i, j in pairs)
        result["different"] = different
        for key in estimates[0]:
            loss = correct = ties = 0
            for i, j in pairs:
                delta = actual[i] - actual[j]
                diff = estimates[i][key] - estimates[j][key]
                if not delta:
                    continue
                if not diff:
                    loss += abs(delta)
                    correct += 1
                    ties += 1
                elif (diff > 0) == (delta > 0):
                    correct += 2
                else:
                    loss += 2 * abs(delta)
            result[key] = {
                "regretPP": 50 * loss / len(target) / len(pairs),
                "accuracy": correct / (2 * different) if different else None,
                "ties": ties,
            }
        return result

    overall = measure(pairs)
    overall["top"] = {}
    for key in estimates[0]:
        best = max(r[key] for r in estimates)
        leaders = [i for i, r in enumerate(estimates) if r[key] == best]
        overall["top"][key] = {
            "agents": [agents[i] for i in leaders],
            "regretPP": 100
            * (max(actual) - mean(actual[i] for i in leaders))
            / len(target),
        }
    return overall, measure(close) if close else None


def collect(folds):
    data = summarize({p: [r[0] for r in rows] for p, rows in folds.items()})
    data["withinTwoPP"] = summarize(
        {p: [r[1] for r in rows if r[1]] for p, rows in folds.items()}
    )
    return data


def summarize(folds):
    byRepo = {}
    for project, rows in sorted(folds.items()):
        if not rows:
            continue
        byRepo[project] = {}
        for key in ["overall", "local", "weighted"]:
            acc = [r[key]["accuracy"] for r in rows if r[key]["accuracy"] is not None]
            byRepo[project][key] = {
                "regretPP": mean(r[key]["regretPP"] for r in rows),
                "accuracy": mean(acc) if acc else None,
            }
    stats = {}
    for key in ["overall", "local", "weighted"]:
        acc = [
            r[key]["accuracy"]
            for r in byRepo.values()
            if r[key]["accuracy"] is not None
        ]
        stats[key] = {
            "regretPP": mean(r[key]["regretPP"] for r in byRepo.values()),
            "accuracy": mean(acc) if acc else None,
        }
        if key != "weighted":
            gaps = [
                r[key]["regretPP"] - r["weighted"]["regretPP"] for r in byRepo.values()
            ]
            wins = sum(g > 1e-12 for g in gaps)
            losses = sum(g < -1e-12 for g in gaps)
            stats[key].update(
                weightedWins=wins,
                weightedLosses=losses,
                p=binomtest(wins, wins + losses).pvalue if wins + losses else 1,
            )
    return {
        "summary": stats,
        "byRepo": byRepo,
        "folds": {p: r for p, r in folds.items() if r},
    }


def main():
    names = catalogs()
    panels = {
        n: panel(n, names[n], k)
        for n, k in {"verified": 500, "lite": 300, "test": 2294}.items()
    }
    ids, source, _ = panels["verified"]
    repos = sorted(set(map(repo, ids)))
    groups = {
        p: sorted((t for t in ids if repo(t) == p), key=lambda t: digest(t.encode()))
        for p in repos
    }
    out = {"revision": REV, "sources": {n: v[2] for n, v in panels.items()}}
    folds = {p: [] for p in repos}
    for k in range(5):
        holdout = {t for g in groups.values() for t in g[k::5]}
        for p, g in groups.items():
            row = evaluate(ids - holdout, source, set(g) & holdout, source, p)
            if row:
                folds[p].append(row)
    out["verified"] = collect(folds)
    for n in ("lite", "test"):
        unseen, dest, _ = panels[n]
        unseen = unseen - ids
        if n == "test":
            unseen = unseen - panels["lite"][0]
        folds = {p: [] for p in repos}
        for p in repos:
            row = evaluate(ids, source, {t for t in unseen if repo(t) == p}, dest, p)
            if row:
                folds[p].append(row)
        out[n] = collect(folds)
        out[n]["unseen"] = len(unseen)
    for name in panels:
        print(
            name,
            out["sources"][name]["kinds"],
            out[name]["summary"],
            len(out[name]["byRepo"]),
        )
    top = {}
    for name in panels:
        folds = {
            p: [r.pop("top") for r in rows] for p, rows in out[name]["folds"].items()
        }
        top[name] = {
            "folds": folds,
            "regretPP": {
                k: mean(mean(r[k]["regretPP"] for r in rows) for rows in folds.values())
                for k in ("overall", "local", "weighted")
            },
        }
        print("top", name, top[name]["regretPP"])
    path = Path(__file__).with_name("results.json")
    if "--record" in sys.argv:
        with path.open("x") as f:
            json.dump(out, f, indent=2)
            f.write("\n")
    else:
        assert out == json.loads(path.read_text())

    top_path = path.with_name("top.json")
    if "--record-top" in sys.argv:
        with top_path.open("x") as f:
            json.dump(top, f, indent=2)
            f.write("\n")
    else:
        assert top == json.loads(top_path.read_text())


if __name__ == "__main__":
    main()
