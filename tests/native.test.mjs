import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validProject } from "../experiment/github.mjs";
import { djangoReport, rustReport } from "../experiment/native.mjs";
const tasks = JSON.parse(
  await readFile(new URL("../examples/native.json", import.meta.url)),
);
test("native tasks bind the suite, expected checks and source file", () => {
  for (const t of tasks) {
    assert.ok(validProject(t));
    for (const bad of [
      { files: ["tests/fake.py"] },
      { runner: "bogus" },
      { tests: t.tests.slice(1) },
      { tests: [...t.tests.slice(0, -1), { name: "bogus", contract: true }] },
    ]) {
      assert.ok(!validProject({ ...t, ...bad }));
    }
  }
});
test("Django totals exclude known failures and skipped tests", () => {
  const text =
    "FAIL: broken (sample.Test.broken)\nRan 1306 tests in 1s\nFAILED (failures=1, skipped=34, expected failures=3)\n";
  assert.deepEqual(djangoReport({ code: 1, text }), {
    total: 1306,
    passed: 1268,
    failed: ["broken (sample.Test.broken)"],
    skipped: 34,
    xfail: 3,
  });
  assert.throws(() => djangoReport({ code: 0, text }));
  assert.throws(() => djangoReport({ code: 0, text: "Ran 3 tests in 1s\nOK" }));
  assert.throws(() =>
    djangoReport({ code: 1, text: text.replace("failures=1", "failures=2") }),
  );
});
test("Rust reports must match the complete plan and exit status", () => {
  const text =
    "test a - should panic ... ok\ntest b ... FAILED\ntest result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.1s\n";
  assert.deepEqual(rustReport({ code: 101, text }, 2).failed, ["b"]);
  assert.throws(() => rustReport({ code: 0, text }, 2));
  assert.throws(() =>
    rustReport({ code: 101, text: text.replace("test b", "test a") }, 2),
  );
  assert.throws(() => rustReport({ code: 101, text }, 3));
  assert.throws(() => rustReport({ code: 0, text: "" }, 2));
});

import { experimentPair, summarize } from "../src/experiment.ts";
test("the app preserves official results and rejects impossible counts", async () => {
  const report = JSON.parse(
    await readFile(
      new URL("../benchmark/native/results.json", import.meta.url),
    ),
  );
  assert.deepEqual(summarize(report), report.summary);
  const pair = experimentPair(report);
  assert.match(pair.a.events[0].details, /1269\/1306/);
  assert.match(pair.b.events[1].details, /910\/910/);
  report.trials[0].a.official.passed += 1;
  assert.throws(() => summarize(report));
});
