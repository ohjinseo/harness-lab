// Exploratory leave-one-repository-out analysis, separate from the frozen protocol.
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { analyze, readPanel } from "../../experiment/repeated.mjs";
const csv = readFileSync(
  ".corpus/agentstats/reproduce/kth/kth_runs.csv",
  "utf8",
);
const { stable } = JSON.parse(
  readFileSync("benchmark/scale/results.json", "utf8"),
);
assert.equal(createHash("sha256").update(csv).digest("hex"), stable.identity);
const { agents, removed, pairs, tasks } = stable.report;
const [header, ...lines] = csv.trimEnd().split(/\r?\n/);
const rows = lines
  .map((line) => {
    const task = line.split(",")[1];
    assert.match(task, /^.+__.+-\d+$/);
    return { line, task, repo: task.slice(0, task.lastIndexOf("-")) };
  })
  .filter((r) => !removed.includes(r.task));
const repos = [...new Set(rows.map((r) => r.repo))].sort();
const tests = repos.map((repo) => {
  const keep = rows.filter((r) => r.repo !== repo);
  const r = analyze(readPanel([header, ...keep.map((x) => x.line)].join("\n")));
  assert.deepEqual(r.agents, agents);
  return {
    repo,
    excludedTasks: tasks - r.tasks,
    changed: r.pairs.flatMap((p, i) =>
      p.verdict === pairs[i].verdict ? [] : [i],
    ),
    deltas: r.pairs.map((p) => p.deltaPP),
  };
});
assert.equal(
  tests.reduce((s, t) => s + t.excludedTasks, 0),
  tasks,
);
const results = pairs.map(({ a, b, deltaPP, verdict }, i) => {
  const effects = tests.map((t) => t.deltas[i]);
  return {
    a,
    b,
    deltaPP,
    verdict,
    min: Math.min(...effects),
    max: Math.max(...effects),
    changes: tests.filter((t) => t.changed.includes(i)).map((t) => t.repo),
  };
});
const summary = {
  repos: tests.map(({ repo, excludedTasks, changed }) => ({
    repo,
    excludedTasks,
    changes: changed.length,
  })),
  unstable: results.filter((r) => r.changes.length).length,
  results,
};
console.log(
  summary.repos,
  summary.unstable,
  results.filter((r) => agents.indexOf(r.b) === agents.indexOf(r.a) + 6),
);
const out = "benchmark/scale/projects.json";
if (process.argv.includes("--record"))
  writeFileSync(out, JSON.stringify(summary, null, 2) + "\n", { flag: "wx" });
else assert.deepEqual(summary, JSON.parse(readFileSync(out, "utf8")));
