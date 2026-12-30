"""Extract only the pinned SWE-bench data file. No downloaded code runs here."""

import json
import subprocess
import tempfile
from pathlib import Path

import py7zr
import pyarrow as pa
from tasks import BASE, ROOT, sha

ARCHIVE = ROOT / ".corpus/patch.7z"
URL = "https://zenodo.org/records/17074796/files/PatchDiff_0908.7z"
NAME = "PatchDiff/data/dataset/swebench_verified/data-00000-of-00001.arrow"
BASE.mkdir(exist_ok=True, parents=True)
if not ARCHIVE.exists():
    subprocess.run(
        ["curl", "-fsSL", "--retry", "3", URL, "-o", str(ARCHIVE)], check=True
    )
if (
    sha(ARCHIVE.read_bytes())
    != "26366405ba37cb3f8052ddd49e23f62e11925dc4a5512744cf03037d30e9204a"
):
    raise ValueError("Unexpected archive")
with tempfile.TemporaryDirectory() as d:
    with py7zr.SevenZipFile(ARCHIVE) as z:
        z.extract(path=d, targets=[NAME])
    data = pa.ipc.open_stream(str(Path(d) / NAME)).read_all().to_pylist()
    assert len(data) == 500
    output = BASE / "data.json"
    if output.exists():
        assert data == json.loads(output.read_text())
    else:
        output.write_text(json.dumps(data))
    print(len(data), "tasks")
