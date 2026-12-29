import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { plan } from "../src/selection/plan.mjs";
import { structural } from "../src/selection/priority.mjs";
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const records = read("../examples/cases.json");
test("plan covers several signals per input, reports gaps and omits raw strings", () => {
  const one = plan(records, 1);
  assert.deepEqual(one.cases, [
    { rank: 1, id: "mixed", added: ["case", "multiline"] },
  ]);
  assert.deepEqual(one.uncovered, ["layout"]);
  assert.deepEqual(plan(records, 2).uncovered, []);
  assert.equal(plan(records, 100).cases.length, records.length);
});
test("no result or duplicated input can leak into ranking", () => {
  const x = records[0];
  for (const changed of [
    { observed: "FAIL" },
    { bug: true },
    { expected: null },
    { id: "" },
    { signals: "bad" },
  ])
    assert.throws(() => plan([{ ...x, ...changed }]));
  assert.throws(() => plan([x, { ...x, id: "alias" }]));
  for (const budget of [0, -1, 1.5, Infinity, 129])
    assert.throws(() => plan(records, budget));
});
test("selection remains deterministic and fills each valid budget", () => {
  for (let n = 1; n <= 35; n++) {
    const values = Array.from({ length: n }, (_, i) => String.fromCodePoint(i));
    for (let k = 1; k <= Math.min(8, n); k++) {
      const select = () =>
        structural(
          values,
          values,
          values.map((_, i) => (i % 2 ? "010" : "001")),
          k,
        );
      const picks = select();
      assert.deepEqual(picks, select());
      assert.equal(new Set(picks).size, k);
      assert.ok(picks.every((i) => i >= 0 && i < n));
    }
  }
});
test("recompute cumulative recall from every recorded per-function detection", () => {
  const v = read("../benchmark/agent/replication-results.json");
  const positive = v.rows.filter((r) => r.bug && r.smokePass);
  assert.equal(positive.length, v.missed);
  for (const [method, entry] of Object.entries(v.summary)) {
    for (let i = 0; i < v.budget; i++) {
      const sum = positive.reduce((acc, r) => acc + r.curve[method][i], 0);
      assert.ok(Math.abs(sum / positive.length - entry.curve[i]) < 1e-12);
      if (i) assert.ok(entry.curve[i] >= entry.curve[i - 1]);
    }
    assert.equal(entry.curve.at(-1), entry.recall);
  }
});

import { boundaryHints, withBoundaries } from "../src/selection/boundaries.mjs";
test("source hints prioritize a gap in a numeric range without evaluating the candidate", () => {
  const xs = ["a", "b", "c", "d", "e"];
  const source =
    "throw new Error('must not run'); if (n >= 0x61 && n <= 100){}";
  const hints = boundaryHints(source, xs, [1, 2, 0, 1, 2]);
  assert.ok(hints.get(2).has("nonlinear"));
  assert.equal(hints.get(4).has("adjacent"), true);
  assert.deepEqual(withBoundaries([0, 1, 2], hints, 3), [2, 0, 1]);
  assert.deepEqual(withBoundaries([2, 0, 1], hints, 3), [2, 0, 1]);
});
test("do not infer a numeric discontinuity across unrelated variables", () => {
  const hints = boundaryHints("a>=97 && b<=100", ["a", "b", "c"], [1, 2, 0]);
  assert.equal(
    [...hints.values()].some((s) => s.has("nonlinear")),
    false,
  );
});
test("case mapping expansion uses character data, not a hard-coded input ID", () => {
  const hints = boundaryHints(
    "s=>s.toUpperCase()",
    ["X", "ŉ", "aa", "Q"],
    ["X", "ʼN", "AA", "Q"],
  );
  assert.ok(hints.get(1).has("caseExpansion"));
  assert.deepEqual(withBoundaries([3, 0], hints, 2), [1, 3]);
});
