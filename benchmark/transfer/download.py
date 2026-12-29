"""Download public score files only, never code or patches."""

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REV = "40f164d5b8f1d249bf95a6df8b74b577fd8e519d"
ROOT = Path(__file__).resolve().parents[2] / ".corpus/cross" / REV
ROOT.mkdir(parents=True, exist_ok=True)
API = "https://api.github.com/repos/SWE-bench/experiments"
RAW = f"https://raw.githubusercontent.com/SWE-bench/experiments/{REV}/evaluation"


def fetch(url, path):
    dest = ROOT / path
    if dest.exists():
        return json.loads(dest.read_bytes())
    r = subprocess.run(
        ["curl", "--retry", "3", "--max-time", "40", "-sSL", "-w", "%{http_code}", url],
        check=True,
        capture_output=True,
    )
    body, code = r.stdout[:-3], r.stdout[-3:]
    if code == b"404":
        return None
    if code != b"200":
        raise ValueError((url, code))
    obj = json.loads(body)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(body)
    return obj


def catalogs():
    root = fetch(f"{API}/contents/evaluation?ref={REV}", "root")
    result = {}
    for row in root:
        n = row["name"]
        if n not in ("verified", "test", "lite"):
            continue
        listing = fetch(f"{API}/git/trees/{row['sha']}", n)
        assert listing["sha"] == row["sha"] and not listing["truncated"]
        result[n] = sorted(x["path"] for x in listing["tree"] if x["type"] == "tree")
    return result


def load(item):
    name, agent = item
    for path in ("results/results.json", "per_instance_details.json"):
        if (
            fetch(f"{RAW}/{name}/{agent}/{path}", f"data/{name}/{agent}/{path}")
            is not None
        ):
            return True
    print("unavailable", item, flush=True)
    return False


if __name__ == "__main__":
    with ThreadPoolExecutor(5) as pool:
        for name, agents in catalogs().items():
            print(
                name,
                len(agents),
                sum(pool.map(load, [(name, a) for a in agents])),
                flush=True,
            )
