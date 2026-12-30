"""Pairwise fixed-budget rank preservation against the released Harbor mean."""

import hashlib
import json
import subprocess
import sys
from collections import defaultdict
from itertools import combinations
from pathlib import Path
from statistics import median

from download import CACHE, REV, fetch, individual

ROOT = Path(__file__).resolve().parents[2]
WHEEL = "https://files.pythonhosted.org/packages/b0/d4/4b1221630e5bb1d84b831ee3d5deff549226fe14cd1bbeb91e007e8424fd/harbor-0.32.0-py3-none-any.whl"


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


def reference():
    wheel = CACHE / WHEEL.split("/")[-1]
    if not wheel.exists():
        subprocess.run(
            ["curl", "-fsSL", "--retry", "3", WHEEL, "-o", str(wheel)], check=True
        )
    if (
        hashlib.sha256(wheel.read_bytes()).hexdigest()
        != "bc21f087da35b3c9f6d4b09023c9f5927149376baa8e01e94aff63bba3d7a3e5"
    ):
        raise ValueError("Harbor wheel hash mismatch")
    sys.path.insert(0, str(wheel))
    import harbor.metrics.mean as metric

    assert metric.__file__.startswith(str(wheel) + "/")
    return metric.Mean()


def normalize(data):
    agents = {}
    used = set()
    fallbacks = {}
    versions = {}
    for path, jobs in data.items():
        name = path.split("/")[-1]
        values = {}

        def insert(t, v, values=values):
            if v is not None and (v not in (0, 1) or values.get(t) not in (None, v)):
                raise ValueError("Conflicting or nonbinary outcome")
            if v is not None:
                values[t] = int(v)
            else:
                values.setdefault(t, None)

        tags = set()
        for folder, d in jobs.items():
            if not d or "stats" not in d:
                rows = individual(folder)
                if len(rows) != 445:
                    raise ValueError("Incomplete fallback records: " + name)
                fallbacks[name] = {
                    "recovered": len(rows),
                    "missing": 445 - len(rows),
                    "reason": "no_stats" if d else "no_job_result",
                }
                for trial, reward in rows:
                    insert(trial, reward)
                continue
            for k, e in d["stats"]["evals"].items():
                tags.add(k.split("__")[-1])
                for ids in e["exception_stats"].values():
                    for t in ids:
                        insert(t, None)
                for score, ids in e["reward_stats"]["reward"].items():
                    for t in ids:
                        insert(t, float(score))
        assert values and used.isdisjoint(values)
        used.update(values)
        agents[name] = values
        if tags != {"terminal-bench"}:
            versions[name] = sorted(tags)
    return agents, fallbacks, versions


def make_panel(agents, scored):
    panel = {}
    for name, rows in agents.items():
        groups = defaultdict(list)
        for trial in sorted(rows, key=digest):
            v = rows[trial]
            if scored and v is None:
                continue
            task, sep, suffix = trial.rpartition("__")
            assert task and sep and suffix
            groups[task].append(v or 0)
        panel[name] = {t: s[:5] for t, s in groups.items() if len(s) >= 5}
    return panel


def streams(panel):
    for a, b in combinations(sorted(panel), 2):
        tasks = sorted(panel[a].keys() & panel[b].keys(), key=digest)
        if len(tasks) < 30:
            continue

        def stream(name, tasks=tasks):
            return [panel[name][t][i] for i in range(5) for t in tasks]

        yield a, b, tasks, stream(a), stream(b)


def rank(d):
    return "a" if d < 0 else "b" if d > 0 else "tie"


def summarize(rows):
    planned = sum(x["planned"] for x in rows)
    saved = sum(x["saved"] for x in rows)
    non_ties = [x for x in rows if x["next"] != "tie"]
    return {
        "pairs": len(rows),
        "requests": planned,
        "saved": saved,
        "savedFraction": saved / planned if planned else None,
        "medianSaved": median(x["saved"] / x["planned"] for x in rows)
        if rows
        else None,
        "identical": sum(x["prediction"] == x["reference"] for x in rows),
        "decided": sum(x["prediction"] != "tie" for x in rows),
        "nextNonTies": len(non_ties),
        "nextAccuracy": sum(
            0.5 if x["prediction"] == "tie" else int(x["prediction"] == x["next"])
            for x in non_ties
        )
        / len(non_ties)
        if non_ties
        else None,
    }


def static_control(panel, results, avg):
    """Post-hoc same-total comparison. No pair's outcome sets its own cutoff."""
    total = sum(r["planned"] // 2 for r in results)
    used = total - sum(r["saved"] // 2 for r in results)
    allocations = [divmod(r["planned"] // 2 * used, total) for r in results]
    counts = [q for q, _ in allocations]
    order = sorted(
        range(len(counts)),
        key=lambda i: (-allocations[i][1], results[i]["a"], results[i]["b"]),
    )
    for i in order[: used - sum(counts)]:
        counts[i] += 1
    assert sum(counts) == used
    control = []
    for (a, b, tasks, x, y), row, k in zip(
        streams(panel), results, counts, strict=True
    ):
        assert (a, b) == (row["a"], row["b"]) and 0 < k <= 4 * len(tasks)
        control.append(
            {
                **row,
                "prediction": rank(avg(y[:k]) - avg(x[:k])),
                "saved": row["planned"] - 2 * k,
            }
        )
    return {
        "all": summarize(control),
        "withinTwoPP": summarize([r for r in control if r["close"]]),
        "opposite": sum(
            "tie" not in (r["prediction"], r["reference"])
            and r["prediction"] != r["reference"]
            for r in control
        ),
    }


def audit(panel, metric, control=False):
    payload = "".join(
        json.dumps(["".join(map(str, v[: -len(tasks)])) for v in (x, y)]) + "\n"
        for a, b, tasks, x, y in streams(panel)
    )
    p = subprocess.run(
        ["node", "benchmark/stop/replay.mjs"],
        input=payload,
        capture_output=True,
        text=True,
        check=True,
        cwd=ROOT,
    )
    results = []

    def avg(s):
        return metric.compute([{"reward": v} for v in s])["mean"]

    for line, (a, b, tasks, x, y) in zip(
        p.stdout.splitlines(), streams(panel), strict=True
    ):
        observed = json.loads(line)
        n = len(tasks) * 4
        delta = avg(y[:n]) - avg(x[:n])
        next_delta = avg(y[n:]) - avg(x[n:])
        assert observed["plannedPairs"] == n
        assert observed["rank"] == rank(delta)
        done = observed["observedPairs"]
        assert done + observed["skippedPairs"] == n
        margin = sum(y[:done]) - sum(x[:done])
        assert margin == observed["margin"]
        lo, hi = observed["finalDeltaBoundsPP"]
        assert lo - 1e-10 <= 100 * delta <= hi + 1e-10
        assert done == n or abs(margin) > n - done
        assert abs(margin - y[done - 1] + x[done - 1]) <= n - done + 1
        results.append(
            {
                "a": a,
                "b": b,
                "planned": n * 2,
                "saved": 2 * (n - done),
                "prediction": observed["rank"],
                "reference": rank(delta),
                "next": rank(next_delta),
                "close": abs(sum(y[:n]) - sum(x[:n])) * 100 <= 2 * n,
            }
        )
    assert results
    matched = [
        r
        for r in results
        if r["a"].count("__") == r["b"].count("__") == 1
        and r["a"].split("__")[1].casefold() == r["b"].split("__")[1].casefold()
    ]
    return {
        **({"sameModelName": summarize(matched)} if control else {}),
        **({"uniformBudget": static_control(panel, results, avg)} if control else {}),
        "all": summarize(results),
        "withinTwoPP": summarize([x for x in results if x["close"]]),
        "participating": len({x[k] for x in results for k in ("a", "b")}),
        "digest": digest(json.dumps(results, sort_keys=True)),
    }


def main():
    if not __debug__:
        raise RuntimeError("Verification requires assertions")
    data = fetch()
    metric = reference()
    agents, fallbacks, tags = normalize(data)
    report = {
        "revision": REV,
        "normalization": digest(json.dumps(agents, sort_keys=True)),
        "submissions": len(agents),
        "individual": fallbacks,
        "otherLabels": tags,
        "uniqueTrials": sum(map(len, agents.values())),
        "exceptionOnly": sum(
            v is None for rows in agents.values() for v in rows.values()
        ),
    }
    single = {path.split("/")[-1] for path, jobs in data.items() if len(jobs) == 1}
    for name, scored in [("all", False), ("scoresOnly", True)]:
        panel = make_panel(agents, scored)
        report[name] = audit(panel, metric, control=True)
        report[name]["sameLabel"] = audit(
            {a: v for a, v in panel.items() if a not in tags}, metric
        )["all"]
        report[name]["singleJobSameLabel"] = audit(
            {a: v for a, v in panel.items() if a in single and a not in tags}, metric
        )["all"]
        print(name, report[name])
    print(report["uniqueTrials"], report["exceptionOnly"], fallbacks)
    dest = Path(__file__).with_name("results.json")
    if "--record" in sys.argv:
        with dest.open("x") as f:
            json.dump(report, f, indent=2)
            f.write("\n")
    else:
        assert report == json.loads(dest.read_text())


if __name__ == "__main__":
    main()
