"""Replay published submissions with pinned upstream inputs in a temporary directory."""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from report import verify
from sources import ROOT, sha

folder = Path(__file__).resolve().parent
if not __debug__:
    sys.exit("Run without -O")
doc = json.loads((folder / "results.json").read_text())
verify(doc)
outputs = json.loads((folder / "submissions.json").read_text())
with tempfile.TemporaryDirectory() as tmp:
    base = Path(tmp)
    src = base / "sources"
    src.mkdir()
    for name, info in json.loads((folder / "sources.json").read_text()).items():
        if name.endswith(".md"):
            continue
        cached = ROOT / ".corpus/famous/sources" / name
        data = (
            cached.read_bytes()
            if cached.exists()
            else subprocess.check_output(
                [
                    "curl",
                    "-fsSL",
                    "--retry",
                    "2",
                    "https://raw.githubusercontent.com/" + info["raw"],
                ]
            )
        )
        assert sha(data) == info["sha256"], name
        (src / name).write_bytes(data)
    rows = {}
    for t in doc["trials"]:
        key = f"{t['category']}-{t['arm']}-{t['repeat']}"
        dest = base / "trials" / key
        dest.mkdir(parents=True)
        for name, digest in t["hashes"].items():
            assert name in ("answer", "decamelize.js", "pretty-bytes.js")
            data = outputs[key][name].encode()
            assert sha(data) == digest
            (dest / name).write_bytes(data)
        if t["category"] == "requirements":
            assert json.loads(outputs[key]["answer"]) == t["grade"]["questions"]
        else:
            rows[key] = t["grade"]
    env = {**os.environ, "HL_FAMOUS_DIR": tmp}
    for cmd in [
        ["node", str(folder / "grade.mjs")],
        [sys.executable, str(folder / "design.py")],
    ]:
        subprocess.run(cmd, cwd=ROOT, env=env, check=True)
    actual = (
        json.loads((base / "graded.json").read_text())
        | json.loads((base / "design.json").read_text())["results"]
    )
    assert actual.keys() == rows.keys()
    for k, expected in rows.items():
        assert actual[k] == expected, k
    print("Verified 32 submissions and replayed 24 machine-graded trials.")
