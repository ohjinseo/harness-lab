"""Join pinned multilingual submissions by task ID. No downloaded code is run."""

import hashlib
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

from cases import BASE, HERE, ROOT, load

REV = "40f164d5b8f1d249bf95a6df8b74b577fd8e519d"
HF = "846e647b9f33c0b51b739d005d13d85493c9af09"
ARCHIVE = "92abca7cb527b41a9f66d03a26ce441ff7319e3a49f985998fd56be4bb9b08b2"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def prepare():
    import pyarrow.parquet as pq

    BASE.mkdir(exist_ok=True, parents=True)
    path = BASE / "data.parquet"
    if not path.exists():
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "2",
                f"https://huggingface.co/datasets/SWE-bench/SWE-bench_Multilingual/resolve/{HF}/data/test-00000-of-00001.parquet",
                "-o",
                str(path),
            ],
            check=True,
        )
    assert digest(path) == ARCHIVE
    issues = {
        t["instance_id"]: t["repo"]
        for t in pq.read_table(path, columns=["instance_id", "repo"]).to_pylist()
    }
    assert len(issues) == 300 and len(set(issues.values())) == 41
    sys.path.insert(0, str(ROOT / "benchmark/transfer"))
    import download

    assert download.REV == REV
    agents = sorted(
        x["name"]
        for x in download.fetch(
            f"{download.API}/contents/evaluation/multilingual?ref={REV}", "multi.list"
        )
        if x["type"] == "dir"
    )
    assert len(agents) == 14
    with ThreadPoolExecutor(4) as pool:
        assert all(list(pool.map(download.load, [("multilingual", a) for a in agents])))
    entries = {}
    for a in agents:
        directory = download.ROOT / "data/multilingual" / a
        file = directory / "per_instance_details.json"
        extra = {}
        if file.exists():
            results = load(file)
            extra = {
                k: results.pop(k)["resolved"] for k in results.keys() - issues.keys()
            }
            assert all(type(x["resolved"]) is bool for x in results.values())
            outcomes = {k: x["resolved"] for k, x in results.items()}
            missing = sorted(issues.keys() - results.keys())
            no_generation = []
        else:
            file = directory / "results/results.json"
            results = load(file)
            missing = results["no_logs"]
            no_generation = results["no_generation"]
            assert set(results["resolved"] + missing + no_generation) <= issues.keys()
            assert not set(results["resolved"]) & set(missing + no_generation)
            outcomes = {k: k in results["resolved"] for k in issues if k not in missing}
        entries[a] = {
            "unmatched": extra,
            "sha256": digest(file),
            "missing": missing,
            "noGeneration": no_generation,
            "passed": sorted(k for k, v in outcomes.items() if v),
        }
    return {"issues": issues, "submissions": entries}


def verify(data):
    issues = data["issues"]
    submissions = data["submissions"]
    assert len(issues) == 300 and len(submissions) == 14
    common = set(issues)
    for m in submissions.values():
        common.difference_update(m["missing"])
        assert (
            set(m["passed"]).isdisjoint(m["missing"])
            and set(m["passed"] + m["missing"]) <= issues.keys()
        )
    print(
        "projects",
        len(set(issues.values())),
        "common",
        len(common),
        "available",
        sum(len(issues) - len(m["missing"]) for m in submissions.values()),
    )
    for name, m in submissions.items():
        print(
            name.split("_")[-1],
            len(m["passed"]),
            len(common.intersection(m["passed"])),
            len(m["missing"]),
        )


if __name__ == "__main__":
    path = HERE / "public.json"
    if "--fetch" in sys.argv:
        data = prepare()
        if path.exists():
            assert data == load(path)
        else:
            path.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")
    verify(load(path))
