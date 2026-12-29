import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";

export const suites = [
  "development",
  "holdout",
  "transfer",
  "replication",
  "verified",
];
const methods = [
  "lab",
  "unmodified",
  "fastCheck",
  "jsVerify",
  "fastCheckGuided",
  "jsVerifyGuided",
  "fastCheckStratified",
  "jsVerifyStratified",
  "shortest",
];
const average = (a) =>
  a.length ? a.reduce((sum, n) => sum + n, 0) / a.length : null;
export function aggregate(records) {
  const byId = new Map();
  for (const [name, run] of Object.entries(records)) {
    if (!run.profile || run.budget !== 8 || run.repeats !== 200)
      throw Error("Incompatible benchmark settings");
    for (const row of run.rows) {
      const key = name + "/" + row.id;
      if (byId.has(key)) throw Error("Duplicate function " + key);
      byId.set(key, row);
    }
  }
  const passed = [...byId.entries()].filter(([, r]) => r.smokePass);
  const bugs = passed.filter(([, r]) => r.bug);
  const scores = {};
  for (const method of methods) {
    const curve = Array.from({ length: 8 }, (_, i) =>
      average(bugs.map(([, r]) => r.curve[method][i])),
    );
    const accuracy = average(
      passed.map(([, r]) => (r.bug ? r.hit[method] : 1 - r.hit[method])),
    );
    scores[method] = {
      recall: curve[7],
      accuracy,
      meanRecall: bugs.length ? average(curve) : null,
      curve,
    };
  }
  return {
    inputs: Object.values(records)[0].inputs,
    functions: byId.size,
    passed: passed.length,
    defects: bugs.length,
    scores,
    evidence: bugs.map(([id, r]) => ({
      id,
      firstHit: r.curve.lab.indexOf(1) + 1 || null,
      rates: Object.fromEntries(
        methods.map((method) => [method, r.hit[method]]),
      ),
    })),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const node = process.env.npm_node_execpath || process.execPath;
  const args = process.argv.slice(2);
  if (
    !args[0] ||
    args.slice(1).some((a) => !["--development", "--fetch"].includes(a))
  )
    throw Error(
      "Pass a source directory and optionally --fetch or --development",
    );
  const path = (name) => fileURLToPath(new URL(name, import.meta.url));
  const directory = resolve(args[0]);
  const dev = args.includes("--development");
  const env = { ...process.env, HARNESS_CPYTHON_TESTS: directory };
  if (
    execFileSync(node, ["-p", "process.versions.unicode"], {
      encoding: "utf8",
    }).trim() !== "17.0"
  )
    throw Error("Use Node.js 24.22.0 with Unicode 17.0");
  execFileSync(
    process.env.PYTHON || "python3",
    [
      "-B",
      path("corpus.py"),
      directory,
      ...(args.includes("--fetch") ? ["--fetch"] : []),
    ],
    { stdio: "inherit" },
  );
  const runs = {};
  for (const name of suites) {
    console.error("Replaying " + name);
    runs[name] = JSON.parse(
      execFileSync(
        node,
        [
          path("run.mjs"),
          "--profile",
          ...(dev ? [] : ["--validation"]),
          ...(name === "development" ? [] : ["--" + name]),
        ],
        { env, encoding: "utf8", maxBuffer: 8000000 },
      ),
    );
  }
  const output = aggregate(runs);
  const reference = JSON.parse(
    readFileSync(path("public-results.json"), "utf8"),
  )[dev ? "development" : "validation"];
  if (JSON.stringify(output) !== JSON.stringify(reference))
    throw Error("Replay differs from published metrics");
  console.log(JSON.stringify(output, null, 2));
}
