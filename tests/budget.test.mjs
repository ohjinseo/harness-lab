import { test } from "node:test";
import assert from "node:assert/strict";
import { FixedBudget, solved } from "../experiment/budget.mjs";
import { rankOnly } from "../experiment/runner.mjs";
import { readPanel } from "../experiment/repeated.mjs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("all binary streams through eight pairs retain exactly the final rank at the first certain prefix", () => {
  for (let n = 1; n <= 8; n++)
    for (let bits = 0; bits < 4 ** n; bits++) {
      const counter = new FixedBudget(n);
      let sum = 0,
        done = false;
      for (let i = 0; i < n; i++) {
        const a = (bits >> (2 * i)) & 1,
          b = (bits >> (2 * i + 1)) & 1;
        sum += b - a;
        if (!done) {
          done = counter.push(a, b);
          const remaining = n - i - 1;
          assert.equal(
            done,
            Math.sign(sum - remaining) === Math.sign(sum + remaining),
          );
        }
      }
      const r = counter.result();
      assert.equal(r.rank, sum === 0 ? "tie" : sum > 0 ? "b" : "a");
      const [lo, hi] = r.finalDeltaBoundsPP;
      assert.ok(lo <= (100 * sum) / n && (100 * sum) / n <= hi);
    }
});
test("a possible tie requires another pair and incomplete observations cannot produce a rank", () => {
  for (const n of [0, -1, 1.5, NaN, Infinity])
    assert.throws(() => new FixedBudget(n));
  const c = new FixedBudget(2);
  assert.throws(() => c.push(0, null));
  assert.equal(c.push(0, 1), false);
  assert.throws(() => c.result());
  assert.equal(c.push(1, 0), true);
  assert.equal(c.result().rank, "tie");
  assert.throws(() => c.push(1, 1));
  const ok = { error: null, checks: ["PASS"] };
  for (const bad of [
    { error: "timeout" },
    { checks: [] },
    { checks: ["ERROR"] },
    { contractFailures: ["x"] },
  ])
    assert.throws(() => solved({ ...ok, ...bad }));
});
test("rank-only really skips launches and cannot enter repeated-run inference", async (ctx) => {
  const dir = await mkdtemp(join(tmpdir(), "hl-rank-"));
  ctx.after(() => rm(dir, { recursive: true, force: true }));
  const log = join(dir, "calls");
  const arms = ["baseline", "candidate"].map((name, i) => ({
    name,
    instructions: name,
    command: [
      process.execPath,
      "-e",
      `const fs=require('fs');fs.appendFileSync(${JSON.stringify(log)},"x");fs.writeFileSync("solution.js","function solve(){return ${i}}")`,
    ],
  }));
  const task = {
    id: "t",
    starter: "function solve(){}",
    tests: [{ name: "one", input: 0, expected: 1 }],
    prompt: "Return one.",
  };
  const r = await rankOnly({ arms, repeats: 5, timeoutMs: 4000 }, [task]);
  assert.equal((await readFile(log, "utf8")).length, 6);
  assert.equal(r.schema, "harness-lab/rank-1");
  assert.equal(r.trials.length, 3);
  assert.equal(r.ranking.skippedPairs, 2);
  assert.equal(r.ranking.rank, "b");
  assert.equal(r.summary, undefined);
  assert.throws(() => readPanel(JSON.stringify(r)));
});

import { observedUsage } from "../experiment/budget.mjs";
import { usage } from "../experiment/process.mjs";
test("missing token records and conflicting accounting never appear as savings", () => {
  const r = observedUsage([
    { a: { ms: 1, tokens: 0 }, b: { ms: 3, tokens: 4 } },
    { a: { ms: 2, tokens: null }, b: { ms: 4, tokens: 5 } },
  ]);
  assert.equal(r.total.calls, 4);
  assert.equal(r.total.ms, 10);
  assert.equal(r.total.tokens, null);
  assert.equal(r.total.tokensMeasured, 3);
  assert.equal(r.a.tokens, null);
  assert.equal(r.b.tokens, 9);
  const turn =
    '{"type":"turn.completed","usage":{"input_tokens":7,"output_tokens":3}}';
  const snapshot = '{"type":"usage","tokens":6}';
  assert.equal(usage(turn + "\n" + turn), 20);
  assert.equal(usage(snapshot + "\n" + snapshot), 6);
  assert.equal(usage(turn + "\n" + snapshot), null);
  assert.equal(usage(turn + '\n{"type":"turn.completed"}'), null);
  assert.equal(usage(turn.replace("7", "-1")), null);
  assert.equal(usage(turn.replace("7", String(Number.MAX_SAFE_INTEGER))), null);
});

import { tokenOrder } from "../experiment/budget.mjs";
import { compare } from "../experiment/runner.mjs";

test("schedule uses the first round only and preserves input order on incomplete costs", () => {
  const row = (a, b) => ({ a: { tokens: a }, b: { tokens: b } });
  assert.deepEqual(
    tokenOrder([row(1, 9), row(3, 2), row(0, 5)]).indices,
    [1, 2, 0],
  );
  assert.deepEqual(tokenOrder([row(1, 9), row(null, 1), row(0, 0)]), {
    indices: [0, 1, 2],
    policy: "input-missing-usage",
  });
});

test("live rank runs cheaper tasks first without changing A/B alternation", async () => {
  const script = `const fs=require("node:fs");
 const prompt=fs.readFileSync(0,"utf8");
 fs.writeFileSync("solution.js","function solve(){return 1}");
 console.log(JSON.stringify({type:"usage",tokens:prompt.startsWith("high")?90:10}));`;
  const arms = ["a", "b"].map((name) => ({
    name,
    instructions: name,
    command: [process.execPath, "-e", script],
  }));
  const tasks = ["high", "low"].map((id) => ({
    id,
    prompt: id,
    starter: "function solve(){}",
    tests: [{ name: "one", input: 0, expected: 1 }],
  }));
  const cfg = {
    arms,
    repeats: 2,
    timeoutMs: 4000,
    rankOrder: "first-round-tokens",
  };
  const r = await rankOnly(cfg, tasks);
  assert.deepEqual(
    r.trials.map((t) => [t.task, t.order]),
    [
      ["high", "ab"],
      ["low", "ba"],
      ["low", "ab"],
      ["high", "ba"],
    ],
  );
  assert.equal(r.ranking.order, "first-round-tokens");
  assert.equal(r.ranking.rank, "tie");
  assert.equal(r.observedUsage.total.tokens, 400);
  await assert.rejects(compare(cfg, tasks), /rankOrder/);
  await assert.rejects(
    rankOnly({ ...cfg, rankOrder: "invalid" }, tasks),
    /rankOrder/,
  );
});
