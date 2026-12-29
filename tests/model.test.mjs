import { test } from "node:test";
import assert from "node:assert/strict";
import { align, differs, sample } from "../src/model.ts";
test("only missing regression command differs in the sample", () => {
  const changes = align(sample.a.events, sample.b.events).filter(differs);
  assert.deepEqual(
    changes.map((c) => c.name),
    ["npm run regression"],
  );
});
test("duplicate calls pair by occurrence and preserve extra calls", () => {
  const e = sample.a.events[0];
  const result = align([e, e], [e, { ...e, exit: 1 }, { ...e, line: 8 }]);
  assert.deepEqual(result.map(differs), [false, true, true]);
  assert.equal(result[2].b.line, 8);
});
test("different kinds with the same label stay separate", () => {
  const e = sample.a.events[0];
  assert.equal(align([e], [{ ...e, kind: "file_change" }]).length, 2);
});

import { compareTests, regression, describe } from "../src/model.ts";
const report = (...cases) => ({
  name: "report.xml",
  cases: cases.map(([name, status, suite = "s"]) => ({
    name,
    status,
    suite,
    class: "test",
  })),
});
test("only PASS to FAIL or ERROR counts as regression regardless of order", () => {
  const rows = compareTests(
    report(["x", "PASS"], ["y", "PASS"], ["z", "FAIL"]),
    report(["z", "FAIL"], ["y", "ERROR"], ["x", "FAIL"]),
  );
  assert.deepEqual(rows.map(regression), [true, true, false]);
  assert.deepEqual(rows[1].check, ["PASS", "ERROR"]);
});
test("missing, skipped and different suites stay ungraded", () => {
  const rows = compareTests(
    report(["x", "PASS"], ["y", "PASS"]),
    report(["x", "FAIL", "other"], ["y", "SKIP"]),
  );
  assert.deepEqual(
    rows.map((r) => r.check),
    [
      ["PASS", "—"],
      ["PASS", "SKIP"],
      ["—", "FAIL"],
    ],
  );
  assert.equal(rows.some(regression), false);
  assert.equal(new Set(rows.map(describe)).size, 3);
});
test("tool success matches exit zero without inventing an exit code", () => {
  const a = sample.a.events[0];
  const b = { ...a, exit: null, success: true };
  assert.equal(differs({ a, b }), false);
  assert.equal(differs({ a, b: { ...b, success: false } }), true);
  assert.equal(differs({ a, b: { ...b, success: null } }), true);
});
