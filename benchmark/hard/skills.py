"""Fetch just the six pinned public skill texts needed for new runs."""

import json
import subprocess

from review import REVIEW
from run import ARMS
from tasks import ROOT, sha


def prepare():
    source = ROOT / ".corpus/famous/sources"
    source.mkdir(exist_ok=True, parents=True)
    lock = json.loads((ROOT / "benchmark/famous/sources.json").read_text())
    for arm in sorted(set(ARMS + REVIEW) - {"control"}):
        path = source / (arm + ".md")
        pin = lock[path.name]
        data = (
            path.read_bytes()
            if path.exists()
            else subprocess.check_output(
                [
                    "curl",
                    "-fsSL",
                    "--retry",
                    "2",
                    "https://raw.githubusercontent.com/" + pin["raw"],
                ]
            )
        )
        if sha(data) != pin["sha256"]:
            raise ValueError(f"Unexpected skill contents for {arm}")
        if not path.exists():
            path.write_bytes(data)
        print(arm, sha(data)[:12])


if __name__ == "__main__":
    prepare()
