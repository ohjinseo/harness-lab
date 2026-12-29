import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { withProjects, validProject } from "./github.mjs";
import { summarize } from "../src/experiment.ts";
import assert from "node:assert/strict";
const tasks = JSON.parse(await readFile("examples/semver.json"));
assert.ok(tasks.every(validProject));
const report = {
  schema: "harness-lab/1",
  labels: ["Default", "Boundary review"],
  mode: "recorded",
  repeats: 1,
  taskCount: tasks.length,
  projects: {},
  trials: [],
  node: process.version,
};
await withProjects(tasks, async (projects) => {
  for (const t of tasks) {
    const { reference, evaluate } = projects.get(t.id);
    const trial = { task: t.id, repeat: 1, names: t.tests.map((c) => c.name) };
    for (const key of ["a", "b"]) {
      const r = await evaluate(resolve("benchmark/semver", key.toUpperCase()));
      trial[key] = { ms: null, tokens: null, error: null, ...r };
    }
    report.projects[t.id] = reference;
    report.trials.push(trial);
    console.log(t.id, reference.tap, trial.a.tap, trial.b.tap);
  }
});
report.fingerprint = createHash("sha256")
  .update(
    JSON.stringify([
      tasks,
      report.trials.map((t) => [t.a.sourceHash, t.b.sourceHash]),
    ]),
  )
  .digest("hex");
report.summary = summarize(report);
const path = "benchmark/semver/results.json";
if (process.argv[2] === "--record")
  await writeFile(path, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
else
  assert.deepEqual(
    { ...report, node: undefined },
    { ...JSON.parse(await readFile(path)), node: undefined },
  );
console.log(report.summary);
