"""Reanalyse published outcomes without running downloaded source or generated tests."""

import csv
import hashlib
import itertools
import json
import random
import tempfile
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

import py7zr

ARCHIVE = Path(".corpus/patch.7z")
URL = "https://zenodo.org/records/17074796/files/PatchDiff_0908.7z"
SHA = "26366405ba37cb3f8052ddd49e23f62e11925dc4a5512744cf03037d30e9204a"
TOOLS = {
    "OpenHands": "20241029_OpenHands-CodeAct-2.1-sonnet-20241022_verified",
    "CodeStory": "20241221_codestory_midwit_claude-3-5-sonnet_swe-search",
    "LearnByInteract": "20250110_learn_by_interact_claude3.5",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def download():
    ARCHIVE.parent.mkdir(exist_ok=True)
    if not ARCHIVE.exists():
        with tempfile.TemporaryDirectory(dir=ARCHIVE.parent) as tmp:
            path = Path(tmp) / "study.7z"
            urllib.request.urlretrieve(URL, path)
            require(
                hashlib.sha256(path.read_bytes()).hexdigest() == SHA, "corrupt download"
            )
            path.replace(ARCHIVE)
    require(hashlib.sha256(ARCHIVE.read_bytes()).hexdigest() == SHA, "archive mismatch")


def paired(rows, a, b):
    groups = defaultdict(list)
    for row in rows:
        groups[row["repo"]].append(int(row[b]["resolved"]) - int(row[a]["resolved"]))
    # Both agents share each draw of whole repositories. All issues in a drawn repo travel together.
    pairs = [(sum(v), len(v)) for k, v in sorted(groups.items())]
    rng = random.Random(29101)
    values = []
    for _ in range(10000):
        sample = rng.choices(pairs, k=len(pairs))
        values.append(100 * sum(x for x, n in sample) / sum(n for x, n in sample))
    values.sort()
    differences = Counter(d for g in groups.values() for d in g)
    available = [row for row in rows if all(not row[k]["missing"] for k in (a, b))]
    return {
        "a": a,
        "b": b,
        "gained": differences[1],
        "lost": differences[-1],
        "ties": differences[0],
        "deltaPP": round(100 * (differences[1] - differences[-1]) / len(rows), 2),
        "repositoryBootstrap95PP": [round(values[i], 2) for i in (249, 9749)],
        "completePairs": len(available),
        "completeDeltaPP": round(
            100
            * sum(
                int(row[b]["resolved"]) - int(row[a]["resolved"]) for row in available
            )
            / len(available),
            2,
        ),
    }


def study(root):
    result = root / "results"
    with (result / "RQ34.csv").open() as fp:
        labels = list(csv.DictReader(fp))
    rows = {}
    stats = {}
    for tool, folder in TOOLS.items():
        data = root / "data/tool_results" / folder
        outcome = json.loads((data / "results.json").read_text())
        with (data / "all_preds.jsonl").open() as fp:
            predictions = [json.loads(line)["instance_id"] for line in fp]
        ids = set(predictions).union(*outcome.values())
        require(
            len(ids) == 500 and len(set(predictions)) == len(predictions),
            tool + " task IDs",
        )
        if rows:
            require(ids == rows.keys(), "unpaired outcomes")
        passed = set(outcome["resolved"])
        full = json.loads((result / f"RQ1_{tool}_runall.json").read_text())
        diff = json.loads((result / f"RQ2_{tool}_difftests.json").read_text())
        manual = {
            x["instance_id"]: x["correctness"] for x in labels if x["tool"] == tool
        }
        require(
            set(full) | set(diff) | set(manual) <= passed, tool + " unmatched patch"
        )
        counts = Counter()
        for issue in sorted(ids):
            missing = next(
                (k for k in ["no_generation", "no_logs"] if issue in outcome[k]), None
            )
            require(not (missing and issue in passed), "ambiguous official verdict")
            item = {
                "resolved": issue in passed,
                "missing": missing,
                "full": full.get(issue, {}).get("difference"),
                "review": manual.get(issue),
                "generated": len(diff[issue]) if issue in diff else None,
            }
            rows.setdefault(issue, {"id": issue, "repo": issue.rsplit("-", 1)[0]})[
                tool
            ] = item
            if issue in manual:
                require(
                    any(x["differential_tests"] for x in diff[issue]),
                    "missing differential evidence",
                )
                label = manual[issue].split("_")[0]
                counts[label] += 1
                if item["full"] == "functionality":
                    counts["fullFlag_" + label] += 1
        stats[tool] = {
            "resolved": len(passed),
            "noGeneration": len(outcome["no_generation"]),
            "noLogs": len(outcome["no_logs"]),
            "fullDifferences": dict(Counter(x["difference"] for x in full.values())),
            "differentialCoverage": len(diff),
            "reviewed": len(manual),
            "labels": dict(counts),
        }
    require(
        sum(s["reviewed"] for s in stats.values()) == len(labels),
        "review count mismatch",
    )
    ordered = list(rows.values())
    return {
        "source": URL,
        "sha256": SHA,
        "issues": len(rows),
        "repositories": len({r["repo"] for r in ordered}),
        "tools": stats,
        "pairs": [paired(ordered, a, b) for a, b in itertools.combinations(TOOLS, 2)],
        "records": ordered,
    }


def main():
    download()
    with tempfile.TemporaryDirectory() as tmp:
        files = ["results/RQ34.csv"]
        for tool, folder in TOOLS.items():
            files.extend(
                [
                    f"results/RQ1_{tool}_runall.json",
                    f"results/RQ2_{tool}_difftests.json",
                    f"data/tool_results/{folder}/results.json",
                    f"data/tool_results/{folder}/all_preds.jsonl",
                ]
            )
        with py7zr.SevenZipFile(ARCHIVE) as z:
            z.extract(path=tmp, targets=["PatchDiff/" + p for p in files])
        result = study(Path(tmp) / "PatchDiff")
    target = Path(__file__).with_name("results.json")
    if target.exists():
        require(json.loads(target.read_text()) == result, "stored results differ")
    else:
        target.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({k: v for k, v in result.items() if k != "records"}, indent=2))


if __name__ == "__main__":
    main()
