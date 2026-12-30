import hashlib
import json
import os
import subprocess
from itertools import chain
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = Path(os.environ.get("HL_FAMOUS_DIR", ROOT / ".corpus/famous"))
S = BASE / "sources"
S.mkdir(parents=True, exist_ok=True)
SP = "obra/superpowers/522986dabe61efd8bee711a6ffe30df679cf6195/skills/"
MP = "mattpocock/skills/558baad362af1352fb24c7998d758ba15ed8d581/skills/engineering/"
URLS = {
    "sp-tdd": SP + "test-driven-development",
    "tdd": MP + "tdd",
    "karpathy": "forrestchang/andrej-karpathy-skills/2c606141936f1eeef17fa3043a72095b4765b9c2/skills/karpathy-guidelines",
    "grill-me": "mattpocock/skills/383b6a06d59c4ce0ffcb14112bfd91265a86cf91/skills/grill-me",
    "brainstorming": SP + "brainstorming",
    "code-review": MP + "code-review",
    "diagnosing-bugs": MP + "diagnosing-bugs",
    "systematic-debugging": SP + "systematic-debugging",
    "frontend-design": "anthropics/skills/719bc4d770751e89b8937629f83a2f87bcdef070/skills/frontend-design",
}
ARMS = {
    "implementation": ["control", "sp-tdd", "tdd", "karpathy"],
    "requirements": ["control", "grill-me", "deep-interview", "brainstorming"],
    "review": ["control", "code-review", "systematic-debugging", "diagnosing-bugs"],
    "design": ["control", "impeccable", "ui-ux-pro-max", "frontend-design"],
}
TODO = "tastejs/todomvc/2cda67b20c555f76a67dc596f06d1721f2dd4816/examples/vanillajs/"
TASKS = {
    t["id"]: t
    for t in json.loads((ROOT / "examples/github.json").read_text())
    if t["id"] in ("ms", "indent-string", "decamelize", "pretty-bytes")
}


def sha(b):
    return hashlib.sha256(b).hexdigest()


def fetch(name, url):
    f = S / name
    if not f.exists() or f.stat().st_size == 0:
        f.write_bytes(
            subprocess.check_output(
                [
                    "curl",
                    "-fsSL",
                    "--retry",
                    "2",
                    "https://raw.githubusercontent.com/" + url,
                ]
            )
        )
    return f.read_bytes()


def load():
    files = {}

    def add(name, url):
        data = fetch(name, url)
        files[name] = {"raw": url, "sha256": sha(data)}

    for skill in chain.from_iterable(ARMS.values()):
        if skill == "control":
            continue
        name = skill + ".md"
        if skill in URLS:
            add(name, URLS[skill] + "/SKILL.md")
        else:
            b = (Path.home() / ".codex/skills" / skill / "SKILL.md").read_bytes()
            (S / name).write_bytes(b)
            files[name] = {"local": skill, "sha256": sha(b)}
    for k, t in TASKS.items():
        for side in ["base", "fixed"]:
            for f in ["index.js", "package.json"]:
                add(f"{k}-{side}-{f}", f"{t['repo']}/{t[side]}/{f}")
    for name, path in [
        ("todo.html", "index.html"),
        ("store.js", "js/store.js"),
        ("template.js", "js/template.js"),
    ]:
        add(name, TODO + path)
    add(
        "control.js",
        "sindresorhus/array-move/3f5df00044b7a2e1efd53800e9c8b545eaa38084/index.js",
    )
    lock = Path(__file__).with_name("sources.json")
    if lock.exists():
        assert json.loads(lock.read_text()) == files
    else:
        lock.write_text(json.dumps(files, indent=2) + "\n")


if __name__ == "__main__":
    load()
