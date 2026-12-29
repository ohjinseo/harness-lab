"""Regression checks for blind selection, ties, incomplete rows and holdouts."""

import io
import unittest
from fractions import Fraction

from evaluate import evaluate

from experiment.target import rank, scores


class Checks(unittest.TestCase):
    def setUp(self):
        self.local = {f"app-{i}" for i in range(10)}
        self.other = {f"lib-{i}" for i in range(20)}
        self.train = self.local | self.other
        self.test = {f"app-{i}" for i in range(10, 15)}
        self.source = {"base": self.local, "skill": self.other}
        self.csv = "agent,task,repo,success\n" + "".join(
            f"{a},{t},{t.split('-')[0]},{int(t in s)}\n"
            for a, s in self.source.items()
            for t in sorted(self.train)
        )

    def test_cli_score(self):
        r = rank(io.StringIO(self.csv), "app")
        self.assertEqual(
            r["leaders"],
            {"local": ["base"], "overall": ["skill"], "weighted": ["skill"]},
        )
        self.assertTrue(r["sensitive"])
        self.assertEqual(r["estimates"][0]["weighted"], Fraction(1, 3))
        self.assertEqual(scores(10, 10, 10, 20)["weighted"], Fraction(2, 3))

    def test_holdout(self):
        row, _ = evaluate(
            self.train,
            self.source,
            self.test,
            {"base": self.test, "skill": set()},
            "app",
        )
        self.assertEqual(row["weighted"]["regretPP"], 100)
        self.assertEqual(row["local"]["regretPP"], 0)
        row, _ = evaluate(
            self.train,
            self.source,
            self.test,
            {"skill": self.test, "base": set()},
            "app",
        )
        self.assertEqual(row["weighted"]["regretPP"], 0)
        with self.assertRaises(AssertionError):
            evaluate(self.train, self.source, self.train, self.source, "app")

    def test_tied_predictions_and_truth(self):
        source = {"a": self.local, "b": self.local}
        row, near = evaluate(
            self.train, source, self.test, {"a": self.test, "b": set()}, "app"
        )
        self.assertEqual(row.pop("top")["weighted"]["regretPP"], 50)
        self.assertEqual(row, near)
        self.assertEqual(row["weighted"]["regretPP"], 50)
        self.assertEqual(row["overall"]["accuracy"], 0.5)
        row, _ = evaluate(self.train, source, self.test, source, "app")
        self.assertIsNone(row["weighted"]["accuracy"])
        self.assertEqual(row["weighted"]["regretPP"], 0)

    def test_input(self):
        for bad in (
            self.csv + "base,app-1,app,1\n",
            self.csv.replace(",app,", ",bad,", 1),
            self.csv.rsplit("\n", 2)[0],
            self.csv.replace(",1\n", ",2\n", 1),
        ):
            with self.assertRaises(ValueError):
                rank(io.StringIO(bad), "app")
        with self.assertRaises(ValueError):
            rank(io.StringIO(self.csv), "unknown")


if __name__ == "__main__":
    unittest.main()
