"""Rebuild public historical counts separately from the live trial outcomes."""

import json
import re
from collections import Counter

from tasks import BASE, HERE, ROOT

REV = "40f164d5b8f1d249bf95a6df8b74b577fd8e519d"


def history():
    panel = ROOT / ".corpus/cross" / REV / "data/verified"
    data = json.loads((BASE / "data.json").read_text())
    ids = {t["instance_id"] for t in data}
    scores = Counter()
    agents = sorted(panel.iterdir())
    assert len(agents) == 175 and len(ids) == 500
    for a in agents:
        results = a / "results/results.json"
        if results.exists():
            passed = set(json.loads(results.read_text())["resolved"])
        else:
            details = json.loads((a / "per_instance_details.json").read_text())
            assert set(details) == ids
            passed = {k for k, v in details.items() if v["resolved"]}
        assert passed <= ids
        scores.update(passed)
    return {
        t["instance_id"]: [
            len(re.findall("^diff --git ", t["patch"], re.MULTILINE)),
            scores[t["instance_id"]],
        ]
        for t in data
    }


if __name__ == "__main__":
    counts = history()
    output = HERE / "history.json"
    if output.exists():
        assert json.loads(output.read_text()) == counts
    else:
        output.write_text(json.dumps(counts, sort_keys=True, indent=1) + "\n")
    for multi in [False, True]:
        values = [v for n, v in counts.values() if (n >= 2) == multi]
        print(multi, len(values), sum(values), sum(values) / len(values) / 175)
