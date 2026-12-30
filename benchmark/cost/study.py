"""Replay measured costs across deterministic trial orders, without model calls."""

import json
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from statistics import median
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "benchmark" / "stop"), str(ROOT / "benchmark")]
from audit import audit, digest, make_panel, normalize, reference
from download import RAW, TREE, fetch, get
from skills.audit import download, selected

SEEDS = 200


def complete(rows, repeats):
    by_task = defaultdict(lambda: [[], []])
    for task, side, entry in rows:
        by_task[task][side].append(entry)
    return {
        k: arms
        for k, arms in by_task.items()
        if all(len(arm) == repeats for arm in arms)
    }


def skills():
    download()
    groups = defaultdict(list)
    for r in selected():
        groups[r["model"]].append(
            (
                r["task"],
                int(r["mode"] == "with"),
                {
                    "id": r["id"],
                    "success": int(r["status"] == "pass"),
                    "ms": round(r["seconds"] * 1000),
                    "tokens": r["tokens"],
                },
            )
        )
    return {k: complete(v, 3) for k, v in groups.items()}


def terminal(data, include_missing=False):
    rows = []
    coverage = {}
    for path, jobs in data.items():
        name = path.split("/")[-1]
        if name not in ("Crux__Claude-Opus-4.6", "WozCode__Claude-Opus-4.6"):
            continue
        side = int(name.startswith("WozCode"))
        expected = ["claude-code-enhanced", "claude-wozcode-plugin"][side]
        (folder,) = jobs
        counts = Counter()
        for item in get(TREE + quote(folder)):
            if item["type"] != "directory":
                continue
            r = get(RAW + quote(item["path"]) + "/result.json")
            counts["all"] += 1
            agent = r["agent_info"]["name"]
            if agent != expected:
                counts["mixed_" + agent] += 1
                continue
            reward = ((r.get("verifier_result") or {}).get("rewards") or {}).get(
                "reward"
            )
            if reward not in (0, 1):
                counts["noScore"] += 1
                continue
            a = r.get("agent_result") or {}
            usage = [a.get(k) for k in ("n_input_tokens", "n_output_tokens")]
            missing = (
                any(type(v) is not int or v < 0 for v in usage)
                or not r.get("started_at")
                or not r.get("finished_at")
            )
            if missing:
                counts["noUsage"] += 1
                if not include_missing:
                    continue
            elapsed = datetime.fromisoformat(r["finished_at"]) - datetime.fromisoformat(
                r["started_at"]
            )
            counts["usable"] += 1
            rows.append(
                (
                    r["task_name"],
                    side,
                    {
                        "id": r["trial_name"],
                        "success": int(reward),
                        "tokens": None if missing else sum(usage),
                        "ms": round(elapsed.total_seconds() * 1000),
                    },
                )
            )
        coverage[name] = dict(counts)
    return complete(rows, 5), coverage


def ordered(panel, seed):
    def order(s):
        return digest(f"{seed}/{s}")

    tasks = sorted(panel, key=order)
    arms = [
        [sorted(side, key=lambda r: order(r["id"])) for side in panel[t]] for t in tasks
    ]
    return [[left[i], right[i]] for i in range(len(arms[0][0])) for left, right in arms]


def statistics(values):
    return {"min": min(values), "median": median(values), "max": max(values)}


def measure(panel, adaptive=False):
    assert panel
    lines = "".join(
        json.dumps(
            {"rows": ordered(panel, i), "size": len(panel), "adaptive": adaptive}
        )
        + "\n"
        for i in range(SEEDS)
    )
    run = subprocess.run(
        ["node", "benchmark/cost/replay.mjs"],
        cwd=ROOT,
        text=True,
        input=lines,
        capture_output=True,
        check=True,
    )
    samples = defaultdict(list)
    totals = {}
    ranks = set()
    for i, line in zip(range(SEEDS), run.stdout.splitlines(), strict=True):
        rows = ordered(panel, i)
        if adaptive:
            size = len(panel)
            order = sorted(range(size), key=lambda j: sum(r["tokens"] for r in rows[j]))
            rows = rows[:size] + [
                rows[j + i] for j in range(size, len(rows), size) for i in order
            ]
        d = json.loads(line)
        margin = sum(b["success"] - a["success"] for a, b in rows)
        assert d["rank"] == ("b" if margin > 0 else "a" if margin < 0 else "tie")
        ranks.add(d["rank"])
        n = d["observedPairs"]
        assert d["usage"]["calls"] == 2 * n
        for k in ("tokens", "ms", "calls"):

            def cost(subset, k=k):
                return (
                    2 * len(subset)
                    if k == "calls"
                    else sum(x[k] for row in subset for x in row)
                )

            total = cost(rows)
            assert total == totals.setdefault(k, total) and total > 0
            assert cost(rows[:n]) == d["usage"][k]
            samples[k].append(100 * cost(rows[n:]) / total)
    assert len(ranks) == 1
    if not adaptive:
        alternative, values = measure(panel, True)
        assert (
            alternative["rank"] == next(iter(ranks)) and alternative["totals"] == totals
        )
        differences = {}
        for key, xs in values.items():
            diff = [x - y for x, y in zip(xs, samples[key], strict=True)]
            differences[key] = {
                "better": sum(v > 0 for v in diff),
                "worse": sum(v < 0 for v in diff),
                "equal": diff.count(0),
                "deltaPP": statistics(diff),
            }
        extra = {"firstRoundTokens": alternative, "paired": differences}
    else:
        extra = {}
    result = {
        **extra,
        "tasks": len(panel),
        "rank": ranks.pop(),
        "seeds": SEEDS,
        "totals": totals,
        "savedPercent": {k: statistics(v) for k, v in samples.items()},
        "digest": digest(json.dumps(samples, sort_keys=True)),
    }

    return (result, samples) if adaptive else result


def missing_check(panel):
    cases = [ordered(panel, i) for i in range(SEEDS)]
    lines = "".join(
        json.dumps({"rows": rows, "size": len(panel), "adaptive": adaptive}) + "\n"
        for rows in cases
        for adaptive in [False, True]
    )
    r = subprocess.run(
        ["node", "benchmark/cost/replay.mjs"],
        cwd=ROOT,
        text=True,
        input=lines,
        capture_output=True,
        check=True,
    )
    outputs = list(map(json.loads, r.stdout.splitlines()))
    assert len(outputs) == 2 * SEEDS
    fallback = 0
    for rows, fixed, adaptive in zip(cases, outputs[::2], outputs[1::2], strict=True):
        missing = any(x["tokens"] is None for row in rows[: len(panel)] for x in row)
        assert missing == (adaptive["policy"] == "input-missing-usage")
        if missing:
            assert fixed["usage"]["tokens"] is None
            assert {**adaptive, "policy": "input"} == fixed
            fallback += 1
    return {
        "tasks": len(panel),
        "calls": len(cases[0]) * 2,
        "missingTokens": sum(x["tokens"] is None for row in cases[0] for x in row),
        "seeds": SEEDS,
        "fallback": fallback,
    }


def main():
    if not __debug__:
        raise RuntimeError("assertions required")
    data = fetch()
    panel, coverage = terminal(data)
    print(coverage, len(panel), flush=True)
    report = {
        "includingMissing": missing_check(terminal(data, True)[0]),
        "coverage": coverage,
        "terminal": measure(panel),
        "skills": {k: measure(v) for k, v in skills().items()},
    }
    agents, _, _ = normalize(data)
    original = json.loads((ROOT / "benchmark/stop/results.json").read_text())
    assert digest(json.dumps(agents, sort_keys=True)) == original["normalization"]
    del agents["Crux__Claude-Opus-4.6"]
    report["withoutMixed"] = audit(make_panel(agents, False), reference())["all"]
    print(report["withoutMixed"])
    dest = Path(__file__).with_name("results.json")
    if "--record" in sys.argv:
        with dest.open("x") as f:
            json.dump(report, f, indent=2, allow_nan=False)
            f.write("\n")
    else:
        assert report == json.loads(dest.read_text())


if __name__ == "__main__":
    main()
