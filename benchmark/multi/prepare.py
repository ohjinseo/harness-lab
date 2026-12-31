"""Hydrate only pinned public inputs for offline trial replay."""

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import py7zr
from cases import BASE, HERE, ROOT, build, load, sha

BASE.mkdir(parents=True, exist_ok=True)
subprocess.run([sys.executable, str(ROOT / "benchmark/hard/prepare.py")], check=True)
archive = ROOT / ".corpus/patch.7z"
with tempfile.TemporaryDirectory() as tmp, py7zr.SevenZipFile(archive) as z:
    targets = [
        x
        for x in z.getnames()
        if x.startswith("PatchDiff/data/tool_results/")
        and x.endswith(("/results.json", "/all_preds.jsonl"))
    ]
    assert len(targets) == 6
    z.extract(path=tmp, targets=targets)
    for name in targets:
        path = ROOT / ".corpus/patchdiff" / name.removeprefix("PatchDiff/")
        src = Path(tmp) / name
        if path.exists():
            assert path.read_bytes() == src.read_bytes()
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, path)
source = ROOT / ".corpus/famous/sources"
source.mkdir(parents=True, exist_ok=True)
for name in ("todo.html", "template.js", "code-review.md"):
    pin = load(ROOT / "benchmark/famous/sources.json")[name]
    f = source / name
    content = (
        f.read_text()
        if f.exists()
        else subprocess.check_output(
            [
                "curl",
                "--retry",
                "2",
                "-fsSL",
                "https://raw.githubusercontent.com/" + pin["raw"],
            ]
        ).decode()
    )
    assert sha(content) == pin["sha256"]
    if not f.exists():
        f.write_text(content)
if (HERE / "reviews.json").exists():
    assert load(HERE / "reviews.json")["cases"] == [
        {k: v for k, v in row.items() if k not in ("text", "patch")} for row in build()
    ]
print("Verified dataset, sample and public inputs.")
