import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluate, metrics } from "../benchmark/run.mjs";
import { score } from "../benchmark/score.mjs";
test("published result reproduces for every candidate", () => {
  assert.deepEqual(
    evaluate(),
    JSON.parse(
      readFileSync(new URL("../benchmark/results.json", import.meta.url)),
    ),
  );
});
test("metrics include false alarms and guard zero denominators", () => {
  const m = metrics([
    { bug: false, alert: true },
    { bug: true, alert: true },
    { bug: true, alert: false },
  ]);
  assert.equal(m.precision, 0.5);
  assert.equal(m.recall, 0.5);
  assert.equal(m.accuracy, 1 / 3);
  assert.equal(metrics([]).recall, null);
});
test("missing predictions cannot hide a defect", () => {
  const labels = [
    { id: "1", bug: true },
    { id: "2", bug: true },
  ];
  const p = { id: "1", alert: true };
  assert.throws(() => score(labels, [p]));
  assert.throws(() => score(labels, [p, p]));
  assert.throws(() => score(labels, [p, { id: "3", alert: false }]));
  const r = score(labels, [{ id: "2", alert: null }, p]);
  assert.equal(r.coverage, 0.5);
  assert.equal(r.decided.recall, 1);
  assert.equal(r.recallIncludingAbstentions, 0.5);
});
