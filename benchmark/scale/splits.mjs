// Post-hoc repeatability diagnostic. Reuse of runs makes splits dependent.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { compareRuns } from "../../experiment/repeated.mjs";
const {
  stable: { report },
} = JSON.parse(readFileSync("benchmark/scale/results.json", "utf8"));
const { agents, counts, pairs } = report;
const results = pairs.map(({ a, b }) => ({
  a,
  b,
  same: 0,
  tied: 0,
  reversed: 0,
  opposedNominal: 0,
}));
let splits = 0;
for (let mask = 1; mask < 1024; mask += 2) {
  const subset = (arm) =>
    Object.fromEntries(
      agents.map((a) => [
        a,
        counts[a].filter((_, i) => ((mask >> i) & 1) === arm),
      ]),
    );
  const left = subset(1);
  if (left[agents[0]].length !== 5) continue;
  const x = compareRuns({ ...report, counts: left });
  const y = compareRuns({ ...report, counts: subset(0) });
  splits++;
  results.forEach((r, i) => {
    const product = x[i].deltaPP * y[i].deltaPP;
    r[product === 0 ? "tied" : product < 0 ? "reversed" : "same"]++;
    if (product < 0 && x[i].p < 0.05 && y[i].p < 0.05) r.opposedNominal++;
    assert.ok(x[i].adjusted >= 0.05 && y[i].adjusted >= 0.05);
  });
}
assert.equal(splits, 126);
const summary = {
  splits,
  comparisons: splits * pairs.length,
  ...Object.fromEntries(
    ["same", "tied", "reversed", "opposedNominal"].map((k) => [
      k,
      results.reduce((n, r) => n + r[k], 0),
    ]),
  ),
};
assert.equal(
  summary.comparisons,
  summary.same + summary.tied + summary.reversed,
);
console.log(
  summary,
  results.filter((r) => agents.indexOf(r.b) === agents.indexOf(r.a) + 6),
);
const out = "benchmark/scale/splits.json";
if (process.argv.includes("--record"))
  writeFileSync(out, JSON.stringify({ summary, results }, null, 2) + "\n", {
    flag: "wx",
  });
else
  assert.deepEqual({ summary, results }, JSON.parse(readFileSync(out, "utf8")));
