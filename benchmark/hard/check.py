import json
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from tasks import BASE, tasks

PYTHON = BASE / "env/bin/python"


def copy(k, d):
    subprocess.run(
        [
            "cp",
            "-cR" if sys.platform == "darwin" else "-R",
            str(BASE / k / "src") + "/.",
            str(d),
        ],
        check=True,
    )


def apply(d, patch):
    subprocess.run(
        ["git", "apply", "--whitespace=nowarn", "-"],
        cwd=d,
        input=patch.encode(),
        check=True,
    )


def test(k, t, arm, patch, output=BASE, *, upstream=True, radio=False):
    dest = output / k / arm
    dest.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory() as name:
        d = Path(name)
        copy(k, d)
        if upstream:
            apply(d, t["test_patch"])
        if patch:
            apply(d, patch)
        paths = re.findall("^diff --git a/(.*?) b/", t["test_patch"], re.MULTILINE)
        if t["repo"] == "django/django":
            cmd = [
                "tests/runtests.py",
                "--verbosity=1",
                "--parallel=1",
                *[p[6:-3].replace("/", ".") for p in paths],
            ]
        else:
            cmd = ["-m", "pytest", "-q", "--tb=short", "--disable-warnings", *paths]
        if radio:
            assert k == "12406"
            cmd = cmd[:3] + [
                "model_forms.tests.ModelFormBaseTest.test_non_blank_foreign_key_with_radio",
                "model_forms.tests.ModelFormBaseTest.test_blank_foreign_key_with_radio",
            ]
        p = subprocess.run(
            [str(PYTHON), *cmd],
            cwd=d,
            env={
                "PATH": "/usr/bin:/bin",
                "PYTHONPATH": name,
                "PYTHONDONTWRITEBYTECODE": "1",
                "HOME": name,
                "LANG": "en_US.UTF-8",
            },
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=120,
            check=False,
        )
        s = p.stdout.decode(errors="replace")
        (dest / "log").write_text(s)
        count = re.search(r"Ran (\d+) tests?", s)
        failed = re.findall(r"^(?:ERROR: |FAIL: |FAILED |ERROR )(.+)", s, re.MULTILINE)
        report = {
            "exit": p.returncode,
            "count": int(count[1])
            if count
            else sum(
                map(
                    int,
                    re.findall(
                        r"(\d+) (?:passed|failed|skipped|xfailed|errors?)\b",
                        s.splitlines()[-1],
                    ),
                )
            ),
            "failed": failed,
        }
        (dest / "score.json").write_text(json.dumps(report))
        print(k, arm, p.returncode, report["count"], str(failed)[:90], flush=True)
        return report


if __name__ == "__main__":
    with ThreadPoolExecutor(4) as pool:
        jobs = [
            pool.submit(test, k, t, arm, patch)
            for k, t in tasks().items()
            if k not in {"17318", "10554", "15103"} and (BASE / k / "src").exists()
            for arm, patch in [("base", ""), ("fixed", t["patch"])]
            if not (BASE / k / arm / "score.json").exists()
        ]
        for job in jobs:
            job.result()
