import { cp } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const exec = promisify(execFile);
const modules = fileURLToPath(
  new URL("../benchmark/semver/node_modules", import.meta.url),
);

// A zero exit without the full top-level plan is never a pass.
export function parseTap(text, status, count) {
  const plans = [...text.matchAll(/^1\.\.(\d+)\s*$/gm)];
  const rows = [...text.matchAll(/^(not ok|ok) (\d+) - (.+)$/gm)];
  if (
    plans.length !== 1 ||
    Number(plans[0][1]) !== count ||
    rows.length !== count ||
    rows.some(
      (r, i) => Number(r[2]) !== i + 1 || /#\s*(?:skip|todo)/i.test(r[3]),
    ) ||
    /^Bail out!/im.test(text)
  )
    throw Error("incomplete TAP report");
  const failed = rows
    .filter((r) => r[1] === "not ok")
    .map((r) => r[3].split(" #")[0])
    .sort();
  if (status !== Number(failed.length > 0)) throw Error("TAP exit mismatch");
  return { status: "value", value: { count, failed } };
}
export async function tap(dir, count) {
  const args = [
    join(modules, "tap/bin/run.js"),
    "--no-coverage",
    "--no-check-coverage",
    "--jobs=4",
    "--reporter=tap",
  ];
  const env = {
    PATH: dirname(process.execPath) + ":/usr/bin:/bin",
    NODE_PATH: modules,
    HOME: dir,
    TZ: "UTC",
    LANG: "en_US.UTF-8",
  };
  let result;
  try {
    result = await exec(process.execPath, args, {
      cwd: dir,
      env,
      maxBuffer: 16 * 1024 * 1024,
      timeout: 120000,
    });
  } catch (e) {
    if (e.code !== 1 || e.killed) throw e;
    result = e;
  }
  const value = parseTap(result.stdout, result.code ?? 0, count);
  return value;
}

export async function installTap(dir) {
  await cp(modules, join(dir, "node_modules"), {
    recursive: true,
    verbatimSymlinks: true,
    force: false,
    errorOnExist: true,
  });
}
