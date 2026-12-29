"""Secondary end-to-end timing. Alternate fresh processes and compare actual JSON output."""

import json
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path
from time import perf_counter

ROOT = Path(__file__).resolve().parents[2]
CSV = ROOT / ".corpus/agentstats/reproduce/kth/kth_runs.csv"


def measure():
    samples = {"node": [], "numpy": []}
    with tempfile.TemporaryDirectory() as d:
        for i in range(7):
            out = Path(d) / f"{i}.json"
            commands = {
                "node": [
                    "node",
                    "experiment/analyze.mjs",
                    str(CSV),
                    str(out),
                    "--complete-cases",
                ],
                "numpy": [
                    sys.executable,
                    "-B",
                    "benchmark/scale/reference.py",
                    "numpy",
                    "--once",
                ],
            }
            for method in ["node", "numpy"] if i % 2 == 0 else ["numpy", "node"]:
                start = perf_counter()
                subprocess.run(
                    commands[method], cwd=ROOT, check=True, capture_output=True
                )
                samples[method].append(perf_counter() - start)
            rows = json.loads(out.read_text())["pairs"]
            ref = json.loads((ROOT / ".corpus/numpy_once.json").read_text())["pairs"]
            if len(rows) != 66 or any(
                (a["a"], a["b"], a["p"], a["adjusted"])
                != (b["a"], b["b"], b["p"], b["adjusted"])
                for a, b in zip(rows, ref, strict=True)
            ):
                raise ValueError("cross-process mismatch")
    return {
        k: {"seconds": v, "median": statistics.median(v)} for k, v in samples.items()
    }


if __name__ == "__main__":
    result = measure()
    print(result)
    if "--record" in sys.argv:
        with Path(__file__).with_name("process.json").open("x") as f:
            json.dump(result, f, indent=2)
            f.write("\n")
