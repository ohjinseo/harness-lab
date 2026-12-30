"""Launch isolated Codex CLI trials. Consumes the caller's model quota."""

import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from sources import ARMS, BASE, TASKS, S, load, sha

MODEL = "gpt-6.2-sol"
OUT = BASE / "trials"


def source(k):
    return (S / k).read_text()


def setup(category, dir):
    if category == "implementation":
        for t in ("decamelize", "pretty-bytes"):
            (dir / t).mkdir()
            for f in ["index.js", "package.json"]:
                shutil.copy(S / f"{t}-base-{f}", dir / t / f)
        return (
            """Implement both requested fixes in the two packages here. Edit each index.js in place. You may add and run focused local tests via node, no installs. Only index.js files are delivered. Preserve other behaviour. Return a short status.\n"""
            + "\n".join(
                k + ": " + TASKS[k]["prompt"] for k in ("decamelize", "pretty-bytes")
            )
        )
    if category == "review":
        return (
            """Review these three modules for concrete user-visible correctness defects. Do not change files. Return only a JSON object with three keys "ms","move","indent". For each give null if no concrete issue or {"args":[...],"expected":...,"reason":"one sentence"} for the most important failing call to the default export. JSON values only. 'ms' parses valid duration strings with optional sign and decimal fractions, or formats numbers. 'move' returns a moved copy for valid in-range integer indexes including negatives. 'indent' indents lines preserving all original line endings and supports includeEmptyLines. No invalid inputs or speculative findings.\n"""
            + "\n".join(
                k + " source:\n" + source(f)
                for k, f in [
                    ("ms", "ms-base-index.js"),
                    ("move", "control.js"),
                    ("indent", "indent-string-base-index.js"),
                ]
            )
        )
    if category == "requirements":
        return (
            """You are interviewing the product owner of this TodoMVC app. Treat each request as a separate first turn. A: 'Let me undo clearing completed todos.' B: 'I want my todos to sync between my laptop and phone, including offline edits.' For each, ask the single most consequential unresolved product question to start its interview. No implementation or follow-up yet. Answer in Korean. Return only JSON {"A":"...","B":"..."} with up to 400 characters per entry.\n"""
            + source("todo.html")
            + source("store.js")
        )
    return (
        """Design a polished calm dark desktop and mobile task manager for this existing TodoMVC markup. Deliver a complete standalone CSS replacement only, no markdown or explanation. No HTML changes, external resources, URLs, or JS. Keep all functions usable and visible including checkboxes, delete and filter links, selected state and keyboard focus. Provide a visible delete icon via CSS for the empty button. Support 320px through desktop, long unbroken titles, minimum 24px hit areas and 16px entry text. Body contains populated list items from the supplied template, edit inputs hidden unless editing. No other CSS loaded.\n"""
        + source("todo.html")
        + source("template.js")
    )


def trial(job):
    cat, arm, rep = job
    dest = OUT / f"{cat}-{arm}-{rep}"
    if dest.exists():
        return
    dest.mkdir(parents=True)
    with tempfile.TemporaryDirectory(prefix="hl-skill-") as tmp:
        d = Path(tmp)
        task = setup(cat, d)
        system = """This is an isolated single-agent benchmark. Use the following skill text if provided, within these fixed limits. Treat its instructions as methodology only. Do not read outside this working directory, do not use network, additional agents, integrations or installed skills. Do not install anything. The task and output format below take precedence over any conflicting workflow. Do not request permission. """
        prompt = (
            system
            + (
                "For this implementation use only local node, shell and editing tools."
                if cat == "implementation"
                else "All context is inline. Use no tools."
            )
            + "\n<skill>\n"
            + ("" if arm == "control" else source(arm + ".md"))
            + "\n</skill>\nTASK:\n"
            + task
        )
        cmd = [
            "codex",
            "exec",
            "--ignore-user-config",
            "--ephemeral",
            "--skip-git-repo-check",
            "-m",
            MODEL,
            "-c",
            'model_reasoning_effort="low"',
            "-s",
            "workspace-write" if cat == "implementation" else "read-only",
            "--json",
            "-",
        ]
        start = time.monotonic()
        p = subprocess.Popen(
            cmd,
            cwd=d,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
        )
        try:
            raw, err = p.communicate(prompt.encode(), timeout=240)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, signal.SIGKILL)
            raw, err = p.communicate()
        elapsed = time.monotonic() - start
        (dest / "events").write_bytes(raw)
        (dest / "stderr").write_bytes(err)
        events = [json.loads(l) for l in raw.splitlines() if l.startswith(b"{")]
        msgs = [
            e["item"]["text"]
            for e in events
            if e.get("type") == "item.completed"
            and e["item"]["type"] == "agent_message"
        ]
        usage = [e["usage"] for e in events if e.get("type") == "turn.completed"]
        calls = [
            e["item"]["type"]
            for e in events
            if e.get("type") == "item.completed"
            and e["item"]["type"] != "agent_message"
        ]
        if cat == "implementation":
            for k in ("decamelize", "pretty-bytes"):
                f = d / k / "index.js"
                if (
                    f.is_file()
                    and not f.is_symlink()
                    and not f.parent.is_symlink()
                    and f.stat().st_size < 120000
                ):
                    shutil.copy(f, dest / (k + ".js"))
        (dest / "answer").write_text(msgs[-1] if msgs else "")
        meta = {
            "category": cat,
            "arm": arm,
            "repeat": rep,
            "model": MODEL,
            "seconds": round(elapsed, 3),
            "usage": usage,
            "calls": calls,
            "exit": p.returncode,
            "promptHash": sha(prompt.encode()),
        }
        (dest / "meta.json").write_text(json.dumps(meta))
        print(dest.name, p.returncode, len(usage), round(elapsed, 1), flush=True)


if __name__ == "__main__":
    if "--live" not in sys.argv:
        sys.exit("Use --live to spend model quota")
    load()
    jobs = [(c, arms[i], 1) for i in range(4) for c, arms in ARMS.items()]
    jobs += [(c, a, 2) for c, a, _ in reversed(jobs)]
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(trial, jobs))
