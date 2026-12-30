"""Compare unchanged tests and the issue-specific UI behaviour separately from the primary score."""

import sys
from concurrent.futures import ThreadPoolExecutor

from check import test
from report import FILE, read, result
from run import ARMS, EXCLUDED
from tasks import BASE, sha, tasks


def run(job):
    k, t, arm, patch, mode, expect = job
    out = BASE / mode
    dest = out / k / arm
    if not (dest / "digest").exists() or (dest / "digest").read_text() != sha(
        patch.encode()
    ):
        test(
            k, t, arm, patch, out, upstream=(mode != "legacy"), radio=(mode == "radio")
        )
        (dest / "digest").write_text(sha(patch.encode()))
    if expect is not None and result(dest) != expect:
        raise ValueError((k, arm, mode))


def jobs(live):
    rows = None if live else read(FILE)
    for k, t in tasks().items():
        if k in EXCLUDED:
            continue
        for a in ["base", "fixed", *ARMS]:
            if a in ["base", "fixed"]:
                patch = t["patch"] if a == "fixed" else ""
            elif live:
                d = BASE / k / a
                if (d / "meta.json").exists() and read(d / "meta.json")["timeout"]:
                    yield k, t, a, (d / "answer.patch").read_text(), "interrupted", None
                    continue
                if not (d / "score.json").exists():
                    continue
                patch = (d / "answer.patch").read_text()
            else:
                if rows[k]["runs"][a]["timeout"]:
                    yield (
                        k,
                        t,
                        a,
                        rows[k]["runs"][a]["diff"],
                        "interrupted",
                        rows[k]["runs"][a]["interrupted"],
                    )
                    continue
                patch = rows[k]["runs"][a]["diff"]
            for m in ["legacy", "radio"] if k == "12406" else ["legacy"]:
                yield k, t, a, patch, m, None if live else rows[k][m][a]


if __name__ == "__main__":
    with ThreadPoolExecutor(3) as pool:
        print(
            len(list(pool.map(run, jobs("--local" in sys.argv)))),
            "secondary results checked",
        )
