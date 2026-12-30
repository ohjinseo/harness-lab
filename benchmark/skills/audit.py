"""Normalize pinned SkillsBench exports. Recompute summaries with pandas/SciPy."""

import csv
import hashlib
import json
import math
import subprocess
import sys
from collections import Counter
from pathlib import Path

import pandas as pd
from scipy.stats import binomtest
from statsmodels.stats.multitest import multipletests

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from experiment.skills import analyze

REV = "f104580363a9642563593c475620196ecd36687d"
BASE = (
    f"https://huggingface.co/datasets/benchflow/skillsbench-leaderboard/resolve/{REV}/"
)
CACHE = ROOT / ".corpus" / "skills" / REV
FILES = {
    "README.md": (
        "analysis/skillsbench/v1.1/official-selected/",
        "72ee2e576aa0db045df8bfd6b3724ae5bae068b0a9c4601d54cce0c208d67332",
    ),
    "selected_trials.csv": (
        "analysis/pr8_pr2_pr3_selected/",
        "ff3a879270d01d74a14d2fcbe021557b6639d5dd8f1f5b5d0edd7aaf783442ef",
    ),
    "coverage_by_harness_model.csv": (
        "analysis/pr8_pr2_pr3_selected/",
        "5559225417420ee59453161f2268d0db55ebe0978c22c7b2502953996cc08f75",
    ),
    "selected_runs.jsonl": (
        "analysis/skillsbench/v1.1/official-selected/",
        "54dbaff8fd8aae8a191dd734bcf8e9c8d088fb38d92e94088cc5453fd429205e",
    ),
    "official.csv": (
        "leaderboard/skillsbench/v1.1/",
        "b57b0632243facd1c2f2b72be425596e87ca69ac6c28ae1636ac6f61f61ee13e",
    ),
}


def download():
    CACHE.mkdir(parents=True, exist_ok=True)
    for name, (folder, expected) in FILES.items():
        dest = CACHE / name
        data = (
            dest.read_bytes()
            if dest.exists()
            else subprocess.check_output(
                [
                    "curl",
                    "-fsSL",
                    "--retry",
                    "3",
                    "--max-time",
                    "60",
                    BASE + folder + name,
                ]
            )
        )
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(name + " digest mismatch")
        if not dest.exists():
            dest.write_bytes(data)


def early():
    with (CACHE / "selected_trials.csv").open() as f:
        for r in csv.DictReader(f):
            assert (
                not r["total_tokens"]
                and r["status_for_analysis"] == r["pass_fail_timeout"]
            )
            yield {
                "id": r["source_path"],
                "harness": r["harness"],
                "model": r["model"],
                "mode": {"with-skills": "with", "without-skills": "without"}[r["mode"]],
                "task": r["task"],
                "slot": int(r["trial_slot"]),
                "reward": float(r["reward"]) if r["reward"] else None,
                "status": r["status_for_analysis"],
                "seconds": float(r["total_s"]),
            }


def selected():
    counts = Counter()
    for line in (CACHE / "selected_runs.jsonl").read_text().splitlines():
        r = json.loads(line)
        assert (
            not r["timeout"]
            and r["agent_group"].startswith("openhands-")
            and r["version"] == "v1.1"
            and type(r["passed"]) is bool
        )
        key = (r["model"], r["mode"], r["task"])
        counts[key] += 1
        yield {
            "id": r["trial_id"],
            "harness": "openhands",
            "model": r["model"],
            "mode": r["mode"],
            "task": r["task"],
            "slot": counts[key],
            "reward": r["reward"],
            "status": "pass" if r["passed"] else "fail",
            "seconds": r["timing_total_s"],
            "tokens": r["tokens"],
        }


def verify(records, report):
    df = pd.DataFrame(records)
    df["success"] = df.status.eq("pass").astype(int)
    ps = []
    for r in report["groups"]:
        part = df[(df.harness == r["harness"]) & (df.model == r["model"])]
        table = part.groupby(["task", "mode"]).success.agg(["count", "sum"]).unstack()
        table = table.reindex(
            columns=pd.MultiIndex.from_product([["count", "sum"], ["with", "without"]])
        )
        complete = table["count"].eq(3).all(axis=1)
        delta = (
            table["sum"].loc[complete, "with"] - table["sum"].loc[complete, "without"]
        )
        assert len(delta) == r["commonTasks"]
        assert delta.to_dict() == {
            x["task"]: x["with"] - x["without"] for x in r["details"]
        }
        nonzero = int(delta.ne(0).sum())
        p = binomtest(int(delta.gt(0).sum()), nonzero).pvalue if nonzero else 1.0
        ps.append(p)
        assert abs(p - r["p"]) < 1e-12
        if len(delta):
            assert math.isclose(
                delta.mean() * 100 / 3, r["commonPassPP"], abs_tol=1e-10
            )
            for k in ["seconds", "tokens"]:
                if k not in part:
                    continue
                avg = part[part.task.isin(delta.index)].groupby("mode")[k].mean()
                assert math.isclose(
                    avg["with"] - avg["without"], r[k + "Delta"], abs_tol=1e-7
                )
        ok = part[part.status != "timeout"]
        for mode in ["with", "without"]:
            arm = ok[ok["mode"] == mode]
            if len(arm):
                assert abs(arm.reward.mean() - r[mode]["nonTimeoutReward"]) < 1e-12
    adjusted = multipletests(ps, method="holm")[1]
    assert all(
        abs(p - r["adjusted"]) < 1e-12
        for p, r in zip(adjusted, report["groups"], strict=True)
    )


def main():
    if not __debug__:
        raise RuntimeError("Assertions required")
    download()
    results = {"revision": REV}
    for name, load, target, n in [
        ("pr8", early, 88, 6590),
        ("v11", selected, 87, 1138),
    ]:
        records = list(load())
        assert len(records) == n
        report = analyze(records, target, 3)
        verify(records, report)
        (CACHE / (name + ".jsonl")).write_text(
            "".join(json.dumps(r) + "\n" for r in records)
        )
        results[name] = report
        if name == "pr8":
            coverage = pd.read_csv(CACHE / "coverage_by_harness_model.csv").set_index(
                ["harness", "model"]
            )
            assert len(coverage) == len(report["groups"]) == 22
            for r in report["groups"]:
                src = coverage.loc[(r["harness"], r["model"])]
                for m in ["with", "without"]:
                    assert r[m]["observed"] == src[m + "_selected"]
                assert src.target == 528
        else:
            board = pd.read_csv(CACHE / "official.csv")
            assert len(board) == 24
            names = {
                "gemini-3.5-flash": "Gemini 3.5 Flash",
                "minimax-m3": "MiniMax M3",
                "opus-4.8": "Opus 4.8",
            }
            published = {}
            for line in (CACHE / "README.md").read_text().splitlines():
                cells = [s.strip() for s in line.strip().strip("|").split("|")]
                if len(cells) == 5 and cells[0] in names:
                    published[cells[0]] = (
                        names[cells[0]],
                        float(cells[1]),
                        float(cells[2]),
                    )
            labels = {
                x["trial_id"]: x["audit_action"]
                for x in map(
                    json.loads, (CACHE / "selected_runs.jsonl").read_text().splitlines()
                )
            }
            kept = [r for r in records if labels[r["id"]] == "keep"]
            sensitivity = analyze(kept, target, 3)
            verify(kept, sensitivity)
            results["reviewFlags"] = dict(Counter(labels.values()))
            results["keepOnly"] = [
                {k: r[k] for k in ("model", "commonTasks", "commonPassPP", "adjusted")}
                for r in sensitivity["groups"]
            ]
            results["partialRewards"] = sum(0 < r["reward"] < 1 for r in records)
            for r in report["groups"]:
                model, on, off = published[r["model"]]
                src = board[(board.agent == "openhands") & (board.model == model)].iloc[
                    0
                ]
                r["separateBoard"] = {
                    "liftPP": float(src.skill_lift),
                    "with": int(src.with_selected_trials),
                    "without": int(src.without_selected_trials),
                }
                for m, score in [("with", on), ("without", off)]:
                    assert abs(100 * r[m]["nonTimeoutPass"] - score) < 0.0001
                    r[m]["readmeScore"] = score
                    r[m]["rewardMismatchPP"] = 100 * r[m]["nonTimeoutReward"] - score
        for r in report["groups"]:
            print(
                r["harness"],
                r["model"],
                r["commonTasks"],
                *[
                    round(r[k], 3) if r[k] is not None else "-"
                    for k in [
                        "nonTimeoutRewardPP",
                        "nonTimeoutPassPP",
                        "observedPassPP",
                        "commonPassPP",
                        "adjusted",
                        "secondsDelta",
                        "tokensDelta",
                    ]
                ],
                r["directionStable"],
            )
    dest = Path(__file__).with_name("results.json")
    if "--record" in sys.argv:
        with dest.open("x") as f:
            json.dump(results, f, indent=2, allow_nan=False)
            f.write("\n")
    else:
        assert results == json.loads(dest.read_text())


if __name__ == "__main__":
    main()
