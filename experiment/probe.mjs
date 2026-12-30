import { realpath } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify, isDeepStrictEqual } from "node:util";
import { offlineNode } from "./offline.mjs";
const run = promisify(execFile);
// Only the probe and the candidate module enter this process. The oracle stays in the parent.
export async function observe(dir, probe) {
  dir = await realpath(dir);
  const code = `
 const emit=process.stdout.write.bind(process.stdout);
 const stringify=JSON.stringify;
 try{
  const m=await import('./index.js'),f=m.default;
  const v=await (${probe});
  emit(stringify(v===undefined?{status:"undefined"}:{status:"value",value:v}));
 }catch(e){emit(stringify({status:"throw",name:e?.name??"Error"}))}
 `;
  const args = [
    "--permission",
    "--allow-fs-read=" + dir,
    "--max-old-space-size=96",
    "--input-type=module",
    "-e",
    code,
  ];
  const [program, ...argv] =
    process.platform === "darwin"
      ? offlineNode(dir, args)
      : [process.execPath, ...args];
  try {
    const { stdout } = await run(program, argv, {
      cwd: dir,
      env: { TZ: "UTC", LANG: "en_US.UTF-8" },
      timeout: 3000,
      killSignal: "SIGKILL",
      maxBuffer: 131072,
    });
    const value = JSON.parse(stdout);
    if (
      value?.status === "undefined" ||
      value?.status === "throw" ||
      (value?.status === "value" && Object.hasOwn(value, "value"))
    )
      return value;
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "EACCES") throw e;
  }
  return { status: "invalid" };
}
export async function observeAll(dir, tests) {
  const results = [];
  for (let i = 0; i < tests.length; i += 6)
    results.push(
      ...(await Promise.all(
        tests.slice(i, i + 6).map((c) => observe(dir, c.probe)),
      )),
    );
  return results;
}
export function calibrate(t, before, after) {
  const kinds = after.map((v, i) => {
    if (
      !["value", "undefined"].includes(v.status) ||
      before[i].status === "invalid"
    )
      throw Error(
        t.id +
          " / " +
          t.tests[i].name +
          " invalid reference " +
          JSON.stringify([before[i], v]),
      );
    return isDeepStrictEqual(before[i], v) ? "regression" : "fix";
  });
  if (!kinds.includes("fix") || !kinds.includes("regression"))
    throw Error(t.id + " requires both a changed and an unchanged check");
  return kinds;
}
export function score(values, expected) {
  return values.map((v, i) =>
    v.status === "invalid"
      ? "ERROR"
      : isDeepStrictEqual(v, expected[i])
        ? "PASS"
        : "FAIL",
  );
}
