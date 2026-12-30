import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { summarize } from "../src/experiment.ts";
import { withProjects } from "./github.mjs";
import { validate } from "./runner.mjs";
import assert from "node:assert/strict";
if (
  process.argv.length > 3 ||
  (process.argv.length === 3 && process.argv[2] !== "--macos-offline")
)
  throw Error("Expected only --macos-offline");
const tasks = JSON.parse(await readFile("examples/github.json"));
const labels = ["Default", "Boundary review"];
validate(
  {
    arms: labels.map((name) => ({
      name,
      instructions: "",
      command: ["unused"],
    })),
    timeoutMs: 1,
    repeats: 1,
  },
  tasks,
);
const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const build = () => ({
  schema: "harness-lab/1",
  labels,
  mode: "recorded",
  repeats: 1,
  taskCount: tasks.length,
  suiteHash: hash(tasks),
  projects: {},
  trials: [],
});
const reports = [build(), build()];
const replay = async (projects) => {
  for (const t of tasks) {
    const project = projects.get(t.id);
    for (const [index, report] of reports.entries()) {
      report.projects[t.id] = project.reference;
      const trial = {
        task: t.id,
        repeat: 1,
        names: t.tests.map((c) => c.name),
      };
      for (const key of ["a", "b"]) {
        const dir = resolve(
          "benchmark/github",
          t.id,
          (index === 0 ? "AB" : "CD")[key === "a" ? 0 : 1],
        );
        trial[key] = {
          ms: null,
          tokens: null,
          error: null,
          ...(await project.evaluate(dir)),
        };
      }
      report.trials.push(trial);
    }
  }
};
await withProjects(
  tasks,
  replay,
  process.argv.includes("--macos-offline") ? "macos-offline" : undefined,
);
for (const [index, report] of reports.entries()) {
  report.fingerprint = hash([
    report.suiteHash,
    report.trials.map((t) => [t.a.sourceHash, t.b.sourceHash]),
  ]);
  report.summary = summarize(report);
  const file =
    index === 0
      ? "benchmark/github/results.json"
      : "benchmark/github/replication.json";
  assert.deepEqual(report, JSON.parse(await readFile(file)));
  console.log(report.summary);
}
