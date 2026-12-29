// Run under the Node that started npm, even when a different "node" is earlier in PATH.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const node = process.env.npm_node_execpath || process.execPath;
const runtime = execFileSync(node, ["-p", "process.versions.unicode"], {
  encoding: "utf8",
}).trim();
if (runtime !== "17.0")
  throw Error(
    "Use Node.js 24.22.0 with Unicode 17.0 to reproduce the published scores.",
  );
const suites = {
  development: [],
  holdout: ["--holdout"],
  transfer: ["--transfer"],
  replication: ["--replication"],
  verified: ["--verified"],
};
const args = process.argv.slice(2);
const target = args[0] ?? "verified";
const hypothesis = process.env.HARNESS_HYPOTHESIS === "1";
if (![...Object.keys(suites), "all"].includes(target) || args.length > 1)
  throw Error(
    "Choose development, holdout, transfer, replication, verified or all",
  );
for (const [name, flags] of Object.entries(suites)) {
  if (target !== "all" && target !== name) continue;
  const expected = JSON.parse(
    readFileSync(new URL(name + "-results.json", import.meta.url)),
  );
  if (name === "verified") {
    if (hypothesis) flags.push("--hypothesis");
    else {
      delete expected.summary.hypothesisStratified;
      for (const row of expected.rows) {
        delete row.hit.hypothesisStratified;
        delete row.curve.hypothesisStratified;
      }
      console.log(
        "Optional Hypothesis replay skipped. See docs/agent-benchmark.md.",
      );
    }
  }
  const actual = JSON.parse(
    execFileSync(
      node,
      [fileURLToPath(new URL("run.mjs", import.meta.url)), ...flags],
      { encoding: "utf8", maxBuffer: 4000000 },
    ),
  );
  assert.deepEqual(actual, expected, name + " differs from the published run");
  console.log(
    name +
      " — " +
      actual.functions +
      " functions, " +
      actual.missed +
      " missed by smoke tests, " +
      actual.inputs +
      " inputs",
  );
  console.table(
    Object.entries(actual.summary).map(([method, row]) => ({
      method,
      recall: row.recall.toFixed(4),
      accuracy: row.accuracy.toFixed(4),
      first: row.curve?.[0].toFixed(4) ?? "-",
      meanRecall: row.meanRecall?.toFixed(4) ?? "-",
    })),
  );
}
