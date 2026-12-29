import { portableSource } from "./portable.mjs";
const holdout = process.argv.includes("--holdout"),
  original = process.argv.includes("--v1");
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as equal } from "node:util";
import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import * as fc from "fast-check";
import jsc from "jsverify";
import { prioritize, proxies } from "./select.mjs";
import { compareTests, regression } from "../../src/model.ts";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const submissions = JSON.parse(
  readFileSync(here(holdout ? "holdout.json" : "codex.json"), "utf8"),
);
const smoke = Object.fromEntries(
  Object.entries(submissions).map(([id, v]) => [id, v.smoke]),
);
const ref = JSON.parse(
  execFileSync(
    process.env.PYTHON || "python3",
    [
      "-B",
      here("oracle.py"),
      ...(holdout ? ["--holdout"] : []),
      ...(process.argv.includes("--initial") ? [] : ["--extended"]),
    ],
    { input: JSON.stringify(smoke), maxBuffer: 64000000 },
  ),
);
const engine = await getQuickJS();
const budget = 8,
  repeats = 200;
function exercise(fn, xs) {
  const code =
    "const f=(" +
    fn +
    ");JSON.stringify(" +
    JSON.stringify(xs) +
    ".map(x=>{try{return f(x)}catch{return null}}))";
  return JSON.parse(
    engine.evalCode(code, {
      memoryLimitBytes: 32 * 1024 * 1024,
      shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 3000),
    }),
  );
}
function random(seed) {
  let x = seed;
  return () => {
    x = (Math.imul(1664525, x) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}
function shuffle(a, rand) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
async function samples(pool, seed) {
  const count = Math.min(pool.length, budget);
  if (pool.length <= budget) return [pool, pool];
  const a = await fc.sample(fc.integer({ min: 0, max: pool.length - 1 }), {
    seed,
    numRuns: 64,
  });
  const rand = random(seed);
  jsc.random.setStateString(
    "00" + shuffle([..."0123456789abcdef"], rand).join(""),
  );
  const gen = jsc.integer(0, pool.length - 1).generator;
  const b = Array.from({ length: 64 }, () => gen(10));
  return [a, b].map((indexes) => {
    const picks = [...new Set(indexes)].slice(0, count).map((i) => pool[i]);
    if (picks.length !== count) throw Error("Insufficient distinct samples");
    return picks;
  });
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const methods = [
  "lab",
  "fastCheck",
  "jsVerify",
  "fastCheckGuided",
  "jsVerifyGuided",
];
const rows = [];
for (const [id, fn] of Object.entries(submissions)) {
  const xs = [],
    ys = [];
  ref.inputs.forEach((x, i) => {
    if (!smoke[id].includes(x)) {
      xs.push(x);
      ys.push(ref.expected[id][i]);
    }
  });
  const probes = proxies(id);
  if (!original) {
    const values = exercise(portableSource(id), xs);
    if (values.some((v) => v != null)) {
      const cache = new Map(xs.map((x, i) => [x, values[i]]));
      probes.push((x) => cache.get(x));
    }
  }
  const selected = prioritize(xs, ys, probes, budget);
  const pool = xs.map((_, i) => i),
    diff = pool.filter((i) => probes.some((p) => !equal(p(xs[i]), ys[i])));
  const rest = pool.filter((i) => !diff.includes(i));
  const sets = {
    lab: [selected],
    fastCheck: [],
    jsVerify: [],
    fastCheckGuided: [],
    jsVerifyGuided: [],
  };
  for (let seed = 1; seed <= repeats; seed++) {
    const raw = await samples(pool, seed);
    const guided =
      diff.length >= budget
        ? await samples(diff, seed)
        : (await samples(rest, seed)).map((s) =>
            diff.concat(s).slice(0, budget),
          );
    for (let k = 0; k < 2; k++) {
      sets[methods[k + 1]].push(raw[k]);
      sets[methods[k + 3]].push(guided[k]);
    }
  }
  const outputs = exercise(fn.fn, smoke[id].concat(xs));
  const smokePass = equal(outputs.slice(0, 2), ref.smoke[id]);

  const wrong = ys.map((y, i) => !equal(y, outputs[i + 2]));
  const report = (indices, candidate) => ({
    name: id,
    cases: indices.map((i) => ({
      suite: id,
      class: "",
      name: String(i),
      status: candidate && wrong[i] ? "FAIL" : "PASS",
    })),
  });
  function found(indices) {
    if (
      indices.length !== budget ||
      new Set(indices).size !== budget ||
      indices.some((i) => !Number.isInteger(i) || i < 0 || i >= xs.length)
    )
      throw Error("Invalid selection");
    return Number(
      compareTests(report(indices, false), report(indices, true)).some(
        regression,
      ),
    );
  }
  const hit = Object.fromEntries(
    methods.map((m) => [m, mean(sets[m].map(found))]),
  );
  const i = selected.find((j) => wrong[j]) ?? wrong.indexOf(true);
  rows.push({
    id,
    smokePass,
    bug: !smokePass || wrong.some(Boolean),
    hit,
    inputs: selected.map((j) => xs[j]),
    example:
      i < 0
        ? null
        : { input: xs[i], expected: ys[i], observed: outputs[i + 2] },
  });
}
const missed = rows.filter((r) => r.smokePass && r.bug);
const clean = rows.filter((r) => !r.bug);

function summary(method) {
  if (!missed.length) return { recall: null, delta: null, interval: null };
  const rates = missed.map((r) => r.hit[method]);
  const deltas = missed.map((r) => r.hit.lab - r.hit[method]);
  const rng = random(37);
  const boot = Array.from({ length: 10000 }, () =>
    mean(deltas.map(() => deltas[Math.floor(rng() * deltas.length)])),
  ).sort((a, b) => a - b);
  const fp = clean.filter((r) => r.hit[method] > 0).length;
  return {
    recall: mean(rates),
    accuracy:
      (mean(rates) * missed.length + clean.length - fp) /
      (missed.length + clean.length),
    fp,
    delta: mean(deltas),
    interval: [boot[249], boot[9749]],
  };
}
console.log(
  JSON.stringify(
    {
      holdout,
      original,
      inputs: ref.inputs.length,
      budget,
      repeats,
      functions: rows.length,
      smokeFailures: rows.length - missed.length - clean.length,
      missed: missed.length,
      clean: clean.length,
      summary: Object.fromEntries(methods.map((m) => [m, summary(m)])),
      rows,
    },
    null,
    2,
  ),
);
