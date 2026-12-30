"""Package measured outcomes or independently recompute the paired comparison."""

import json
import math
import re
import sys
from collections import Counter

from review import REVIEW
from run import ARMS, EXCLUDED, eligible
from tasks import BASE, HERE, IDS, sha, tasks

FILE = HERE / "results.json"


def read(path):
    return json.loads(path.read_text())


def result(d):
    score = read(d / "score.json")
    text = (d / "log").read_text()
    summary = text.splitlines()[-1]
    django = re.search(r"^Ran (\d+) tests?", text, re.MULTILINE)
    if django:
        summary = next(
            (s for s in text.splitlines() if s.startswith(("OK", "FAILED ("))), ""
        )

    def number(pattern):
        m = re.search(pattern, summary)
        return int(m[1]) if m else 0

    return {
        "exit": score["exit"],
        "count": score["count"],
        "skipped": number(r"skipped=(\d+)" if django else r"(\d+) skipped"),
        "xfail": number(r"expected failures=(\d+)" if django else r"(\d+) xfailed"),
        "failed": [
            re.sub(r"0x[0-9a-fA-F]+", "<address>", x.split(" - ")[0])
            for x in score["failed"]
            if not x.startswith("(")
        ],
    }


def solved(s, ref):
    return (
        s["exit"] == 0
        and s["count"] == ref["count"]
        and s["skipped"] <= ref["skipped"]
        and s["xfail"] <= ref["xfail"]
    )


def package():
    rows = {}
    for k, t in tasks().items():
        if k in EXCLUDED:
            continue
        assert eligible(k)
        folder = BASE / k
        row = rows[k] = {
            "id": t["instance_id"],
            "commit": t["base_commit"],
            "original": result(folder / "base"),
            "reference": result(folder / "fixed"),
            "runs": {},
            "reviews": {},
        }
        for a in ARMS:
            d = folder / a
            m = read(d / "meta.json")
            m["diff"] = (d / "answer.patch").read_text()
            if not m["timeout"]:
                m["test"] = result(d)
            else:
                interrupted = BASE / "interrupted" / k / a
                assert (interrupted / "digest").read_text() == m["patch"]
                m["interrupted"] = result(interrupted)
            row["runs"][a] = m
        for mode in ["legacy", "radio"] if k == "12406" else ["legacy"]:
            row[mode] = {}
            for a in ["base", "fixed", *ARMS]:
                if a in ARMS and row["runs"][a]["timeout"]:
                    continue
                folder2 = BASE / mode / k / a
                if a in ARMS:
                    assert (folder2 / "digest").read_text() == row["runs"][a]["patch"]
                row[mode][a] = result(folder2)
        for a in REVIEW:
            path = folder / ("review-" + a) / "meta.json"
            if path.exists():
                row["reviews"][a] = read(path)
    return rows


def exact(w, l):
    n = w + l
    return min(1, 2 * sum(math.comb(n, k) for k in range(min(w, l) + 1)) / 2**n)


def verify(rows, partial=False):
    assert set(rows) == set(IDS) - EXCLUDED
    history = read(HERE / "history.json")
    assert len(history) == 500 and all(0 <= v <= 175 for _, v in history.values())
    sums = {a: Counter() for a in ARMS}
    reviews = {a: Counter() for a in REVIEW}
    by_issue = {}
    for k, r in rows.items():
        base, ref = r["original"], r["reference"]
        assert history[r["id"]][0] >= 2 and r["id"].endswith("-" + k)
        assert (
            base["exit"] == 1
            and ref["exit"] == 0
            and base["count"] == ref["count"] > 0
            and base["failed"]
        )
        assert set(r["runs"]) == set(ARMS)
        passed = {}
        labels = {}
        for a in ARMS:
            m = r["runs"][a]
            assert m["patch"] == sha(m["diff"].encode())
            ok = False
            if not m["timeout"]:
                assert m["exit"] == 0 and m["usage"]
                ok = solved(m["test"], ref)
                if r["legacy"]["base"]["exit"] == 0:
                    sums[a]["legacyRuns"] += 1
                    if solved(r["legacy"][a], r["legacy"]["base"]):
                        sums[a]["legacyOK"] += 1
                        sums[a]["hiddenMiss"] += not ok
                if m["diff"]:
                    key = m["patch"][:12]
                    assert labels.setdefault(key, ok) == ok
            passed[a] = ok
            s = sums[a]
            s["success"] += ok
            s["timeout"] += m["timeout"]
            if m["timeout"]:
                s["unfinishedPass"] += solved(m["interrupted"], ref)
            for usage in m["usage"]:
                s["tokens"] += usage["input_tokens"] + usage["output_tokens"]
                s["cached"] += usage["cached_input_tokens"]
            if ok != passed["control"]:
                s["win" if ok else "loss"] += 1
        by_issue[k] = "".join("+" if passed[a] else "-" for a in ARMS)
        if not partial and labels:
            assert set(r["reviews"]) == set(REVIEW)
        incomplete = any(
            m.get("timeout") or m.get("missing") for m in r["reviews"].values()
        )
        for a, m in r["reviews"].items():
            if m.get("missing"):
                reviews[a]["missing"] += 1
                continue
            if m.get("timeout"):
                assert m["limit"] == 180
                reviews[a]["timeouts"] += 1
                continue
            assert (
                m["exit"] == 0
                and m["usage"]
                and m["predictions"].keys() == labels.keys()
            )
            if incomplete:
                reviews[a]["excluded"] += 1
                continue
            for key, y in labels.items():
                pred = m["predictions"][key]
                assert type(pred) is bool
                reviews[a]["correct" if y == pred else "wrong"] += 1
                reviews[a][
                    ("pass" if y else "fail") + ("Accept" if pred else "Reject")
                ] += 1
            reviews[a]["tokens"] += sum(
                u["input_tokens"] + u["output_tokens"] for u in m["usage"]
            )
    return sums, reviews, by_issue


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run without -O")
    doc = package() if "--package" in sys.argv else read(FILE)
    sums, reviews, issues = verify(doc, "--partial" in sys.argv)
    print(issues)
    for a, s in sums.items():
        print(a, dict(s), "p", exact(s["win"], s["loss"]))
    for a, s in reviews.items():
        print(a, dict(s))
    if "--package" in sys.argv:
        target = BASE / "partial.json" if "--partial" in sys.argv else FILE
        target.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
