import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  readPanel,
  analyze,
  exactRuns,
  holm,
} from "../experiment/repeated.mjs";

function brute(a, b) {
  const data = a.concat(b);
  const sum = (x) => x.reduce((s, n) => s + n, 0);
  const obs = Math.abs(sum(a) - sum(b)),
    total = sum(data);
  let ways = 0,
    tail = 0;
  function walk(i, k, s) {
    if (!k) {
      ways++;
      if (Math.abs(2 * s - total) >= obs) tail++;
      return;
    }
    for (let j = i; j <= data.length - k; j++) walk(j + 1, k - 1, s + data[j]);
  }
  walk(0, a.length, 0);
  return { ways, tail, p: tail / ways };
}
test("exact counts match exhaustive enumeration including repeated values and ties", () => {
  let state = 5;
  const next = () =>
    (state = (Math.imul(1664525, state) + 1013904223) >>> 0) % 13;
  for (let k = 2; k <= 7; k++)
    for (let trial = 0; trial < 40; trial++) {
      const a = Array.from({ length: k }, next),
        b = Array.from({ length: k }, next);
      assert.deepEqual(exactRuns(a, b), brute(a, b));
      assert.deepEqual(exactRuns(a, b), exactRuns(b, a));
    }
  assert.deepEqual(exactRuns(Array(25).fill(5), Array(25).fill(5)), {
    ways: 126410606437752,
    tail: 126410606437752,
    p: 1,
  });
  assert.equal(exactRuns(Array(10).fill(0), Array(10).fill(5)).tail, 2);
  for (const invalid of [[1], [1, 0.5], [-1, 0], [1, NaN], Array(26).fill(0)])
    assert.throws(() => exactRuns(invalid, invalid));
});
test("Holm control preserves order, ties and monotonicity", () => {
  const rows = [0.03, 0.005, 0.004, 0.03].map((p) => ({ p }));
  assert.deepEqual(
    holm(rows).map((r) => r.adjusted),
    [0.06, 0.016, 0.016, 0.06],
  );
});
const csv = "agent,task,run,success\na,t,1,1\na,t,2,1\nb,t,1,0\nb,t,2,0";
test("missing cells never silently become failures", () => {
  const extra = csv + "\na,x,2,0";
  assert.throws(() => readPanel(extra));
  const r = analyze(readPanel(extra, { allowMissing: true }));
  assert.equal(r.missing, 3);
  assert.deepEqual(r.removed, ["x"]);
  assert.equal(r.pairs[0].deltaPP, -100);
  assert.deepEqual(r.pairs[0].allTaskDeltaRangePP, [-75, 0]);
  assert.equal(r.pairs[0].verdict, null);
  assert.ok(r.minimumAdjusted > 0.05);
  assert.match(r.warnings[0], /최소 4회/);
  for (const bad of [
    csv + "\na,t,1,1",
    csv + "\na,t,3,1",
    csv.replace("t,2,0", "t,2,2"),
  ])
    assert.throws(() => readPanel(bad, { allowMissing: true }));
});
test("real report ingestion checks raw trials and rejects disputed contracts", () => {
  const read = (name) =>
    JSON.parse(
      readFileSync(
        new URL("../benchmark/" + name + "/results.json", import.meta.url),
      ),
    );
  assert.throws(() => readPanel(JSON.stringify(read("semver"))), /contract/);
  const x = read("github");
  x.trials.push(...x.trials.map((t) => ({ ...t, repeat: 2 })));
  x.repeats = 2;
  assert.throws(() => readPanel(JSON.stringify(x)), /Recorded/);
  x.mode = "fixture";
  assert.throws(() => readPanel(JSON.stringify(x)), /fixtures/);
  delete x.mode;
  x.labels = ["Z baseline", "A candidate"];
  assert.deepEqual(readPanel(JSON.stringify(x)).agents, x.labels);
  assert.equal(readPanel(JSON.stringify(x)).tasks, 13);
  x.trials[0].a.checks[0] = "ERROR";
  assert.throws(() => readPanel(JSON.stringify(x)), /Incomplete trial/);
  x.trials[0].a.error = "timeout";
  assert.throws(() => readPanel(JSON.stringify(x)), /Incomplete trial/);
});
test("two missing cells out of thirty reverse an apparently significant result", () => {
  const lines = ["agent,task,run,success"];
  for (let i = 1; i <= 5; i++) {
    lines.push(`a,t,${i},1`, `b,t,${i},0`);
    for (const task of ["u", "v"]) {
      if (i !== 5) lines.push(`a,${task},${i},0`);
      lines.push(`b,${task},${i},1`);
    }
  }
  const [p] = analyze(
    readPanel(lines.join("\n"), { allowMissing: true }),
  ).pairs;
  assert.ok(p.adjusted < 0.05);
  assert.equal(p.deltaPP, -100);
  assert.equal(p.allTaskDeltaRangePP[0], 20);
  assert.equal(p.verdict, null);
  assert.equal(p.reason, "missing-direction");
});
test("published 66 comparisons reproduce from integer scores without a download", () => {
  const {
    stable: { report },
  } = JSON.parse(
    readFileSync(new URL("../benchmark/scale/results.json", import.meta.url)),
  );
  const { pairs, ...panel } = report;
  assert.equal(pairs.length, 66);
  const counts = Object.fromEntries(
    panel.agents.map((a) => [a, panel.counts[a].slice(0, 5)]),
  );
  assert.match(
    analyze({
      ...panel,
      counts,
      runs: panel.runs.slice(0, 5),
      removed: [],
      missing: 0,
    }).warnings[0],
    /최소 7회/,
  );
  assert.deepEqual(analyze(panel).pairs, pairs);
});

test("CLI refuses missing cells, malformed text and output overwrite", async () => {
  const { mkdtempSync, writeFileSync, existsSync, rmSync } =
    await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "hl-cli-"));
  try {
    const file = join(dir, "input.csv"),
      out = join(dir, "out.json");
    const run = (...args) =>
      spawnSync(
        process.execPath,
        ["experiment/analyze.mjs", file, out, ...args],
        { encoding: "utf8" },
      );
    writeFileSync(file, Buffer.from([255]));
    assert.notEqual(run().status, 0);
    writeFileSync(file, csv + "\na,x,1,0");
    assert.match(run().stderr, /Missing observations/);
    assert.equal(existsSync(out), false);
    assert.equal(run("--complete-cases").status, 0);
    const original = readFileSync(out, "utf8");
    assert.equal(JSON.parse(original).missing, 3);
    writeFileSync(file, csv);
    assert.match(run().stderr, /EEXIST/);
    assert.equal(readFileSync(out, "utf8"), original);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
