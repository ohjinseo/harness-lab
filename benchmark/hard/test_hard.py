import tempfile
import unittest
from pathlib import Path

from check import apply
from report import exact, result, solved
from run import snapshot, submit


class TestProtocol(unittest.TestCase):
    def test_snapshot(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td).resolve()
            pkg = root / "lib"
            pkg.mkdir()
            (pkg / "tests").mkdir()
            (pkg / "tests/test.py").write_text("not evaluated")
            (pkg / "test_hidden.py").write_text("not evaluated")
            (pkg / "link.py").symlink_to("main.py")
            (pkg / "main.py").write_text("old")
            before = snapshot(root, "lib")
            self.assertEqual(before, {"lib/main.py": b"old"})
            after = {"lib/main.py": b"changed", "lib/another.py": b"new\n"}
            apply(root, submit(before, after))
            self.assertEqual(snapshot(root, "lib"), after)

    def test_gate(self):
        good = {"count": 40, "exit": 0, "skipped": 2, "xfail": 1}
        self.assertTrue(solved(good, good))
        for bad in [{"exit": 1}, {"count": 39}, {"skipped": 3}, {"xfail": 2}]:
            self.assertFalse(solved(good | bad, good))

    def test_counts(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "score.json").write_text('{"count":40,"exit":0,"failed":[]}')
            for log in [
                "Ran 40 tests in 0.40s\n\nOK (skipped=2, expected failures=1)\n",
                "37 passed, 2 skipped, 1 xfailed in 1s\n",
            ]:
                (root / "log").write_text(log)
                score = result(root)
                self.assertEqual((score["skipped"], score["xfail"]), (2, 1))

    def test_pairing(self):
        self.assertEqual(exact(0, 0), 1)
        self.assertEqual(exact(3, 3), 1)
        self.assertEqual(exact(6, 0), 1 / 32)


if __name__ == "__main__":
    unittest.main()
