"""Offline evidence checks, including aligned panels and cross-condition identities."""

import sys
from collections import Counter

import public
from cases import HERE, ROOT, load, sha
from live import DESIGN
from local import MODELS
from score import ARMS, FILE, counts, summarize


def evaluate():
    doc = load(FILE)
    scores, bad = summarize(doc)
    truth = {x["id"]: x["label"] for x in doc["cases"]}
    assert len(scores) == 13 and len(bad) == 10
    assert len({x["issue"] for x in doc["cases"]}) == 42 and sum(truth.values()) == 21
    pinned = load(ROOT / "benchmark/famous/sources.json")["code-review.md"]["sha256"]
    for arm in ARMS:
        trials = [t for t in doc["trials"] if t["meta"]["arm"] == arm]
        assert all(
            t["meta"]["skill"] == (sha("") if arm == "control" else pinned)
            for t in trials
        )
        for b in (0, 1):
            assert (
                len({t["meta"]["prompt"] for t in trials if t["meta"]["part"] == b})
                == 1
            )
        votes = Counter()
        for t in trials:
            if t["meta"]["model"] in scores:
                votes.update(k for k, v in t["pred"].items() if v)
        predictions = {k: votes[k] > len(scores) // 2 for k in truth}
        print(arm, "majority", dict(counts(truth, predictions)))
        print(
            "Unanimous wrong",
            [
                x["issue"]
                for x in doc["cases"]
                if votes[x["id"]] == len(scores) * (not x["label"])
            ],
        )
    for name in ["control", "skill"]:
        print(name, sum((v[name] for v in scores.values()), Counter()))
    labels = {x["issue"]: x["label"] for x in doc["cases"]}
    short = load(HERE / "replay.json")
    extended = load(HERE / "extended.json")
    assert len(short) == len(extended) == 10 and len({x["issue"] for x in short}) == 10
    for a, b in zip(short, extended, strict=True):
        assert a["issue"] == b["issue"] and a["commit"] == b["commit"]
        assert set(a["tests"]) <= set(b["tests"])
        for v in [a, b]:
            assert (
                v["base"] == "fail"
                and v["fixed"] == "pass"
                and v["candidate"] in {"pass", "fail"}
                and v["published"] == labels[v["issue"]]
            )
        assert (b["candidate"] == "pass") == b["published"]
    for panel in [short, extended]:
        print(
            sum(len(x["tests"]) for x in panel),
            "checks, disagreements:",
            [x["issue"] for x in panel if (x["candidate"] == "pass") != x["published"]],
        )
    ui = load(HERE / "ui.json")["runs"]
    assert len(ui) == len(MODELS) * len(DESIGN)
    for arm in DESIGN:
        cells = [ui[f"{m}_{arm}_css"] for m in MODELS]
        assert len({cell["meta"]["skill"] for cell in cells}) == 1
        for cell in cells:
            assert (
                sha(cell["css"]) == cell["digest"]
                and len(cell["failed"]) == 16
                and cell["failed"].keys() == cell["exploratory"].keys()
            )
            assert not any(cell["failed"].values())
            assert not any(
                f.startswith("blocked")
                for flags in cell["exploratory"].values()
                for f in flags
            )
        print(arm, [80 - sum(len(z) for z in c["exploratory"].values()) for c in cells])
    public.verify(load(HERE / "public.json"))


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Use Python without -O")
    evaluate()
