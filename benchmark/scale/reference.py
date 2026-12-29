"""Reference calculations on a pinned public table. No submitted code is executed."""

import hashlib
import itertools
import json
import math
import platform
import statistics
import subprocess
import sys
from pathlib import Path
from time import perf_counter

import numpy as np
import pandas as pd
import scipy
from scipy import stats
from statsmodels.stats.multitest import multipletests

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DEP = ROOT / ".corpus/agentstats"
REV = "2541f99b4a4d7a514405b5e10863d0f7634a8e12"
CSV = DEP / "reproduce/kth/kth_runs.csv"
if not DEP.exists():
    subprocess.run(
        [
            "git",
            "clone",
            "--no-checkout",
            "https://github.com/RishabhPande/agentstats.git",
            str(DEP),
        ],
        check=True,
    )
    subprocess.run(["git", "-C", str(DEP), "checkout", "--detach", REV], check=True)
if subprocess.check_output(
    ["git", "-C", str(DEP), "rev-parse", "HEAD"], text=True
).strip() != REV or subprocess.check_output(
    ["git", "-C", str(DEP), "status", "--porcelain", "--", "src"]
):
    raise ValueError("Expected a clean pinned agentstats source tree")
if (
    hashlib.sha256(CSV.read_bytes()).hexdigest()
    != "811d101256ed856a331c8073f8bfce8274e4fbc8be890c20ba1e0938c6126b71"
):
    raise ValueError("CSV mismatch")
sys.dont_write_bytecode = True
sys.path.insert(0, str(DEP / "src"))
import agentstats


def read():
    df = pd.read_csv(CSV)
    if df.duplicated(["agent", "run", "task"]).any():
        raise ValueError("duplicate")
    df = df[df.groupby("task")["success"].transform("size") == 120].copy()
    runs = df.groupby(["agent", "run"]).success.sum().unstack()
    if runs.shape != (12, 10) or len(df) != 58920:
        raise ValueError("input mismatch")
    return df, runs


def stat(x, y, axis):
    return x.sum(axis=axis) - y.sum(axis=axis)


def reference(mode):
    start = perf_counter()
    df, runs = read()
    loaded = perf_counter()
    result = []
    if mode == "numpy":
        # Reuse one balanced assignment matrix for every pair; no Python loop over permutations.
        indices = np.fromiter(
            itertools.combinations(range(20), 10),
            dtype=np.dtype((np.int16, 10)),
            count=math.comb(20, 10),
        )
        matrix = np.full((len(indices), 20), -1, dtype=np.int32)
        np.put_along_axis(matrix, indices, 1, axis=1)
    for i, (a, b) in enumerate(itertools.combinations(runs.index, 2)):
        x, y = runs.loc[a].to_numpy(), runs.loc[b].to_numpy()
        if mode == "agentstats":
            p = agentstats.compare(
                df, a, b, level="run", run_test="permutation", n_perm=math.comb(20, 10)
            ).p_value
        elif mode == "scipy":
            p = stats.permutation_test(
                (x, y), stat, n_resamples=np.inf, batch=4096, vectorized=True
            ).pvalue
        elif mode == "numpy":
            null = matrix @ np.concatenate((x, y)).astype(np.int32)
            p = np.mean(np.abs(null) >= abs(x.sum() - y.sum()))
        else:
            raise ValueError(mode)
        result.append({"a": a, "b": b, "p": float(p)})
        if i % 10 == 0:
            print(mode, i + 1, round(perf_counter() - start, 2), flush=True)
    for row, p in zip(
        result, multipletests([row["p"] for row in result], method="holm")[1]
    ):
        row["adjusted"] = float(p)
    end = perf_counter()
    report = {
        "mode": mode,
        "python": sys.version.split()[0],
        "scipy": scipy.__version__,
        "pandas": pd.__version__,
        "numpy": np.__version__,
        "agentstats": REV,
        "machine": platform.machine(),
        "seconds": end - start,
        "analysisSeconds": end - loaded,
        "pairs": result,
    }
    return report


if __name__ == "__main__":
    for m in (arg for arg in sys.argv[1:] if arg != "--once"):
        if m not in ("agentstats", "numpy", "scipy"):
            raise ValueError("Unknown method")
        n = 11 if m == "numpy" and "--once" not in sys.argv else 1
        samples = [reference(m) for _ in range(n + (2 if n > 1 else 0))][-n:]
        report = samples[-1]
        if any(r["pairs"] != report["pairs"] for r in samples):
            raise ValueError("Inconsistent results")
        report["samples"] = n
        for key in ("seconds", "analysisSeconds"):
            values = [r[key] for r in samples]
            report[key] = statistics.median(values)
            report[key + "Range"] = [min(values), max(values)]
        (
            ROOT / f".corpus/{m}{'_once' if '--once' in sys.argv else ''}.json"
        ).write_text(json.dumps(report, indent=2) + "\n")
        print(m, report["seconds"], flush=True)
