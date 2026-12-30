import { suites, nativeTask, runNative } from "./native.mjs";
import { execFile } from "node:child_process";
import { promisify, isDeepStrictEqual } from "node:util";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  lstat,
  rm,
  cp,
  appendFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { observe, observeAll, calibrate, score } from "./probe.mjs";
import { tap, installTap } from "./tap.mjs";
import { execute } from "./process.mjs";

const git = promisify(execFile);
const sha = (x) => typeof x === "string" && /^[a-f0-9]{40}$/.test(x);
const safePath = (p) =>
  typeof p === "string" &&
  p
    .split("/")
    .every(
      (s) =>
        /^[a-zA-Z0-9_@.+-]+$/.test(s) &&
        ![".", "..", ".git", "agents.md"].includes(s.toLowerCase()),
    );
const command = (c) =>
  Array.isArray(c) &&
  c.length &&
  c.every((v) => typeof v === "string" && v.length);
export function validProject(t) {
  return (
    typeof t.repo === "string" &&
    /^[\w-]+\/[\w.-]+$/.test(t.repo) &&
    ![".", ".."].includes(t.repo.split("/")[1]) &&
    sha(t.base) &&
    sha(t.fixed) &&
    t.base !== t.fixed &&
    Array.isArray(t.files) &&
    t.files.length &&
    new Set(t.files).size === t.files.length &&
    t.files.every(safePath) &&
    (!Object.hasOwn(t, "setup") || command(t.setup)) &&
    t.tests.length <= 256 &&
    (Object.hasOwn(t, "runner")
      ? nativeTask(t)
      : t.tests.every((c, i) =>
          c.tap
            ? i === t.tests.length - 1 &&
              !c.probe &&
              Number.isSafeInteger(c.tap.count) &&
              c.tap.count > 0 &&
              Array.isArray(c.tap.files) &&
              c.tap.files.length &&
              c.tap.files.every(
                (p) =>
                  safePath(p) && p.startsWith("test/") && !t.files.includes(p),
              )
            : typeof c.probe === "string" && c.probe.trim(),
        ))
  );
}
async function temporary(fn) {
  const dir = await mkdtemp(join(tmpdir(), "hlab-project-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export async function fetchRevision(dir, repo, commit, restricted = false) {
  await mkdir(dir, { recursive: true });
  const run = (...args) =>
    git(restricted ? "/usr/bin/git" : "git", args, {
      cwd: dir,
      timeout: 120000,
      env: restricted
        ? {
            PATH: "/usr/bin:/bin",
            GIT_CONFIG_GLOBAL: "/dev/null",
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_TERMINAL_PROMPT: "0",
            GIT_ALLOW_PROTOCOL: "https",
          }
        : { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  await run("init", "-q");
  await run(
    "fetch",
    "-q",
    "--no-tags",
    "--depth=1",
    "https://github.com/" + repo + ".git",
    commit,
  );
  await run("checkout", "-q", "--detach", commit);
  if ((await run("rev-parse", "HEAD")).stdout.trim() !== commit)
    throw Error("checkout mismatch");
}
async function regular(root, file) {
  let path = root;
  for (const segment of file.split("/")) {
    path = join(path, segment);
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw Error("symlink: " + file);
  }
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size > 4_000_000)
    throw Error("invalid file: " + file);
  return path;
}
async function collect(dir, t) {
  const files = [];
  for (const file of t.files)
    files.push(await readFile(await regular(dir, file)));
  return files;
}
async function setup(dir, t) {
  if (t.setup) {
    const r = await execute(t.setup, dir, "", 180000);
    if (r.error) throw Error(t.id + " setup " + r.error);
  }
}
async function grade(base, t, files, frozen) {
  return temporary(async (dir) => {
    await cp(base, dir, { recursive: true, verbatimSymlinks: true });
    for (const [i, file] of t.files.entries())
      await writeFile(await regular(dir, file), files[i]);
    if (t.runner) {
      for (const [file, bytes] of frozen)
        await writeFile(await regular(dir, file), bytes);
      return runNative(dir, t, join(base, ".."));
    }
    const values = await observeAll(
      dir,
      t.tests.filter((c) => !c.tap),
    );
    if (frozen.length) {
      for (const [file, bytes] of frozen)
        await writeFile(await regular(dir, file), bytes);
      values.push(await tap(dir, t.tests.at(-1).tap.count));
    }
    return values;
  });
}
export async function prepare(root, t, fetcher = fetchRevision) {
  const base = join(root, "base");
  await fetcher(base, t.repo, t.base);
  const original = await collect(base, t);
  const frozen = [];
  const fixed = await temporary(async (dir) => {
    await fetcher(dir, t.repo, t.fixed);
    for (const file of suites[t.runner]?.files ??
      t.tests.at(-1).tap?.files ??
      [])
      frozen.push([file, await readFile(await regular(dir, file))]);
    return collect(dir, t);
  });
  await setup(base, t);
  const originalValues = await grade(base, t, original, frozen);
  const expected = await grade(base, t, fixed, frozen);
  if (
    t.runner &&
    (!originalValues[0].value.failed.length || expected[0].value.failed.length)
  )
    throw Error("Expected a red base and green upstream fix");
  if (!t.runner && frozen.length && expected.at(-1).value.failed.length)
    throw Error("upstream TAP failed on reference");
  const audit = (values) =>
    t.tests.flatMap((c, i) =>
      Object.hasOwn(c, "contract") &&
      (values[i].status !== "value" ||
        !isDeepStrictEqual(values[i].value, c.contract))
        ? [c.name]
        : [],
    );
  const audited = t.tests.filter((c) => Object.hasOwn(c, "contract")).length;
  // Native behavioral checks have independent answers, including cases
  // where the upstream patch itself does not satisfy the contract.
  const target = t.runner
    ? expected.map((v, i) =>
        i === 0 ? v : { status: "value", value: t.tests[i].contract },
      )
    : expected;
  const kinds = calibrate(t, originalValues, target);
  const before = score(originalValues, target);
  const after = score(expected, target);
  const fixedAgain = await grade(base, t, fixed, frozen);
  const again = await grade(base, t, original, frozen);
  const unstable = t.tests.filter(
    (c, i) =>
      !isDeepStrictEqual(expected[i], fixedAgain[i]) ||
      !isDeepStrictEqual(originalValues[i], again[i]),
  );
  if (unstable.length)
    throw Error(
      t.id +
        " unstable reference: " +
        unstable.map((c) => c.name).join(", ") +
        JSON.stringify([originalValues.at(-1), again.at(-1)]),
    );
  const reference = {
    ...(audited
      ? {
          contract: {
            count: audited,
            baseFailures: audit(originalValues),
            referenceFailures: audit(expected),
          },
        }
      : {}),
    ...(t.runner
      ? {
          official: {
            base: originalValues[0].value,
            reference: expected[0].value,
          },
        }
      : frozen.length
        ? {
            tap: {
              base: originalValues.at(-1).value,
              reference: expected.at(-1).value,
            },
          }
        : {}),
    repo: t.repo,
    base: t.base,
    fixed: t.fixed,
    files: t.files,
    kinds,
    before,
    after,
  };
  async function evaluate(dir) {
    const files = await collect(dir, t);
    const changedFiles = t.files.filter(
      (_, i) => !files[i].equals(original[i]),
    );
    const sourceHash = createHash("sha256")
      .update(JSON.stringify(files.map((f) => f.toString("base64"))))
      .digest("hex");
    const values = await grade(base, t, files, frozen);
    return {
      ...(audited ? { contractFailures: audit(values) } : {}),
      ...(t.runner
        ? { official: values[0].value }
        : frozen.length
          ? { tap: values.at(-1).value }
          : {}),
      changedFiles,
      sourceHash,
      checks: score(values, target),
    };
  }
  async function attempt(arm, timeout, isolation) {
    return temporary(async (dir) => {
      await cp(base, dir, { recursive: true, verbatimSymlinks: true });
      if (!t.runner && frozen.length) await installTap(dir);
      const instructions = join(dir, "AGENTS.md");
      try {
        await regular(dir, "AGENTS.md");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      await appendFile(instructions, "\n" + arm.instructions + "\n");
      const start = performance.now();
      const result = await execute(
        arm.command,
        dir,
        t.prompt +
          "\nRead AGENTS.md. Edit only these files: " +
          t.files.join(", ") +
          ".\n",
        timeout,
        isolation,
      );
      const ms = Math.round(performance.now() - start);
      const failure = (error) => ({
        ...result,
        ms,
        error,
        checks: t.tests.map(() => "ERROR"),
      });
      if (result.error) return failure(result.error);
      try {
        return { ...result, ms, ...(await evaluate(dir)) };
      } catch (e) {
        return failure(e.message);
      }
    });
  }
  async function replayPatch(patch) {
    return temporary(async (dir) => {
      const file = join(dir, t.files[0]);
      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, original[0]);
      await git("git", ["apply", "--", patch], { cwd: dir });
      return evaluate(dir);
    });
  }
  return { reference, attempt, evaluate, replayPatch };
}
export function validateOfflineTasks(tasks) {
  if (process.platform !== "darwin")
    throw Error("macos-offline requires macOS");
  if (tasks.some((t) => t.setup || t.runner || t.tests?.some((c) => c.tap)))
    throw Error("macos-offline rejects setup, native and TAP commands");
}
async function checkOffline() {
  await temporary(async (dir) => {
    const result = await execute(
      [
        "node",
        "-e",
        "require('node:fs').writeFileSync('index.js','module.exports=17')",
      ],
      dir,
      "",
      5000,
      "macos-offline",
    );
    if (result.error || (await observe(dir, "m.default")).value !== 17)
      throw Error(
        "macos-offline preflight failed. Check sandbox-exec and Node compatibility.",
      );
  });
}
export async function withProjects(tasks, fn, isolation) {
  if (isolation !== undefined && isolation !== "macos-offline")
    throw Error("Unknown isolation policy");
  if (isolation) {
    validateOfflineTasks(tasks);
    await checkOffline();
  }
  const fetcher = isolation
    ? (dir, repo, commit) => fetchRevision(dir, repo, commit, true)
    : fetchRevision;
  return temporary(async (root) => {
    const projects = new Map();
    for (const [i, t] of tasks.entries()) {
      if (!t.repo) continue;
      console.error(
        "검사 기준 확인 중 · " + t.repo + " @ " + t.base.slice(0, 8),
      );
      const project = await prepare(join(root, String(i)), t, fetcher);
      if (isolation) {
        const attempt = project.attempt;
        project.attempt = (arm, timeout) => attempt(arm, timeout, isolation);
        project.replayPatch = async () => {
          throw Error("macos-offline rejects external patch commands");
        };
      }
      projects.set(t.id, project);
    }
    return fn(projects);
  });
}
