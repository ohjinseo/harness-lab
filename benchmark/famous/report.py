"""Recompute trial totals offline, or package a newly judged live run."""

import json
import sys
from pathlib import Path

from sources import ARMS, BASE, sha

file = Path(__file__).with_name("results.json")


def read(name):
    return json.loads((BASE / name).read_text())


def package():
    design = read("design.json")
    grades = read("graded.json") | design["results"]
    questions = read("blind.json")
    judges = [read(f"judge{i}.json") for i in (1, 2)]
    assert all(j.keys() == questions.keys() for j in judges)
    trials = []
    for path in sorted((BASE / "trials").glob("*/meta.json")):
        t = json.loads(path.read_text())
        d = path.parent
        assert t["exit"] == 0 and t["usage"]
        t["hashes"] = {
            f.name: sha(f.read_bytes())
            for f in d.iterdir()
            if f.name == "answer" or f.suffix == ".js"
        }
        if t["category"] == "requirements":
            key = t["hashes"]["answer"][:12]
            assert questions[key] == json.loads((d / "answer").read_text())
            t["grade"] = {
                "questions": questions[key],
                "judges": [j[key] for j in judges],
            }
        else:
            t["grade"] = grades[d.name]
        trials.append(t)
    return {"chrome": design["chrome"], "trials": trials}


def verify(doc):
    rows = doc["trials"]
    assert len(rows) == 32
    agreement = []
    for c, arms in ARMS.items():
        for a in arms:
            runs = sorted(
                [t for t in rows if (t["category"], t["arm"]) == (c, a)],
                key=lambda t: t["repeat"],
            )
            assert [r["repeat"] for r in runs] == [1, 2] and len(
                {r["promptHash"] for r in runs}
            ) == 1
            scores = []
            tokens = []
            cache = []
            for t in runs:
                g = t["grade"]
                assert t["model"] == "gpt-6.2-sol" and t["exit"] == 0 and t["usage"]
                assert c == "implementation" or not t["calls"]
                tokens.append(
                    sum(v["input_tokens"] + v["output_tokens"] for v in t["usage"])
                )
                cache.append(sum(v["cached_input_tokens"] for v in t["usage"]))
                if c == "implementation":
                    assert sorted(x["count"] for x in g.values()) == [15, 18]
                    assert all(
                        x["passed"] + len(x["failed"]) == x["count"] for x in g.values()
                    )
                    scores.append(sum(not x["failed"] for x in g.values()))
                elif c == "requirements":
                    assert len(g["judges"]) == 2
                    vals = [j["A"] + j["B"] for j in g["judges"]]
                    assert all(len(x) == 8 and set(x) <= {0, 1} for x in vals)
                    agreement.extend(x == y for x, y in zip(*vals))
                    scores.append(sum(map(sum, vals)) / 2)
                elif c == "review":
                    assert g["move"]["clean"]
                    for x in (g["ms"], g["indent"]):
                        if "claim" in x:
                            expected = {
                                "status": "value",
                                "value": x["claim"]["expected"],
                            }
                            assert x["verified"] == (
                                x["original"]["status"] != "invalid"
                                and x["original"] != expected == x["fixed"]
                            )
                        else:
                            assert not x["verified"]
                    scores.append(sum(g[k]["verified"] for k in ["ms", "indent"]))
                else:
                    assert set(g) == {"320", "390", "768", "1440"} and all(
                        len(v) == 10 for v in g.values()
                    )
                    scores.append(sum(sum(v.values()) for v in g.values()))
            print(
                c,
                a,
                *scores,
                sum(tokens),
                sum(cache),
                round(sum(t["seconds"] for t in runs), 1),
            )
    print("agreement", sum(agreement), len(agreement))


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run without -O")
    doc = package() if "--package" in sys.argv else json.loads(file.read_text())
    verify(doc)
    if "--package" in sys.argv:
        (BASE / "results.json").write_text(
            json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
        )
