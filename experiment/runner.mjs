import { FixedBudget, observedUsage, solved, tokenOrder } from "./budget.mjs";
import { execute } from "./process.mjs";
export { usage } from "./process.mjs";
import { validProject, withProjects, validateOfflineTasks } from "./github.mjs";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import { summarize } from "../src/experiment.ts";

const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const nonempty = (x) => typeof x === "string" && x.trim();
export function validate(config, tasks) {
  const { arms, repeats, timeoutMs } = config;
  if (config.isolation !== undefined && config.isolation !== "macos-offline")
    throw Error("Unknown isolation policy");
  if (config.isolation === "macos-offline") {
    validateOfflineTasks(tasks);
    if (
      arms.some(
        (a) =>
          !["node", process.execPath].includes(a.command[0]) ||
          a.command.length !== 3 ||
          a.command[1] !== "-e",
      )
    )
      throw Error("macos-offline accepts only node -e scripts");
  }
  if (
    !Array.isArray(arms) ||
    arms.length !== 2 ||
    arms[0].name === arms[1].name ||
    !arms.every(
      (a) =>
        nonempty(a.name) &&
        typeof a.instructions === "string" &&
        Array.isArray(a.command) &&
        a.command.length &&
        a.command.every(nonempty),
    )
  )
    throw Error("두 하네스의 이름과 실행 명령을 확인하세요.");
  if (
    !Number.isInteger(repeats) ||
    repeats < 1 ||
    repeats > 100 ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 3600000
  )
    throw Error("반복 횟수 또는 시간 제한 오류");
  if (
    !Array.isArray(tasks) ||
    !tasks.length ||
    tasks.length > 1000 ||
    new Set(tasks.map((t) => t.id)).size !== tasks.length ||
    !tasks.every(
      (t) =>
        nonempty(t.id) &&
        nonempty(t.prompt) &&
        Array.isArray(t.tests) &&
        t.tests.length &&
        new Set(t.tests.map((c) => c.name)).size === t.tests.length &&
        t.tests.every((c) => nonempty(c.name)) &&
        (Object.hasOwn(t, "repo")
          ? validProject(t)
          : nonempty(t.starter) &&
            t.tests.every(
              (c) => Object.hasOwn(c, "input") && Object.hasOwn(c, "expected"),
            )),
    )
  )
    throw Error("과제 또는 검사 정의 오류");
}
export async function grade(source, tests) {
  const vm = await getQuickJS();
  return tests.map(({ input, expected }) => {
    try {
      const code =
        source +
        "\n;JSON.stringify(solve(JSON.parse(" +
        JSON.stringify(JSON.stringify(input)) +
        ')), (key,v)=>{if(typeof v==="number"&&!Number.isFinite(v)||typeof v==="undefined"||typeof v==="function"||typeof v==="symbol")throw Error();return v})';
      const value = vm.evalCode(code, {
        memoryLimitBytes: 16 * 1024 * 1024,
        shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 250),
      });
      return isDeepStrictEqual(JSON.parse(value), expected) ? "PASS" : "FAIL";
    } catch {
      return "ERROR";
    }
  });
}
async function attempt(arm, task, timeout, isolation) {
  const cwd = await mkdtemp(join(tmpdir(), "hlab-"));
  try {
    await writeFile(join(cwd, "AGENTS.md"), arm.instructions);
    const file = join(cwd, "solution.js");
    await writeFile(file, task.starter);
    const prompt =
      task.prompt +
      "\nRead AGENTS.md. Edit solution.js to define synchronous solve(input). Use plain JS without imports. Return a JSON value.\n";
    const start = performance.now();
    const result = await execute(arm.command, cwd, prompt, timeout, isolation);
    const ms = Math.round(performance.now() - start);
    let source;
    if (!result.error) {
      try {
        const stat = await lstat(file);
        if (!stat.isFile() || stat.size > 256000) throw Error();
        source = await readFile(file, "utf8");
      } catch {
        result.error = "invalid-submission";
      }
    }
    return {
      ...result,
      ms,
      sourceHash: source === undefined ? null : hash(source),
      checks: result.error
        ? task.tests.map(() => "ERROR")
        : await grade(source, task.tests),
    };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
export async function compare(config, tasks) {
  return runPair(config, tasks, false);
}
export async function rankOnly(config, tasks) {
  return runPair(config, tasks, true);
}
async function runPair(config, tasks, ranking) {
  validate(config, tasks);
  if (
    config.rankOrder !== undefined &&
    (!ranking || config.rankOrder !== "first-round-tokens")
  )
    throw Error("rankOrder requires rank mode and first-round-tokens");

  const run = async (projects) => {
    const { arms, repeats, timeoutMs } = config;
    const budget = ranking ? new FixedBudget(tasks.length * repeats) : null;
    if (
      ranking &&
      Array.from(projects.values()).some(
        (p) => p.reference.contract?.referenceFailures?.length,
      )
    )
      throw Error("Resolve reference contract discrepancies before ranking");
    const report = {
      schema: ranking ? "harness-lab/rank-1" : "harness-lab/1",
      taskCount: tasks.length,
      labels: arms.map((a) => a.name),
      fingerprint: hash({ config, tasks }),
      suiteHash: hash(tasks),
      armHashes: arms.map(hash),
      repeats,
      timeoutMs,
      node: process.version,
      isolation: config.isolation ?? "trusted-local",
      projects: Object.fromEntries(
        [...projects].map(([id, p]) => [id, p.reference]),
      ),
      trials: [],
    };
    let schedule = { indices: tasks.map((_, i) => i), policy: "input" };
    for (let repeat = 1; repeat <= repeats; repeat++) {
      if (repeat === 2 && config.rankOrder === "first-round-tokens")
        schedule = tokenOrder(report.trials);
      for (const idx of schedule.indices) {
        const t = tasks[idx];
        const order = (idx + repeat) % 2 ? "ab" : "ba";
        const trial = {
          task: t.id,
          repeat,
          order,
          names: t.tests.map((c) => c.name),
        };
        for (const key of order)
          trial[key] = t.repo
            ? await projects
                .get(t.id)
                .attempt(arms[key === "a" ? 0 : 1], timeoutMs)
            : await attempt(
                arms[key === "a" ? 0 : 1],
                t,
                timeoutMs,
                config.isolation,
              );
        report.trials.push(trial);
        if (budget?.push(solved(trial.a), solved(trial.b)))
          return {
            ...report,
            ranking: { ...budget.result(), order: schedule.policy },
            observedUsage: observedUsage(report.trials),
          };
      }
    }
    return { ...report, summary: summarize(report) };
  };
  return withProjects(tasks, run, config.isolation);
}
