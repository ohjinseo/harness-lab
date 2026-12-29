import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpus } from "node:os";
import {
  readPanel,
  compareRuns,
  exactRuns,
  analyze,
  holm,
} from "../../experiment/repeated.mjs";
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const path = ".corpus/agentstats/reproduce/kth/kth_runs.csv";
const load = () =>
  readPanel(readFileSync(path, "utf8"), { allowMissing: true });
const panel = load();
assert.deepEqual(
  [
    panel.rows,
    panel.tasks,
    panel.missing,
    panel.removed.length,
    panel.agents.length,
    panel.runs.length,
  ],
  [59991, 491, 9, 9, 12, 10],
);
const report = analyze(panel);
const { pairs, agents, counts } = report;
const decision = (r) => (r.adjusted >= 0.05 ? 0 : Math.sign(r.deltaPP));
const sameConfig = [];
for (const a of agents) {
  let n = 0,
    reject = 0;
  for (let mask = 1; mask < 1024; mask += 2) {
    const x = [],
      y = [];
    counts[a].forEach((s, i) => ((mask >> i) & 1 ? x : y).push(s));
    if (x.length !== 5) continue;
    n++;
    if (exactRuns(x, y).p < 0.05) reject++;
  }
  assert.equal(n, 126);
  sameConfig.push({ agent: a, splits: n, falsePositives: reject });
}
const subset = (start) =>
  compareRuns({
    ...panel,
    counts: Object.fromEntries(
      agents.map((a) => [a, counts[a].slice(start, start + 5)]),
    ),
  });
const first = subset(0),
  last = subset(5);
function holdout(select) {
  const chosen = first
    .map((r, i) => ({ r, next: last[i] }))
    .filter(({ r }) => select(r));
  const same = chosen.filter(
    ({ r, next }) => Math.sign(r.deltaPP) === Math.sign(next.deltaPP),
  ).length;
  const tied = chosen.filter(({ next }) => !next.deltaPP).length;
  return {
    calls: chosen.length,
    same,
    tied,
    reversed: chosen.length - same - tied,
  };
}
// Exhaust all binary completions, recomputing Holm across the full family.
const possible = pairs.map(() => new Set());
const missing = [];
const filled = {};
for (const a of agents) {
  const { low, high } = panel.bounds[a];
  filled[a] = low.slice();
  for (let i = 0; i < low.length; i++)
    for (let j = low[i]; j < high[i]; j++) missing.push([a, i]);
}
const affected = new Set(missing.map(([a]) => a));
const unchanged = pairs.map(({ a, b }) => exactRuns(filled[a], filled[b]));
for (let mask = 0; mask < 2 ** missing.length; mask++) {
  for (const [i, [a, r]] of missing.entries()) filled[a][r] += (mask >> i) & 1;
  const adjusted = holm(
    pairs.map(({ a, b }, i) => {
      const x = filled[a],
        y = filled[b];
      const deltaPP = y.reduce((s, v, j) => s + v - x[j], 0);
      return {
        deltaPP,
        ...(affected.has(a) || affected.has(b)
          ? exactRuns(x, y)
          : unchanged[i]),
      };
    }),
  );
  adjusted.forEach((r, i) => possible[i].add(decision(r)));
  for (const [i, [a, r]] of missing.entries()) filled[a][r] -= (mask >> i) & 1;
}
const outcomes = {
  positive: pairs.filter(decision).length,
  sameConfig,
  aaRejected: sameConfig.reduce((s, x) => s + x.falsePositives, 0),
  holdout: {
    raw: holdout((r) => r.deltaPP !== 0),
    nominal: holdout((r) => r.p < 0.05),
    holm: holdout((r) => r.adjusted < 0.05),
  },
  imputations: 2 ** missing.length,
  unstable: pairs
    .filter((r, i) => possible[i].size > 1 || !possible[i].has(decision(r)))
    .map(({ a, b }) => [a, b]),
};
console.log(outcomes);
if (process.argv.includes("--diagnose")) process.exit(0);
const identity = createHash("sha256").update(readFileSync(path)).digest("hex");
assert.equal(
  identity,
  "811d101256ed856a331c8073f8bfce8274e4fbc8be890c20ba1e0938c6126b71",
);
function time(fn, n) {
  const samples = [];
  for (let i = 0; i < n + 2; i++) {
    const start = performance.now();
    const result = fn();
    const end = performance.now();
    assert.equal(result.length, 66);
    if (i >= 2) samples.push((end - start) / 1000);
  }
  samples.sort((a, b) => a - b);
  return {
    samples: n,
    median: samples[n >> 1],
    min: samples[0],
    max: samples.at(-1),
  };
}
const hl = {
  node: process.version,
  cpu: cpus()[0].model,
  analysis: time(() => compareRuns(panel), 31),
  total: time(() => analyze(load()).pairs, 11),
};
const references = {};
for (const method of ["agentstats", "scipy", "numpy"]) {
  const { pairs: expected, ...details } = read(".corpus/" + method + ".json");
  assert.equal(expected.length, 66);
  let raw = 0,
    adjusted = 0,
    different = 0;
  expected.forEach((r, i) => {
    const test = pairs[i];
    assert.deepEqual([r.a, r.b], [test.a, test.b]);
    raw = Math.max(raw, Math.abs(r.p - test.p));
    adjusted = Math.max(adjusted, Math.abs(r.adjusted - test.adjusted));
    different += Number((r.adjusted < 0.05) !== (test.adjusted < 0.05));
  });
  references[method] = {
    ...details,
    maxRawError: raw,
    maxAdjustedError: adjusted,
    different,
  };
}
console.log({ hl, references });
const stable = { identity, outcomes, report };
const dest = "benchmark/scale/results.json";
if (process.argv.includes("--record"))
  writeFileSync(
    dest,
    JSON.stringify({ stable, hl, references }, null, 2) + "\n",
    { flag: "wx" },
  );
else assert.deepEqual(JSON.parse(JSON.stringify(stable)), read(dest).stable);
for (const r of Object.values(references))
  assert.ok(
    r.maxRawError <= 1e-10 && r.maxAdjustedError <= 1e-10 && r.different === 0,
  );
