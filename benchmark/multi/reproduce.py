"""Optional independent local replay of upstream issue tests. Use a disposable environment."""

import hashlib
import json
import re
import subprocess
import sys
import tarfile
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from cases import BASE, HERE, ROOT, build, load

TARGETS = {"mwaskom/seaborn", "sphinx-doc/sphinx", "pylint-dev/pylint"}


def run(job):
    row, t = job
    key = row["issue"]
    d = BASE / "checks" / key
    d.mkdir(parents=True, exist_ok=True)
    archive = d / "base.tar.gz"
    if not archive.exists():
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "2",
                "-o",
                str(archive),
                f"https://codeload.github.com/{t['repo']}/tar.gz/{t['base_commit']}",
            ],
            check=True,
        )
    assert (
        hashlib.sha256(archive.read_bytes()).hexdigest()
        == load(HERE / "archives.json")[key]
    )
    env = BASE / "testenv" / ("bin/python")
    detail = {
        "issue": key,
        "commit": t["base_commit"],
        "tests": json.loads(t["FAIL_TO_PASS"]),
        "published": row["label"],
    }
    if "--extended" in sys.argv:
        detail["tests"] += json.loads(t["PASS_TO_PASS"])
        d = d / "extended"
        d.mkdir(exist_ok=True)
    for stage, patch in [
        ("base", ""),
        ("fixed", t["patch"]),
        ("candidate", row["patch"]),
    ]:
        with tempfile.TemporaryDirectory() as name:
            with tarfile.open(archive) as stream:
                stream.extractall(name, filter="data")
                cwd = Path(name) / stream.getnames()[0]
            for data in [t["test_patch"], patch]:
                if data:
                    applied = subprocess.run(
                        ["git", "apply", "--whitespace=nowarn", "-"],
                        input=data.encode(),
                        cwd=cwd,
                        capture_output=True,
                        check=False,
                    )
                    if applied.returncode:
                        break
            if applied.returncode:
                detail[stage] = "apply-error"
                continue
            result = subprocess.run(
                [
                    str(env),
                    "-m",
                    "pytest",
                    "-q",
                    "--tb=short",
                    "--disable-warnings",
                    "-o",
                    "addopts=",
                    *detail["tests"],
                ],
                cwd=cwd,
                env={
                    "PATH": str(env.parent) + ":/usr/bin:/bin",
                    "PYTHONPATH": str(cwd),
                    "HOME": name,
                    "LANG": "en_US.UTF-8",
                    "MPLBACKEND": "Agg",
                    "PYTHONHASHSEED": "0",
                },
                capture_output=True,
                timeout=120,
                check=False,
            )
            text = (result.stdout + result.stderr).decode(errors="replace")
            (d / stage).write_text(text)
            summary = re.findall(r"(\d+) (passed|failed|skipped|errors?)\b", text)
            counts = {k: int(v) for v, k in summary}
            detail[stage] = (
                "pass"
                if result.returncode == 0
                and counts.get("passed") == len(detail["tests"])
                else "fail"
                if result.returncode == 1
                and counts.get("failed")
                and counts.get("failed", 0) + counts.get("passed", 0)
                == len(detail["tests"])
                else "infra"
            )
    print(
        key,
        detail["base"],
        detail["fixed"],
        detail["candidate"],
        row["label"],
        flush=True,
    )
    return detail


if __name__ == "__main__":
    data = {t["instance_id"]: t for t in load(ROOT / ".corpus/hard/data.json")}
    with ThreadPoolExecutor(3) as pool:
        out = list(
            pool.map(
                run, [(x, data[x["issue"]]) for x in build() if x["repo"] in TARGETS]
            )
        )
    path = HERE / ("extended.json" if "--extended" in sys.argv else "replay.json")
    if "--package" in sys.argv:
        path.write_text(json.dumps(out, indent=2) + "\n")
    else:
        assert out == load(path)
