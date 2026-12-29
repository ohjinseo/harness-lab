import test from "node:test";
import assert from "node:assert/strict";
import { compare, grade, usage } from "../experiment/runner.mjs";
import { summarize, signTest, experimentPair } from "../src/experiment.ts";
import { readFile } from "node:fs/promises";
const tasks = JSON.parse(
  await readFile(new URL("../examples/tasks.json", import.meta.url)),
);
function experiment(command, repeats = 1) {
  return {
    arms: ["base", "candidate"].map((name) => ({
      name,
      instructions: name,
      command,
    })),
    timeoutMs: 4000,
    repeats,
  };
}
test("same inputs, private checks, fresh directories and counterbalanced order", async () => {
  const script = `
const fs=require('node:fs')
const prompt=fs.readFileSync(0,'utf8')
if(!prompt.includes('pageSize')||prompt.includes('partial')||fs.readdirSync('.').length!==2)process.exit(4)
fs.writeFileSync('marker','done')
if(fs.readFileSync('AGENTS.md','utf8')==='candidate')fs.writeFileSync('solution.js','function solve(x){return Math.ceil(x.count/x.pageSize)}')
console.log(JSON.stringify({type:"usage",tokens:4}))`;
  const r = await compare(
    experiment([process.execPath, "-e", script], 2),
    tasks.slice(0, 1),
  );
  assert.deepEqual(
    r.trials.map((t) => t.order),
    ["ab", "ba"],
  );
  assert.equal(r.summary.b.tokens, 8);
  assert.equal(r.summary.b.solved, 2);
  assert.equal(r.summary.a.solved, 0);
  assert.equal(r.summary.wins, 1);
  assert.equal(r.summary.p, 1);
  assert.equal(r.summary.verdict, "우위 판단 근거 부족");
  assert.throws(() => summarize({ ...r, trials: r.trials.slice(0, 1) }));
  assert.equal(experimentPair(r).reports[1].cases.length, 6);
  assert.ok(!JSON.stringify(r).includes("expected"));
  r.trials[1].repeat = 1;
  assert.throws(() => summarize(r));
});
test("execution errors stay visible and prevent inference", async () => {
  const config = experiment(["missing-hlab-command"]);
  config.arms[1].command = [process.execPath, "-e", "setInterval(()=>{},1000)"];
  config.timeoutMs = 100;
  const r = await compare(config, tasks.slice(0, 1));
  assert.equal(r.trials[0].a.error, "ENOENT");
  assert.equal(r.trials[0].b.error, "timeout");
  assert.equal(r.summary.p, null);
  assert.equal(experimentPair(r).reports[0].cases[0].status, "SKIP");
});
test("private grading resets state and stops invalid and looping code", async () => {
  const checks = [
    { input: 1, expected: 1 },
    { input: 2, expected: 1 },
  ];
  assert.deepEqual(
    await grade("let i=0;function solve(){return ++i}", checks),
    ["PASS", "PASS"],
  );
  assert.deepEqual(
    await grade("function solve(){while(true){}}", checks.slice(0, 1)),
    ["ERROR"],
  );
  assert.deepEqual(await grade("function solve(x){return x}", checks), [
    "PASS",
    "FAIL",
  ]);
});
test("token totals, exact sign test and preflight checks", async () => {
  assert.equal(usage(""), null);
  assert.equal(
    usage(
      '{"type":"turn.completed","usage":{"input_tokens":4,"cached_input_tokens":2,"output_tokens":1}}',
    ),
    5,
  );
  assert.equal(signTest(6, 0), 0.03125);
  assert.equal(signTest(0, 0), 1);
  await assert.rejects(compare(experiment(["node"]), [tasks[0], tasks[0]]));
});

test("non-finite numbers cannot pass a null check", async () => {
  assert.deepEqual(
    await grade("function solve(){return NaN}", [{ input: 0, expected: null }]),
    ["ERROR"],
  );
});
