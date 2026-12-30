import hashlib
import json
import subprocess
import tarfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BASE = ROOT / ".corpus/hard"
IDS = [
    "10554",
    "11734",
    "12406",
    "13195",
    "14170",
    "14631",
    "15103",
    "15563",
    "16032",
    "16315",
    "17318",
    "19783",
    "20438",
    "22080",
]


def sha(b):
    return hashlib.sha256(b).hexdigest()


def tasks():
    return {
        t["instance_id"].split("-")[-1]: t
        for t in json.loads((BASE / "data.json").read_text())
        if t["instance_id"].split("-")[-1] in IDS
        and t["repo"] in ["django/django", "sympy/sympy"]
    }


def fetch(item):
    k, t = item
    dest = BASE / k
    dest.mkdir(exist_ok=True)
    filename = dest / "base.tar.gz"
    if not filename.exists():
        subprocess.run(
            [
                "curl",
                "--retry",
                "2",
                "-fsSL",
                f"https://codeload.github.com/{t['repo']}/tar.gz/{t['base_commit']}",
                "-o",
                str(filename),
            ],
            check=True,
        )
    if (
        sha(filename.read_bytes())
        != json.loads((HERE / "archives.json").read_text())[k]
    ):
        raise ValueError(f"source archive changed for {k}")
    with tarfile.open(filename) as tar:
        if not (dest / "src").exists():
            tar.extractall(dest, filter="data")
            (dest / tar.getnames()[0]).rename(dest / "src")
    print(k, sha(filename.read_bytes())[:8], flush=True)


if __name__ == "__main__":
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(fetch, tasks().items()))
