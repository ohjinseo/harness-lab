"""Recompute paired review scores and uncertainty from saved boolean predictions."""

import json
import math
import random
import re
import sys
from collections import Counter, defaultdict

from cases import HERE, build, load
from live import AGY, CODEX, TRIALS

FILE = HERE / "reviews.json"
ARMS = ["control", "code-review"]


def unpack(path, keys):
    meta = load(path / "meta.json")
    if meta["exit"] != 0:
        timed_out = (
            meta["exit"] == -9
            or '"finished_reason":"print_timeout"' in (path / "answer").read_text()
        )
        return {"meta": meta, "error": "timeout" if timed_out else "cli"}
    answer = (path / "answer").read_text().strip()
    if meta["model"] in AGY:
        reply = json.loads(answer)
        if reply.get("status") != "SUCCESS" or reply.get("num_turns") != 1:
            return {"meta": meta, "error": "incomplete"}
        meta["usage"] = reply.get("usage")
        answer = reply["response"].strip()
    elif meta["tools"] or not meta["usage"]:
        return {"meta": meta, "error": "incomplete"}

    def pairs(items):
        if len(items) != len(dict(items)):
            raise ValueError
        return dict(items)

    try:
        pred = json.loads(
            re.sub(r"^\x60{3}(?:json)?\s*|\s*\x60{3}$", "", answer),
            object_pairs_hook=pairs,
        )
    except ValueError:
        return {"meta": meta, "error": "invalid JSON"}
    if (
        not isinstance(pred, dict)
        or set(pred) != keys
        or any(type(v) is not bool for v in pred.values())
    ):
        return {
            "meta": meta,
            "error": "invalid keys or values",
            "missing": sorted(keys - set(pred))
            if isinstance(pred, dict)
            else sorted(keys),
            "unexpected": sorted(set(pred) - keys) if isinstance(pred, dict) else [],
        }
    return {"meta": meta, "pred": pred}


def package():
    cases = build()
    trials = []
    for m in CODEX + AGY:
        for a in ARMS:
            for b in (0, 1):
                path = TRIALS / f"{m}_{a}_{b}"
                trials.append(unpack(path, {r["id"] for r in cases[b::2]}))
    return {
        "cases": [
            {k: v for k, v in r.items() if k not in ("text", "patch")} for r in cases
        ],
        "trials": trials,
    }


def counts(truth, pred):
    assert pred.keys() == truth.keys()
    return Counter(
        ("tp" if y else "fp") if pred[k] else ("fn" if y else "tn")
        for k, y in truth.items()
    )


def ci(cases, delta):
    groups = defaultdict(list)
    for c in cases:
        groups[c["repo"]].append(delta[c["id"]])
    totals = [(sum(g), len(g)) for g in groups.values()]
    rng = random.Random(1531)
    draw = []
    for _ in range(5000):
        sel = rng.choices(totals, k=len(totals))
        draw.append(100 * sum(v for v, n in sel) / sum(n for v, n in sel))
    draw.sort()
    return [round(draw[i], 1) for i in (124, 4874)]


def summarize(doc):
    cases = doc["cases"]
    truth = {r["id"]: r["label"] for r in cases}
    assert len(truth) == len({x["issue"] for x in cases}) == len(cases) == 42
    assert all(type(x) is bool for x in truth.values())
    assert len(doc["trials"]) == 68
    out = {}
    seen = set()
    valid = defaultdict(dict)
    failures = []
    for t in doc["trials"]:
        m = t["meta"]
        key = (m["model"], m["arm"], m["part"])
        assert (
            key not in seen
            and key[0] in CODEX + AGY
            and key[1] in ARMS
            and key[2] in (0, 1)
        )
        seen.add(key)
        if "error" in t:
            failures.append([*key, t["error"]])
            continue
        assert set(t["pred"]) == {x["id"] for x in cases[key[2] :: 2]} and all(
            type(x) is bool for x in t["pred"].values()
        )
        valid[key[:2]].update(t["pred"])
    for model in CODEX + AGY:
        a, b = (valid[model, arm] for arm in ARMS)
        if len(a) != len(truth) or len(b) != len(truth):
            continue
        d = {k: int(b[k] == v) - int(a[k] == v) for k, v in truth.items()}
        w, l = list(d.values()).count(1), list(d.values()).count(-1)
        n = w + l
        p = min(1, 2 * sum(math.comb(n, i) for i in range(min(w, l) + 1)) / 2**n)
        out[model] = {
            "control": counts(truth, a),
            "skill": counts(truth, b),
            "wins": w,
            "losses": l,
            "p": round(p, 6),
            "ci": ci(cases, d),
        }
    return out, failures


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run without -O")
    doc = package() if "--package" in sys.argv else load(FILE)
    out, bad = summarize(doc)
    print("complete", len(out), "excluded", bad)
    for m, t in out.items():
        print(
            m,
            *[t[a]["tp"] + t[a]["tn"] for a in ["control", "skill"]],
            t["wins"],
            t["losses"],
            t["p"],
            t["ci"],
        )
    if "--package" in sys.argv:
        FILE.write_text(json.dumps(doc, indent=2) + "\n")
