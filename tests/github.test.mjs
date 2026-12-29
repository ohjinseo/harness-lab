import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepare, validProject } from "../experiment/github.mjs";
import { calibrate, observe } from "../experiment/probe.mjs";
import { summarize } from "../src/experiment.ts";

const t = {
  id: "x",
  prompt: "increment nonzero",
  repo: "org/repo",
  base: "a".repeat(40),
  fixed: "b".repeat(40),
  files: ["index.js"],
  tests: [
    { name: "nonzero", probe: "f(1)" },
    { name: "zero", probe: "f(0)" },
  ],
};
async function stage(ctx) {
  const root = await mkdtemp(join(tmpdir(), "hlab-test-"));
  ctx.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function fetcher(dir, repo, sha) {
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "index.js"),
    sha === t.base ? "module.exports=x=>x" : "module.exports=x=>x?x+1:0",
  );
  await writeFile(join(dir, "AGENTS.md"), "old");
  await writeFile(join(dir, "helper.js"), "module.exports=0");
}
function arm(code) {
  return { instructions: "added", command: [process.execPath, "-e", code] };
}
test("project preflight detects vacuous checks and rejects unsafe revisions and paths", () => {
  assert.ok(validProject(t));
  for (const invalid of [
    { base: "main" },
    { fixed: t.base },
    { repo: "other/x/y" },
    { files: ["../index.js"] },
    { files: [".git/config"] },
    { files: ["AGENTS.md"] },
    { files: ["/tmp"] },
  ]) {
    assert.ok(!validProject({ ...t, ...invalid }));
  }
  assert.throws(() =>
    calibrate(t, [{ status: "undefined" }], [{ status: "undefined" }]),
  );
  assert.throws(() =>
    calibrate(t, [{ status: "value", value: 1 }], [{ status: "throw" }]),
  );
});
test("independent checks ignore changes to unrelated files and preserve project instructions", async (ctx) => {
  const root = await stage(ctx);
  const p = await prepare(root, t, fetcher);
  assert.deepEqual(p.reference.before, ["FAIL", "PASS"]);
  assert.deepEqual(p.reference.after, ["PASS", "PASS"]);
  const first = await p.attempt(
    arm(`
 const fs=require('fs')
 if(fs.readFileSync('AGENTS.md','utf8')!=='old\\nadded\\n')process.exit(1)
 fs.writeFileSync('helper.js','module.exports=1')
 fs.writeFileSync('index.js',"module.exports=x=>x?x+require('./helper.js'):0")
 `),
    5000,
  );
  assert.deepEqual(first.checks, ["FAIL", "PASS"]);
  const second = await p.attempt(
    arm(`
 const fs=require('fs')
 if(fs.readFileSync('index.js','utf8')!=='module.exports=x=>x')process.exit(1)
 fs.writeFileSync('index.js','module.exports=x=>x?x+1:0')
 `),
    5000,
  );
  assert.deepEqual(second.checks, ["PASS", "PASS"]);
  assert.deepEqual(second.changedFiles, ["index.js"]);
  const spoof = await p.attempt(
    arm("require('fs').writeFileSync('index.js','process.exit(0)')"),
    5000,
  );
  assert.deepEqual(spoof.checks, ["ERROR", "ERROR"]);
  const link = await p.attempt(
    arm(
      "const fs=require('fs');fs.unlinkSync('index.js');fs.symlinkSync('helper.js','index.js')",
    ),
    5000,
  );
  assert.ok(link.error);
});
test("evaluator inherits no secrets and cannot read sibling files", async (ctx) => {
  const root = await stage(ctx);
  const dir = join(root, "child");
  await fetcher(dir, t.repo, t.base);
  await writeFile(join(root, "private"), "private");
  assert.equal((await observe(dir, "process.env.HOME")).status, "undefined");
  assert.equal(
    (
      await observe(
        dir,
        "(await import('node:fs')).readFileSync('../private','utf8')",
      )
    ).status,
    "throw",
  );
});
test("shared loss of baseline behavior blocks adoption even if every paired task improves", () => {
  const x = {
    schema: "harness-lab/1",
    labels: ["a", "b"],
    repeats: 1,
    taskCount: 7,
    projects: {},
    fingerprint: "d".repeat(64),
    trials: [],
  };
  for (let i = 0; i < 7; i++) {
    const task = String(i);
    x.projects[task] = {
      repo: "a/b",
      base: t.base,
      kinds: ["fix", "regression"],
    };
    const run = (checks) => ({ checks, ms: null, error: null, tokens: null });
    x.trials.push({
      task,
      repeat: 1,
      names: ["fix", "existing"],
      a: run(["FAIL", i ? "PASS" : "FAIL"]),
      b: run(["PASS", i ? "PASS" : "FAIL"]),
    });
  }
  const s = summarize(x);
  assert.equal(s.p, 0.03125);
  assert.equal(s.gained.length, 6);
  assert.equal(s.brokenBaseline.length, 1);
  assert.equal(s.decision, "기존 동작 실패로 교체 보류");
  assert.equal(s.a.ms, null);
});
