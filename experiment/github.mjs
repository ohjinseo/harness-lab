import { execFile } from "node:child_process";
import { promisify } from "node:util";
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
import { observeAll, calibrate, score } from "./probe.mjs";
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
    t.tests.length <= 100 &&
    t.tests.every((c) => typeof c.probe === "string" && c.probe.trim())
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
async function fetchRevision(dir, repo, commit) {
  await mkdir(dir, { recursive: true });
  const run = (...args) =>
    git("git", args, {
      cwd: dir,
      timeout: 120000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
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
async function grade(base, t, files) {
  return temporary(async (dir) => {
    await cp(base, dir, { recursive: true, verbatimSymlinks: true });
    for (const [i, file] of t.files.entries())
      await writeFile(await regular(dir, file), files[i]);
    return observeAll(dir, t.tests);
  });
}
export async function prepare(root, t, fetcher = fetchRevision) {
  const base = join(root, "base");
  await fetcher(base, t.repo, t.base);
  const original = await collect(base, t);
  const fixed = await temporary(async (dir) => {
    await fetcher(dir, t.repo, t.fixed);
    return collect(dir, t);
  });
  await setup(base, t);
  const originalValues = await grade(base, t, original);
  const expected = await grade(base, t, fixed);
  const kinds = calibrate(t, originalValues, expected);
  const before = score(originalValues, expected);
  const after = score(await grade(base, t, fixed), expected);
  if (
    after.some((v) => v !== "PASS") ||
    JSON.stringify(originalValues) !==
      JSON.stringify(await grade(base, t, original))
  )
    throw Error(t.id + " unstable reference");
  const reference = {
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
    return {
      changedFiles,
      sourceHash,
      checks: score(await grade(base, t, files), expected),
    };
  }
  async function attempt(arm, timeout) {
    return temporary(async (dir) => {
      await cp(base, dir, { recursive: true, verbatimSymlinks: true });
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
  return { reference, attempt, evaluate };
}
export async function withProjects(tasks, fn) {
  return temporary(async (root) => {
    const projects = new Map();
    for (const [i, t] of tasks.entries()) {
      if (!t.repo) continue;
      console.error(
        "검사 기준 확인 중 · " + t.repo + " @ " + t.base.slice(0, 8),
      );
      projects.set(t.id, await prepare(join(root, String(i)), t));
    }
    return fn(projects);
  });
}
