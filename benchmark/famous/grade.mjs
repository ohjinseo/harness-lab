import { readFile, writeFile, mkdtemp, rm, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { observeAll, calibrate, score } from "../../experiment/probe.mjs";
const root = process.env.HL_FAMOUS_DIR ?? ".corpus/famous";
const sources = join(root, "sources");
const load = async (file) => JSON.parse(await readFile(file, "utf8"));
const projects = await load("examples/github.json");
const trials = (await readdir(join(root, "trials"))).sort();
const reports = {};
async function run(task, path, tests) {
  const stage = await mkdtemp(join(tmpdir(), "hl-fixed-"));
  try {
    await writeFile(join(stage, "index.js"), await readFile(path));
    if (task !== "move")
      await writeFile(
        join(stage, "package.json"),
        await readFile(join(sources, task + "-base-package.json")),
      );
    return await observeAll(stage, tests);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
for (const task of projects.filter((t) =>
  ["pretty-bytes", "decamelize"].includes(t.id),
)) {
  const id = task.id;
  const before = await run(
    id,
    join(sources, id + "-base-index.js"),
    task.tests,
  );
  const after = await run(
    id,
    join(sources, id + "-fixed-index.js"),
    task.tests,
  );
  const kinds = calibrate(task, before, after);
  for (const trial of trials.filter((t) => t.startsWith("implementation-"))) {
    const path = join(root, "trials", trial, id + ".js");
    let values;
    try {
      values = await run(id, path, task.tests);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      values = task.tests.map(() => ({ status: "invalid" }));
    }
    const checks = score(values, after);
    reports[trial] ??= {};
    reports[trial][id] = {
      count: checks.length,
      passed: checks.filter((s) => s === "PASS").length,
      failed: task.tests.flatMap((t, i) =>
        checks[i] === "PASS"
          ? []
          : [{ name: t.name, kind: kinds[i], result: checks[i] }],
      ),
    };
  }
}
for (const trial of trials.filter((t) => t.startsWith("review-"))) {
  let answer = {};
  try {
    answer = JSON.parse(
      (await readFile(join(root, "trials", trial, "answer"), "utf8"))
        .trim()
        .replace(/^```(?:json)?\s*|\s*```$/g, ""),
    );
  } catch {}
  const r = (reports[trial] = {});
  for (const [k, id] of [
    ["ms", "ms"],
    ["indent", "indent-string"],
    ["move", "move"],
  ]) {
    const claim = answer?.[k];
    if (k === "move" && claim === null) {
      r[k] = { clean: true };
      continue;
    }
    if (!Array.isArray(claim?.args) || !Object.hasOwn(claim, "expected")) {
      r[k] =
        k === "move" ? { clean: false, invalid: true } : { verified: false };
      continue;
    }
    const tests = [
      {
        probe:
          "f(...JSON.parse(" +
          JSON.stringify(JSON.stringify(claim.args)) +
          "))",
      },
    ];
    const expected = { status: "value", value: claim.expected };
    if (k === "move") {
      const [observed] = await run(id, join(sources, "control.js"), tests);
      r[k] = { clean: false, claim, observed };
      continue;
    }
    const [original] = await run(
      id,
      join(sources, id + "-base-index.js"),
      tests,
    );
    const [fixed] = await run(id, join(sources, id + "-fixed-index.js"), tests);
    r[k] = {
      verified:
        original.status !== "invalid" &&
        !isDeepStrictEqual(original, expected) &&
        isDeepStrictEqual(fixed, expected),
      claim,
      original,
      fixed,
    };
  }
}
await writeFile(join(root, "graded.json"), JSON.stringify(reports, null, 2));
console.log(Object.keys(reports).length);
