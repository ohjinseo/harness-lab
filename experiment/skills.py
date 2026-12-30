"""Compare skill availability on a fixed task roster, without executing submitted code."""

import argparse
import hashlib
import json
import math
import os
from collections import defaultdict
from fractions import Fraction
from pathlib import Path
from statistics import mean

MODES = ("without", "with")


def sign_p(wins, losses):
    n = wins + losses
    return min(
        Fraction(1),
        Fraction(
            2 * sum(math.comb(n, i) for i in range(min(wins, losses) + 1)), 1 << n
        ),
    )


def holm(rows):
    bound = Fraction(0)
    for i, r in enumerate(sorted(rows, key=lambda x: x["p"])):
        bound = min(Fraction(1), max(bound, r["p"] * (len(rows) - i)))
        r["adjusted"] = float(bound)
        r["p"] = float(r["p"])


def arm(rows):
    observed = len(rows)
    scored = [r for r in rows if r["status"] != "timeout"]
    passed = sum(r["status"] == "pass" for r in rows)
    return {
        "observed": observed,
        "timeouts": observed - len(scored),
        "passed": passed,
        "nonTimeoutReward": mean(r["reward"] for r in scored) if scored else None,
        "nonTimeoutPass": passed / len(scored) if scored else None,
        "pass": passed / observed if observed else None,
    }


def difference(before, after, key):
    if before[key] is None or after[key] is None:
        return None
    return (after[key] - before[key]) * 100


def compare(key, by_task, target, repeats):
    before, after = [
        arm([r for t in by_task.values() for r in t[mode]]) for mode in MODES
    ]
    common = sorted(
        t for t, v in by_task.items() if all(len(v[m]) == repeats for m in MODES)
    )
    items = []
    for t in common:
        left, right = [by_task[t][m] for m in MODES]

        def cost(k, left=left, right=right):
            if any(r.get(k) is None for r in left + right):
                return None
            return mean(r[k] for r in right) - mean(r[k] for r in left)

        counts = [sum(r["status"] == "pass" for r in rows) for rows in [left, right]]
        items.append(
            {
                "task": t,
                "without": counts[0],
                "with": counts[1],
                "secondsDelta": cost("seconds"),
                "tokensDelta": cost("tokens"),
            }
        )
    wins = sum(x["with"] > x["without"] for x in items)
    losses = sum(x["with"] < x["without"] for x in items)
    delta = sum(x["with"] - x["without"] for x in items)
    slots = target * repeats
    gap = after["passed"] - before["passed"]
    bounds = [
        100 * (gap - (slots - before["observed"])) / slots,
        100 * (gap + (slots - after["observed"])) / slots,
    ]

    def avg(k):
        return (
            mean(x[k] for x in items)
            if items and all(x[k] is not None for x in items)
            else None
        )

    return {
        "harness": key[0],
        "model": key[1],
        "without": before,
        "with": after,
        "nonTimeoutRewardPP": difference(before, after, "nonTimeoutReward"),
        "nonTimeoutPassPP": difference(before, after, "nonTimeoutPass"),
        "observedPassPP": difference(before, after, "pass"),
        "targetBoundsPP": bounds,
        "commonTasks": len(items),
        "commonPassPP": 100 * delta / (repeats * len(items)) if items else None,
        "secondsDelta": avg("secondsDelta"),
        "tokensDelta": avg("tokensDelta"),
        "wins": wins,
        "losses": losses,
        "ties": len(items) - wins - losses,
        "p": sign_p(wins, losses),
        "details": items,
    }


def analyze(records, target, repeats):
    if (
        type(target) is not int
        or not 1 <= target <= 2000
        or type(repeats) is not int
        or not 1 <= repeats <= 100
    ):
        raise ValueError("Invalid target or repeats")
    groups = defaultdict(lambda: defaultdict(lambda: {m: [] for m in MODES}))
    seen = set()
    ids = set()
    tasks = set()
    for row in records:
        if len(ids) >= 500000:
            raise ValueError("Too many observations")
        for k in ("harness", "model", "task", "id"):
            v = row[k]
            if not isinstance(v, str) or not v or not v.isprintable() or v.strip() != v:
                raise ValueError("Invalid identifier")
        key = (row["harness"], row["model"])
        task = row["task"]
        mode = row["mode"]
        slot = row["slot"]
        uid = (*key, task, mode, slot)
        if mode not in MODES or type(slot) is not int or not 1 <= slot <= repeats:
            raise ValueError("Invalid mode or slot")
        if uid in seen or row["id"] in ids:
            raise ValueError("Duplicate trial")
        seen.add(uid)
        ids.add(row["id"])
        tasks.add(task)
        if len(tasks) > target:
            raise ValueError("Task count exceeds declared scope")
        status = row["status"]
        if status not in ("pass", "fail", "timeout"):
            raise ValueError("Unknown status")
        for k in ("reward", "seconds", "tokens"):
            v = row.get(k)
            if v is None and (k != "reward" or status == "timeout"):
                continue
            if (
                type(v) not in (int, float)
                or not math.isfinite(v)
                or v < 0
                or (k == "reward" and v > 1)
                or (k == "tokens" and type(v) is not int)
            ):
                raise ValueError("Invalid " + k)
        groups[key][task][mode].append(row)
    if not groups:
        raise ValueError("Empty data")
    rows = [compare(key, groups[key], target, repeats) for key in sorted(groups)]
    holm(rows)
    for r in rows:
        lo, hi = r["targetBoundsPP"]
        r["directionStable"] = bool(
            r["commonTasks"]
            and (
                (lo > 0 and r["commonPassPP"] > 0) or (hi < 0 and r["commonPassPP"] < 0)
            )
        )
    return {
        "schema": "harness-lab/skills-1",
        "targetTasks": target,
        "observedTasks": len(tasks),
        "repeats": repeats,
        "observations": len(ids),
        "groups": rows,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--tasks", type=int, required=True)
    parser.add_argument("--repeats", type=int, required=True)
    args = parser.parse_args()
    if not args.input.is_file() or args.input.stat().st_size > 64 * 1024 * 1024:
        parser.error("Expected regular JSONL up to 64 MiB")
    raw = args.input.read_bytes()
    report = analyze(
        (json.loads(line) for line in raw.splitlines()), args.tasks, args.repeats
    )
    report["sha256"] = hashlib.sha256(raw).hexdigest()
    data = json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
    with os.fdopen(
        os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600),
        "w",
        encoding="utf-8",
    ) as f:
        f.write(data)
    for r in report["groups"]:
        effect = f"{r['commonPassPP']:+.2f}%p" if r["commonTasks"] else "비교 불가"
        print(
            r["harness"],
            r["model"],
            "공통",
            r["commonTasks"],
            effect,
            "Holm p={:.4g}".format(r["adjusted"]),
            "전체 방향 유지" if r["directionStable"] else "전체 방향 보류",
        )


if __name__ == "__main__":
    main()
