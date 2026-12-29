import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregate } from "../benchmark/agent/public.mjs";
import { readFileSync } from "node:fs";
test("published public scores use the individual functions as denominator", () => {
  const data = JSON.parse(
    readFileSync(
      new URL("../benchmark/agent/public-results.json", import.meta.url),
    ),
  );
  for (const run of Object.values(data)) {
    assert.equal(run.functions, 144);
    assert.equal(run.passed, 142);
    assert.equal(run.evidence.length, run.defects);
    for (const [method, scores] of Object.entries(run.scores)) {
      const n = run.evidence.reduce((acc, row) => acc + row.rates[method], 0);
      assert.ok(Math.abs(n / run.defects - scores.recall) < 1e-10);
      assert.equal(scores.curve.at(-1), scores.recall);
    }
  }
});
test("no missed functions is undefined recall, never a perfect score", () => {
  const v = aggregate({
    x: { profile: true, repeats: 200, budget: 8, inputs: 10, rows: [] },
  });
  assert.equal(v.scores.lab.recall, null);
  assert.equal(v.scores.lab.meanRecall, null);
});
