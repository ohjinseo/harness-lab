import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { copyFile } from "node:fs/promises";
const exec = promisify(execFile);
const assets = fileURLToPath(new URL("../benchmark/native/", import.meta.url));
export const suites = {
  django: {
    repo: "django/django",
    source: "django/db/models/expressions.py",
    files: [
      "tests/aggregation/test_filter_argument.py",
      "tests/expressions/tests.py",
    ],
    names: [
      "empty_q",
      "none",
      "nonempty_q",
      "lazy_child",
      "falsey_replacement",
      "lazy_replacement",
      "normal_replacement",
      "nested",
    ],
  },
  clap: {
    repo: "clap-rs/clap",
    source: "clap_builder/src/parser/parser.rs",
    files: ["tests/builder/ignore_errors.rs"],
    names: [
      "long_help",
      "short_help",
      "deep_help",
      "long_version",
      "short_version",
      "tolerant",
      "strict",
      "valid",
    ],
  },
};
export function nativeTask(t) {
  const suite = suites[t.runner];
  return (
    Object.hasOwn(suites, t.runner) &&
    t.repo === suite.repo &&
    t.files.length === 1 &&
    t.files[0] === suite.source &&
    !t.setup &&
    t.tests.length === suite.names.length + 1 &&
    t.tests.every((v, i) =>
      i === 0
        ? v.name === "upstream" && !Object.hasOwn(v, "contract")
        : v.name === suite.names[i - 1] && v.contract === true,
    )
  );
}
async function run(cwd, program, args, extra = {}, allowed = [0]) {
  const env = {
    PATH: process.env.PATH,
    HOME: cwd,
    LANG: "en_US.UTF-8",
    TZ: "UTC",
    ...extra,
  };
  try {
    const r = await exec(program, args, {
      cwd,
      env,
      timeout: 300000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { code: 0, text: r.stdout + "\n" + r.stderr };
  } catch (e) {
    if (!e.killed && allowed.includes(e.code))
      return { code: e.code, text: e.stdout + "\n" + e.stderr };
    throw Error(
      program +
        " execution failed: " +
        String(e.stderr || e.message).slice(-800),
    );
  }
}
export function djangoReport({ code, text }) {
  const runs = [...text.matchAll(/^Ran (\d+) tests? in /gm)];
  const summary = text.match(/^(OK|FAILED)(?: \(([^)]*)\))?$/m);
  if (runs.length !== 1 || Number(runs[0][1]) !== 1306 || !summary)
    throw Error("Incomplete Django test run: " + text.slice(-500));
  const stats = Object.fromEntries(
    (summary[2] ?? "")
      .split(", ")
      .filter(Boolean)
      .map((x) => x.split("=")),
  );
  const failed = [...text.matchAll(/^(?:ERROR|FAIL): (.+)$/gm)]
    .map((m) => m[1])
    .sort();
  const skipped = Number(stats.skipped ?? 0),
    xfail = Number(stats["expected failures"] ?? 0);
  if (
    code !== Number(summary[1] === "FAILED") ||
    code !== Number(failed.length > 0) ||
    failed.length !== Number(stats.failures ?? 0) + Number(stats.errors ?? 0) ||
    !Number.isSafeInteger(skipped) ||
    !Number.isSafeInteger(xfail) ||
    skipped < 0 ||
    xfail < 0 ||
    skipped + xfail + failed.length > 1306 ||
    stats["unexpected successes"]
  )
    throw Error("Inconsistent Django report");
  return {
    total: 1306,
    passed: 1306 - skipped - xfail - failed.length,
    skipped,
    xfail,
    failed,
  };
}
export function rustReport({ code, text }, total) {
  const all = [
    ...text.matchAll(/^test (\S+)(?: - should panic)? \.\.\. (ok|FAILED)$/gm),
  ];
  const plans = [
    ...text.matchAll(
      /^test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; 0 ignored; 0 measured; 0 filtered out;/gm,
    ),
  ];
  const failed = all
    .filter((m) => m[2] === "FAILED")
    .map((m) => m[1])
    .sort();
  if (
    plans.length !== 1 ||
    plans[0][1] !== (failed.length ? "FAILED" : "ok") ||
    all.length !== total ||
    new Set(all.map((m) => m[1])).size !== total ||
    Number(plans[0][2]) !== total - failed.length ||
    Number(plans[0][3]) !== failed.length ||
    code !== (failed.length ? 101 : 0)
  )
    throw Error("Incomplete Cargo test run: " + text.slice(-550));
  return { total, passed: total - failed.length, skipped: 0, xfail: 0, failed };
}
export async function runNative(dir, t, root) {
  const suite = suites[t.runner];
  let official, answers;
  if (t.runner === "django") {
    const py = [
      "run",
      "--no-project",
      "--python",
      "3.13.13",
      "--with-requirements",
      join(assets, "django/requirements.txt"),
      "python",
      "-B",
    ];
    const env = {
      HOME: process.env.HOME,
      PYTHONPATH: dir,
      PYTHONNOUSERSITE: "1",
    };
    const labels =
      "aggregation aggregation_regress expressions expressions_case expressions_window queries annotations queryset_pickle lookup".split(
        " ",
      );
    official = djangoReport(
      await run(
        dir,
        "uv",
        [
          ...py,
          "tests/runtests.py",
          ...labels,
          "--parallel",
          "1",
          "--verbosity",
          "0",
        ],
        env,
        [1],
      ),
    );
    const result = await run(
      dir,
      "uv",
      [...py, join(assets, "django/check.py")],
      env,
    );
    answers = JSON.parse(result.text.trim().split("\n")[0]);
  } else {
    const env = {
      HOME: process.env.HOME,
      CARGO_TARGET_DIR: join(root, "target"),
      CARGO_INCREMENTAL: "0",
      CARGO_TERM_COLOR: "never",
    };
    const test = (name) =>
      run(
        dir,
        "cargo",
        [
          "test",
          "--locked",
          "-p",
          "clap",
          "--test",
          name,
          "--",
          "--format=pretty",
        ],
        env,
        [101],
      );
    official = rustReport(await test("builder"), 910);
    await copyFile(
      join(assets, "clap/check.rs"),
      join(dir, "tests/hlab_contract.rs"),
      1,
    );
    const result = await test("hlab_contract");
    const extra = rustReport(result, suite.names.length);
    if (
      !suite.names.every((name) =>
        result.text.includes("test " + name + " ... "),
      )
    )
      throw Error("Missing Rust check");
    answers = Object.fromEntries(
      suite.names.map((name) => [name, !extra.failed.includes(name)]),
    );
  }
  if (suite.names.some((name) => typeof answers[name] !== "boolean"))
    throw Error("Missing independent checks");
  return [official, ...suite.names.map((name) => answers[name])].map(
    (value) => ({ status: "value", value }),
  );
}
