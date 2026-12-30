"""Fetch public Harbor job summaries. No trajectories, patches or user code."""

import hashlib
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

REV = "572b2614be2c0cb2527e14f5b1e4026f1072e6c1"
REPO = "harborframework/terminal-bench-2-leaderboard"
BASE = "submissions/terminal-bench/2.0"
CACHE = Path(__file__).resolve().parents[2] / ".corpus/harbor" / REV
TREE = f"https://huggingface.co/api/datasets/{REPO}/tree/{REV}/"
RAW = f"https://huggingface.co/datasets/{REPO}/resolve/{REV}/"


def get(url):
    key = hashlib.sha256(url.encode()).hexdigest()
    f = CACHE / key
    if f.exists():
        return json.loads(f.read_bytes())
    r = subprocess.run(
        ["curl", "-sSL", "--retry", "4", "--max-time", "45", "-w", "%{http_code}", url],
        check=True,
        capture_output=True,
    )
    data, status = r.stdout[:-3], r.stdout[-3:]
    if status == b"404":
        return None
    if status != b"200":
        raise ValueError((url, status))
    value = json.loads(data)
    f.write_bytes(data)
    return value


def jobs(folder):
    listing = get(TREE + quote(folder))
    assert listing and len(listing) < 1000
    paths = [r["path"] for r in listing if r["type"] == "directory"]
    if any(r["path"] == folder + "/result.json" for r in listing):
        paths = [folder]
    return {p: get(RAW + quote(p) + "/result.json") for p in paths}


def fetch():
    CACHE.mkdir(parents=True, exist_ok=True)
    agents = [x["path"] for x in get(TREE + BASE) if x["type"] == "directory"]
    assert len(agents) == 75
    with ThreadPoolExecutor(4) as pool:
        return dict(zip(agents, pool.map(jobs, agents), strict=True))


if __name__ == "__main__":
    data = fetch()
    print(len(data), sum(len(x) for x in data.values()))
    for a, rows in data.items():
        if not rows or not all(rows.values()):
            print(a, len(rows), sum(bool(d) for d in rows.values()))


def individual(folder):
    paths = [x["path"] for x in get(TREE + quote(folder)) if x["type"] == "directory"]
    assert len(paths) == 445

    def read(path):
        data = get(RAW + quote(path) + "/result.json")
        if data is None:
            return None
        name = path.split("/")[-1]
        assert name == data["trial_name"]
        score = ((data.get("verifier_result") or {}).get("rewards") or {}).get("reward")
        if score is None and not data.get("exception_info"):
            return None
        return name, score

    with ThreadPoolExecutor(4) as pool:
        return [row for row in pool.map(read, paths) if row is not None]
