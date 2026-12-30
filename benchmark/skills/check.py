import json
import os
import subprocess
import sys
import tempfile
import unittest
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from experiment.skills import analyze, sign_p


def record(mode, task, status="pass", **kw):
    return dict(
        harness="runner",
        model="model",
        mode=mode,
        task=task,
        id=f"{mode}-{task}",
        slot=1,
        status=status,
        reward=int(status == "pass"),
        **kw,
    )


class SkillChecks(unittest.TestCase):
    def test_timeout_and_partial(self):
        rows = [
            record("with", "a", "timeout"),
            record("without", "a"),
            record("with", "b", "fail"),
            record("without", "b", "fail"),
        ]
        rows[0]["reward"] = None
        rows[2]["reward"] = 0.75
        group = analyze(rows, 2, 1)["groups"][0]
        self.assertEqual(group["nonTimeoutRewardPP"], 25)
        self.assertEqual(group["observedPassPP"], -50)
        self.assertEqual(group["commonPassPP"], -50)
        self.assertEqual(group["targetBoundsPP"], [-50, -50])
        self.assertTrue(group["directionStable"])
        self.assertIsNone(group["tokensDelta"])

    def test_no_control(self):
        r = analyze([record("with", "a")], 2, 1)["groups"][0]
        self.assertIsNone(r["commonPassPP"])
        self.assertIsNone(r["observedPassPP"])
        self.assertEqual(r["adjusted"], 1)
        self.assertFalse(r["directionStable"])

    def test_bounds_and_holm(self):
        rows = [
            record(
                m,
                str(i),
                "pass" if m == "with" else "fail",
                tokens=10 if m == "with" else 5,
            )
            for i in range(6)
            for m in ("with", "without")
        ]
        rows.append({**record("with", "other"), "model": "z"})
        r = analyze(rows, 12, 1)["groups"][0]
        self.assertEqual(r["wins"], 6)
        self.assertEqual(r["adjusted"], 0.0625)
        self.assertFalse(r["directionStable"])
        self.assertEqual(r["tokensDelta"], 5)
        self.assertEqual(sign_p(1, 9), Fraction(22, 1024))

    def test_reject(self):
        r = record("with", "a")
        for change in (
            {"status": "error"},
            {"reward": float("nan")},
            {"slot": True},
            {"tokens": -1},
            {"seconds": float("inf")},
            {"task": "bad\x1b"},
        ):
            with self.assertRaises(ValueError):
                analyze([{**r, **change}], 1, 1)
        for change in ({"id": "other"}, {"slot": 2}):
            with self.assertRaises(ValueError):
                analyze([r, {**r, **change}], 1, 2)

    def test_cli_output(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "test.jsonl"
            out = Path(d) / "out.json"
            path.write_text(json.dumps(record("with", "a")) + "\n")
            cmd = [
                sys.executable,
                str(ROOT / "experiment/skills.py"),
                str(path),
                str(out),
                "--tasks",
                "2",
                "--repeats",
                "1",
            ]
            subprocess.run(cmd, check=True, capture_output=True)
            if os.name == "posix":
                self.assertEqual(out.stat().st_mode & 0o077, 0)
            original = out.read_bytes()
            self.assertNotEqual(
                subprocess.run(cmd, check=False, capture_output=True).returncode, 0
            )
            self.assertEqual(original, out.read_bytes())


if __name__ == "__main__":
    unittest.main()
