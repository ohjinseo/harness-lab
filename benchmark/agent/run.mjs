import { portableSource } from "./portable.mjs";
import {
  structural,
  extendedSignalsSource,
  signals,
  classify,
  diverse,
  portfolio,
} from "../../src/selection/priority.mjs";
import {
  boundaryHints,
  withBoundaries,
} from "../../src/selection/boundaries.mjs";
import {
  semanticHints,
  prioritizeSemantic,
} from "../../src/selection/semantic.mjs";
const fresh = process.argv.includes("--validation");
const profile = process.argv.includes("--profile");
const corpus = process.env.HARNESS_CPYTHON_TESTS;
if (fresh && !corpus)
  throw Error("Provide HARNESS_CPYTHON_TESTS for validation");
const verified = process.argv.includes("--verified");
const hypo = process.argv.includes("--hypothesis");
if (hypo && !verified) throw Error("Use --verified with --hypothesis");
const whiteBox = profile || verified || process.argv.includes("--boundaries");
const replication = verified || process.argv.includes("--replication"),
  latest = profile || replication || process.argv.includes("--v4"),
  transfer = replication || process.argv.includes("--transfer"),
  enhanced = latest || transfer || process.argv.includes("--enhanced"),
  holdout = transfer || process.argv.includes("--holdout"),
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
  verified
    ? execFileSync(
        process.env.PYTHON || "python3",
        ["-B", here("build_verified.py")],
        { maxBuffer: 4000000, encoding: "utf8" },
      )
    : readFileSync(
        here(
          replication
            ? "replication.json"
            : transfer
              ? "transfer.json"
              : holdout
                ? "holdout.json"
                : "codex.json",
        ),
        "utf8",
      ),
);
for (const [id, v] of Object.entries(submissions)) {
  if (
    typeof v.fn !== "string" ||
    !Array.isArray(v.smoke) ||
    v.smoke.length !== 2 ||
    new Set(v.smoke).size !== 2 ||
    v.smoke.some((x) => typeof x !== "string")
  )
    throw Error("Invalid submission: " + id);
}
const smoke = Object.fromEntries(
  Object.entries(submissions).map(([id, v]) => [id, v.smoke]),
);
const ref = JSON.parse(
  execFileSync(
    process.env.PYTHON || "python3",
    [
      "-B",
      here("oracle.py"),
      ...(corpus ? ["--corpus", corpus] : []),
      ...(fresh ? ["--validation"] : []),
      ...(replication ? ["--replication"] : []),
      ...(verified ? ["--verified"] : []),
      ...(latest ? ["--v4"] : []),
      ...(transfer ? ["--transfer"] : []),
      ...(holdout ? ["--holdout"] : []),
      ...(process.argv.includes("--initial") ? [] : ["--extended"]),
    ],
    { input: JSON.stringify(smoke), maxBuffer: 64000000 },
  ),
);
if (process.argv.includes("--initial") && enhanced)
  throw Error("Initial corpus does not support runtime profiles");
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
      shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 15000),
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
  if (pool.length <= (profile ? 1 : budget)) return [pool, pool];
  const a = await fc.sample(fc.integer({ min: 0, max: pool.length - 1 }), {
    seed,
    numRuns: profile ? 128 : 64,
  });
  const rand = random(seed);
  jsc.random.setStateString(
    "00" + shuffle([..."0123456789abcdef"], rand).join(""),
  );
  const gen = jsc.integer(0, pool.length - 1).generator;
  const b = Array.from({ length: profile ? 128 : 64 }, () => gen(10));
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
const runtimeDiff = enhanced
  ? classify(
      JSON.parse(
        execFileSync(
          process.env.PYTHON || "python3",
          [
            "-B",
            here("oracle.py"),
            ...(corpus ? ["--corpus", corpus] : []),
            ...(fresh ? ["--validation"] : []),
            "--extended",
            "--features",
            ...(holdout ? ["--holdout"] : []),
            ...(replication ? ["--replication"] : []),
            ...(verified ? ["--verified"] : []),
            ...(latest ? ["--v4"] : []),
            ...(transfer ? ["--transfer"] : []),
          ],
          { maxBuffer: 8000000 },
        ),
      ),
      exercise(
        latest ? extendedSignalsSource() : signals.toString(),
        ref.inputs,
      ),
    )
  : [];
if (enhanced)
  methods.push("shortest", "fastCheckStratified", "jsVerifyStratified");
if (verified) methods.push("blackBox");
if (profile) methods.push("unmodified");
if (hypo) methods.push("hypothesisStratified");
const cache = new Map();
const sensitivity = process.argv
  .find((arg) => arg.startsWith("--exclude="))
  ?.split("=")[1];
if (
  sensitivity &&
  (!replication || !["first", "three", "drift"].includes(sensitivity))
)
  throw Error("Use --replication with --exclude=first, three or drift");
const excluded = new Set();
ref.inputs.forEach((x, i) => {
  if (
    (sensitivity === "first" && x === "\u1C89") ||
    (sensitivity === "three" && ["\u1C89", "\uA7CF", "\uA7F1"].includes(x)) ||
    (sensitivity === "drift" && runtimeDiff[i].includes("1"))
  )
    excluded.add(i);
});
const rows = [];
for (const [id, fn] of Object.entries(submissions)) {
  const drift = [],
    xs = [],
    ys = [];
  ref.inputs.forEach((x, i) => {
    if (!excluded.has(i) && !smoke[id].includes(x)) {
      drift.push(runtimeDiff[i]);
      xs.push(x);
      ys.push(ref.expected[id][i]);
    }
  });
  const probes = profile ? [] : proxies(id);
  if (!original && !transfer && !profile) {
    const values = exercise(portableSource(id), xs);
    if (values.some((v) => v != null)) {
      const cache = new Map(xs.map((x, i) => [x, values[i]]));
      probes.push((x) => cache.get(x));
    }
  }
  const standard = prioritize(xs, ys, probes, budget);
  const ranked = enhanced ? diverse(xs, drift, budget) : [];
  const originalOrder = latest
    ? structural(xs, ys, drift, budget)
    : !enhanced
      ? standard
      : portfolio(xs, ys, ranked, standard, budget);
  if (whiteBox && !profile && !replication)
    throw Error("Use --replication with --boundaries");
  const hints = whiteBox ? boundaryHints(fn.fn, xs, ys) : new Map();
  const baseOrder = whiteBox
    ? withBoundaries(originalOrder, hints, budget)
    : originalOrder;
  const tags = profile ? xs.map((x, i) => semanticHints(x, ys[i], fn.fn)) : [];
  const selected = profile
    ? prioritizeSemantic(xs, baseOrder, tags, budget)
    : baseOrder;
  const pool = xs.map((_, i) => i);
  const diff = pool.filter(
    (i) =>
      (profile && tags[i].length > 0) ||
      hints.has(i) ||
      (enhanced && drift[i].includes("1")) ||
      probes.some((p) => !equal(p(xs[i]), ys[i])),
  );
  const diffSet = new Set(diff);
  const rest = pool.filter((i) => !diffSet.has(i));
  const strata = new Map();
  if (enhanced) {
    for (const i of diff) {
      const key = whiteBox
        ? drift[i] + "|" + [...(hints.get(i) ?? [])].sort().join(",")
        : drift[i];
      const group = profile ? key + "|" + tags[i].join(",") : key;
      if (!strata.has(group)) strata.set(group, []);
      strata.get(group).push(i);
    }
  }
  const sets = {
    lab: [selected],
    fastCheck: [],
    jsVerify: [],
    fastCheckGuided: [],
    jsVerifyGuided: [],
  };
  if (enhanced) {
    sets.shortest = [
      diff
        .slice()
        .sort((a, b) => xs[a].length - xs[b].length || a - b)
        .concat(rest)
        .slice(0, budget),
    ];
    sets.fastCheckStratified = [];
    sets.jsVerifyStratified = [];
  }
  if (verified) sets.blackBox = [originalOrder];
  if (profile) sets.unmodified = [baseOrder];
  if (hypo) {
    const groups = [...strata.values()];
    const cfg = JSON.stringify([groups.map((g) => g.length), repeats, budget]);
    if (!cache.has(cfg)) {
      cache.set(
        cfg,
        JSON.parse(
          execFileSync(
            process.env.PYTHON || "python3",
            ["-B", here("hypothesis_draws.py")],
            { input: cfg, maxBuffer: 4000000 },
          ),
        ),
      );
    }
    sets.hypothesisStratified = cache
      .get(cfg)
      .map((draw) => draw.map(([id, k]) => groups[id][k]));
  }
  for (let seed = 1; seed <= repeats; seed++) {
    const raw = await samples(pool, seed);
    const guided =
      diff.length >= budget
        ? await samples(diff, seed)
        : (await samples(rest, seed)).map((s) =>
            diff.concat(s).slice(0, budget),
          );
    if (enhanced) {
      const groups = shuffle([...strata.values()], random(seed + 901));
      // Randomly draw within each distinct signal pattern before reusing one.
      const stacks = await Promise.all(
        groups.slice(0, budget).map((g, i) => samples(g, seed + 7919 * i)),
      );
      for (let k = 0; k < 2; k++) {
        const picks = [];
        for (let r = 0; r < budget && picks.length < budget; r++)
          for (const stack of stacks)
            if (stack[k][r] !== undefined && picks.length < budget)
              picks.push(stack[k][r]);
        sets[methods[6 + k]].push(
          [...new Set(picks.concat(guided[k]))].slice(0, budget),
        );
      }
    }
    for (let k = 0; k < 2; k++) {
      sets[methods[k + 1]].push(raw[k]);
      sets[methods[k + 3]].push(guided[k]);
    }
  }
  const outputs = exercise(fn.fn, smoke[id].concat(xs));
  if (!Array.isArray(outputs) || outputs.length !== xs.length + 2)
    throw Error("Invalid candidate output: " + id);
  // Re-run selected inputs without the corpus in a fresh VM. A stateful answer
  // must not benefit from running after the labels were generated.
  if (
    !equal(
      exercise(
        fn.fn,
        selected.map((i) => xs[i]),
      ),
      selected.map((i) => outputs[i + 2]),
    )
  )
    throw Error("Order-dependent answer: " + id);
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
  const curve = latest
    ? Object.fromEntries(
        methods.map((m) => [
          m,
          Array.from({ length: budget }, (_, k) =>
            mean(
              sets[m].map((indices) =>
                Number(indices.slice(0, k + 1).some((i) => wrong[i])),
              ),
            ),
          ),
        ]),
      )
    : null;
  const i = selected.find((j) => wrong[j]) ?? wrong.indexOf(true);
  rows.push({
    id,
    ...(latest ? { curve } : {}),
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
  function interval(deltas) {
    const rng = random(37);
    const boot = Array.from({ length: 10000 }, () =>
      mean(deltas.map(() => deltas[Math.floor(rng() * deltas.length)])),
    ).sort((a, b) => a - b);
    return [boot[249], boot[9749]];
  }
  const curve = latest
    ? Array.from({ length: budget }, (_, i) =>
        mean(missed.map((r) => r.curve[method][i])),
      )
    : null;
  const area = latest
    ? missed.map((r) => mean(r.curve.lab) - mean(r.curve[method]))
    : null;
  const fp = clean.filter((r) => r.hit[method] > 0).length;
  return {
    recall: mean(rates),
    accuracy:
      (mean(rates) * missed.length + clean.length - fp) /
      (missed.length + clean.length),
    fp,
    delta: mean(deltas),
    interval: interval(deltas),
    ...(latest
      ? {
          curve,
          meanRecall: mean(curve),
          meanDelta: mean(area),
          meanInterval: interval(area),
        }
      : {}),
  };
}
console.log(
  JSON.stringify(
    {
      ...(latest ? { replication, latest } : {}),
      ...(enhanced ? { enhanced, transfer } : {}),
      holdout,
      original,
      inputs: ref.inputs.length - excluded.size,
      ...(fresh ? { fresh } : {}),
      ...(profile ? { profile } : {}),
      ...(corpus ? { corpus: "cpython-3.13.13" } : {}),
      ...(verified ? { verified } : {}),
      ...(whiteBox ? { whiteBox } : {}),
      ...(sensitivity ? { sensitivity } : {}),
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
