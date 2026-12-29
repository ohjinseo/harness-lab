import { spawn } from "node:child_process";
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
        nonempty(t.starter) &&
        Array.isArray(t.tests) &&
        t.tests.length &&
        new Set(t.tests.map((c) => c.name)).size === t.tests.length &&
        t.tests.every(
          (c) =>
            nonempty(c.name) &&
            Object.hasOwn(c, "input") &&
            Object.hasOwn(c, "expected"),
        ),
    )
  )
    throw Error("과제 또는 검사 정의 오류");
}
export function usage(output) {
  let tokens = null;
  for (const line of output.split("\n")) {
    try {
      const event = JSON.parse(line);
      if (event.type === "turn.completed") {
        const u = event.usage;
        const n = u.input_tokens + u.output_tokens;
        if (Number.isSafeInteger(n) && n >= 0) tokens = (tokens ?? 0) + n;
      } else if (
        event.type === "usage" &&
        Number.isSafeInteger(event.tokens) &&
        event.tokens >= 0
      )
        tokens = event.tokens;
    } catch {}
  }
  return tokens;
}
function execute(command, cwd, prompt, timeout) {
  return new Promise((resolve) => {
    const [program, ...args] = command;
    const env = { ...process.env, PWD: cwd };
    delete env.INIT_CWD;
    const child = spawn(program, args, {
      cwd,
      env,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "ignore"],
    });
    let output = "",
      error = null;
    function stop(reason) {
      if (error) return;
      error = reason;
      try {
        if (process.platform === "win32") child.kill("SIGKILL");
        else process.kill(-child.pid, "SIGKILL");
      } catch {}
    }
    const timer = setTimeout(() => stop("timeout"), timeout);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      if (output.length + chunk.length > 4_000_000) stop("output-limit");
      else output += chunk;
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
    child.on("error", (e) => {
      error = e.code || "spawn";
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        error: error ?? (code === 0 ? null : "exit " + code),
        tokens: usage(output),
      });
    });
  });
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
async function attempt(arm, task, timeout) {
  const cwd = await mkdtemp(join(tmpdir(), "hlab-"));
  try {
    await writeFile(join(cwd, "AGENTS.md"), arm.instructions);
    const file = join(cwd, "solution.js");
    await writeFile(file, task.starter);
    const prompt =
      task.prompt +
      "\nRead AGENTS.md. Edit solution.js to define synchronous solve(input). Use plain JS without imports. Return a JSON value.\n";
    const start = performance.now();
    const result = await execute(arm.command, cwd, prompt, timeout);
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
  validate(config, tasks);
  const { arms, repeats, timeoutMs } = config;
  const report = {
    schema: "harness-lab/1",
    taskCount: tasks.length,
    labels: arms.map((a) => a.name),
    fingerprint: hash({ config, tasks }),
    suiteHash: hash(tasks),
    armHashes: arms.map(hash),
    repeats,
    timeoutMs,
    node: process.version,
    trials: [],
  };
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const [idx, t] of tasks.entries()) {
      const order = (idx + repeat) % 2 ? "ab" : "ba";
      const trial = {
        task: t.id,
        repeat,
        order,
        names: t.tests.map((c) => c.name),
      };
      for (const key of order)
        trial[key] = await attempt(arms[key === "a" ? 0 : 1], t, timeoutMs);
      report.trials.push(trial);
    }
  }
  return { ...report, summary: summarize(report) };
}
