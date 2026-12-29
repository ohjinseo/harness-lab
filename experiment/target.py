"""Estimate success for a known target repository from prior complete binary outcomes."""

import argparse
import csv
import json
from fractions import Fraction
from pathlib import Path


def scores(local, other, n, m):
    if n < 10 or m < 1:
        raise ValueError("Need at least ten target tasks and one other task")
    if not (0 <= local <= n and 0 <= other <= m):
        raise ValueError("Invalid solved count")
    # Integer numerators avoid floating-point tie breaks. Denominators are
    # shared by all candidates when the panel is complete.
    return {
        "overall": Fraction(local + other, n + m),
        "local": Fraction(local, n),
        "weighted": Fraction(local * m + 20 * other, m * (n + 20)),
    }


def rank(source, target):
    reader = csv.reader(source, strict=True)
    if next(reader, None) != ["agent", "task", "repo", "success"]:
        raise ValueError("Expected agent,task,repo,success")
    agents = {}
    repos = {}
    for i, row in enumerate(reader):
        if (
            i >= 1000000
            or len(row) != 4
            or not all(x and x.strip() == x and x.isprintable() for x in row)
            or row[3] not in ("0", "1")
        ):
            raise ValueError("Invalid row or too many observations")
        a, t, r, y = row
        seen = agents.setdefault(a, {})
        if t in seen or repos.setdefault(t, r) != r:
            raise ValueError("Duplicate or conflicting task")
        seen[t] = int(y)
    if len(agents) < 2 or any(len(v) != len(repos) for v in agents.values()):
        raise ValueError("Need two or more candidates with exactly the same tasks")
    n = sum(r == target for r in repos.values())
    m = len(repos) - n
    result = []
    for a, values in sorted(agents.items()):
        k = sum(y for t, y in values.items() if repos[t] == target)
        parts = scores(k, sum(values.values()) - k, n, m)
        result.append(
            {
                "agent": a,
                "solvedTarget": k,
                "solvedOther": sum(values.values()) - k,
                **parts,
            }
        )
    leaders = {}
    for key in ("overall", "local", "weighted"):
        best = max(row[key] for row in result)
        leaders[key] = [row["agent"] for row in result if row[key] == best]
    best_overall = max(row["overall"] for row in result)
    close = [
        row["agent"] for row in result if (best_overall - row["overall"]) * 100 <= 2
    ]
    return {
        "withinTwoPPOfBestOverall": close,
        "schema": "harness-lab/target-1",
        "target": target,
        "targetTasks": n,
        "otherTasks": m,
        "leaders": leaders,
        "sensitive": leaders["overall"] != leaders["local"]
        or leaders["local"] != leaders["weighted"],
        "estimates": result,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("repo")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if not args.input.is_file() or args.input.stat().st_size > 64 * 1024 * 1024:
        parser.error("Expected a regular file up to 64 MiB")
    with args.input.open(encoding="utf-8-sig", newline="") as f:
        result = rank(f, args.repo)
    with args.output.open("x", encoding="utf-8") as f:
        json.dump(result, f, default=float, ensure_ascii=False, indent=2)
        f.write("\n")
    print("후보 순위는 탐색용입니다. 독립 과제로 다시 확인하세요.")
    if len(result["withinTwoPPOfBestOverall"]) > 1:
        print("전체 해결률 상위 후보의 차이가 2%p 이내입니다. 자동 선택을 피하세요.")
    if result["sensitive"]:
        print("집계 방식에 따라 1위가 달라집니다.")
