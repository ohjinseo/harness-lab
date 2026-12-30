"""Re-run tests against stored changes without calling a model. Run in a disposable environment."""

import re
import sys
from concurrent.futures import ThreadPoolExecutor

from check import test
from report import FILE, read, result, verify
from run import ARMS, EXCLUDED
from tasks import BASE, tasks


def comparable(s):
    return {
        **s,
        "failed": sorted(
            re.sub(r"0x[0-9a-fA-F]+", "<address>", x) for x in s["failed"]
        ),
    }


def execute(item):
    k, t, arm, patch, expected = item
    folder = BASE / "replay"
    test(k, t, arm, patch, folder)
    got = result(folder / k / arm)
    if comparable(got) != comparable(expected):
        raise ValueError((k, arm, got, expected))
    return got["count"]


def main():
    if not __debug__:
        sys.exit("Run without -O")
    refs = "--references" in sys.argv
    rows = {} if refs else read(FILE)
    if not refs:
        verify(rows)
    jobs = []
    for k, t in tasks().items():
        if k in EXCLUDED:
            continue
        if not refs:
            r = rows[k]
            assert t["base_commit"] == r["commit"]
            for a in ARMS:
                m = r["runs"][a]
                if not m["timeout"]:
                    jobs.append((k, t, a, m["diff"], m["test"]))
        if "--submissions-only" not in sys.argv:
            for a, label, patch in [
                ("base", "original", ""),
                ("fixed", "reference", t["patch"]),
            ]:
                expected = result(BASE / k / a) if refs else rows[k][label]
                jobs.append((k, t, a, patch, expected))
    with ThreadPoolExecutor(3) as pool:
        counts = list(pool.map(execute, jobs))
    print("Matched", len(counts), "module runs,", sum(counts), "collected test cases")


if __name__ == "__main__":
    main()
