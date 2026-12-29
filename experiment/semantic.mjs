// Post-hoc diagnostic only. Does not modify the frozen evaluation.
import { observe } from "./probe.mjs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, copyFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
for (const arm of process.argv.slice(2)) {
  if (!/^[ABCD]$/.test(arm)) throw Error("unknown arm");
  const dir = await mkdtemp(join(tmpdir(), "hlab-semantic-"));
  try {
    await writeFile(join(dir, "package.json"), '{"type":"commonjs"}');
    await copyFile(
      resolve("benchmark/github/escape", arm, "index.js"),
      join(dir, "index.js"),
    );
    const value = await observe(
      dir,
      String.raw`(()=>{
 const raw='[-]\\-^$'
 const literal=new RegExp('^(?:'+f(raw)+')$','u')
 const chars=new RegExp('^['+f(raw)+']$','u')
 return literal.test(raw)&&!literal.test(raw+'x')&&[...raw].every(x=>chars.test(x))&&!'abc0'.split('').some(x=>chars.test(x))
 })()`,
    );
    assert.deepEqual(value, { status: "value", value: true });
    console.log(arm, "literal and character class OK");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
