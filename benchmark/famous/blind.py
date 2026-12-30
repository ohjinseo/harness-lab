"""Prepare anonymous question pairs. Judges receive only blind.json."""

import json

from sources import BASE, sha


def pairs():
    result = {}
    for path in (BASE / "trials").glob("requirements-*/answer"):
        key = sha(path.read_bytes())[:12]
        data = json.loads(path.read_text())
        assert set(data) == {"A", "B"} and all(0 < len(x) <= 400 for x in data.values())
        result[key] = data
    return dict(sorted(result.items()))


if __name__ == "__main__":
    assert len(list((BASE / "trials").glob("requirements-*/answer"))) == 8
    (BASE / "blind.json").write_text(json.dumps(pairs(), ensure_ascii=False, indent=2))
