import type { Pair, Report, Run } from "./model";
type Attempt = {
  ms: number;
  tokens: number | null;
  error: string | null;
  checks: ("PASS" | "FAIL" | "ERROR")[];
};
type Trial = {
  task: string;
  repeat: number;
  names: string[];
  a: Attempt;
  b: Attempt;
};
type Experiment = {
  schema: "harness-lab/1";
  labels: [string, string];
  fingerprint: string;
  repeats: number;
  taskCount: number;
  trials: Trial[];
};
const arms = ["a", "b"] as const;
const ok = (r: Attempt) => !r.error && r.checks.every((v) => v === "PASS");
function valid(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}
function requireValid(condition: unknown) {
  if (!condition) throw Error("실험 파일 형식이 올바르지 않습니다.");
}
// The sign test uses tasks as units. Repeated attempts on one task are correlated.
export function signTest(wins: number, losses: number) {
  const n = wins + losses;
  let term = 2 ** -n,
    sum = term;
  for (let i = 1; i <= Math.min(wins, losses); i++) {
    term *= (n - i + 1) / i;
    sum += term;
  }
  return Math.min(1, 2 * sum);
}
export function summarize(x: Experiment) {
  requireValid(
    x.schema === "harness-lab/1" &&
      Array.isArray(x.labels) &&
      x.labels.length === 2 &&
      x.labels.every((l) => typeof l === "string" && l.trim()) &&
      x.labels[0] !== x.labels[1] &&
      /^[a-f0-9]{64}$/.test(x.fingerprint) &&
      Array.isArray(x.trials) &&
      x.trials.length,
  );
  const tasks = new Map<
    string,
    { delta: number; names: string; rounds: Set<number> }
  >();
  let count = 0;
  for (const t of x.trials) {
    requireValid(
      typeof t.task === "string" &&
        t.task.trim() &&
        valid(t.repeat) &&
        t.repeat > 0 &&
        Array.isArray(t.names) &&
        t.names.length &&
        t.names.every((n) => typeof n === "string" && n.trim()) &&
        new Set(t.names).size === t.names.length,
    );
    const names = JSON.stringify(t.names);
    const task = tasks.get(t.task) ?? {
      delta: 0,
      names,
      rounds: new Set<number>(),
    };
    requireValid(task.names === names && !task.rounds.has(t.repeat));
    task.rounds.add(t.repeat);
    count = Math.max(count, t.repeat);
    for (const k of arms) {
      const r = t[k];
      requireValid(
        valid(r.ms) &&
          (r.tokens === null || valid(r.tokens)) &&
          (r.error === null ||
            (typeof r.error === "string" && r.error.length)) &&
          Array.isArray(r.checks) &&
          r.checks.length === t.names.length &&
          r.checks.every((v) =>
            r.error ? v === "ERROR" : ["PASS", "FAIL", "ERROR"].includes(v),
          ),
      );
    }
    task.delta += Number(ok(t.b)) - Number(ok(t.a));
    tasks.set(t.task, task);
  }
  requireValid(
    tasks.size === x.taskCount &&
      count === x.repeats &&
      tasks.size <= 1000 &&
      tasks.size * count === x.trials.length,
  );
  const [a, b] = arms.map((k) => {
    const runs = x.trials.map((t) => t[k]);
    return {
      solved: runs.filter(ok).length,
      errors: runs.filter((r) => r.error).length,
      passed: runs.flatMap((r) => r.checks).filter((v) => v === "PASS").length,
      ms: runs.reduce((s, r) => s + r.ms, 0),
      tokens: runs.some((r) => r.tokens === null)
        ? null
        : runs.reduce((s, r) => s + r.tokens!, 0),
    };
  });
  const deltas = Array.from(tasks.values(), (v) => v.delta);
  const wins = deltas.filter((d) => d > 0).length,
    losses = deltas.filter((d) => d < 0).length;
  const p = a.errors + b.errors ? null : signTest(wins, losses);
  const deltaPP = (100 * (b.solved - a.solved)) / x.trials.length;
  const verdict =
    p === null
      ? "실행 오류로 판정 보류"
      : p >= 0.05 || (wins - losses) * deltaPP <= 0
        ? "우위 판단 근거 부족"
        : deltaPP > 0
          ? "B 해결률 우세"
          : "A 해결률 우세";
  return {
    a,
    b,
    total: x.trials.length,
    checks: x.trials.reduce((s, t) => s + t.names.length, 0),
    deltaPP,
    verdict,
    wins,
    losses,
    ties: tasks.size - wins - losses,
    p,
  };
}
export function experimentPair(x: Experiment): Pair {
  const s = summarize(x);
  const run = (k: "a" | "b", i: number): Run => ({
    agent: "하네스",
    name: x.labels[i],
    format: "experiment",
    tokens: s[k].tokens,
    turns: 0,
    warnings: 0,
    failed: !!s[k].errors,
    events: x.trials.map((t) => ({
      kind: "trial",
      label: t.task + " #" + t.repeat,
      line: t.repeat,
      exit: null,
      success: ok(t[k]),
      details: [
        t[k].error ?? (ok(t[k]) ? "해결" : "미해결"),
        t[k].ms + " ms",
        (t[k].tokens ?? "미측정") + " 토큰",
      ].join(" · "),
    })),
  });
  const report = (k: "a" | "b", i: number): Report => ({
    name: x.labels[i],
    cases: x.trials.flatMap((t) =>
      t.names.map((name, j) => ({
        suite: t.task,
        class: "#" + t.repeat,
        name,
        status: t[k].error ? ("SKIP" as const) : t[k].checks[j],
      })),
    ),
  });
  return {
    title: x.labels.join(" → "),
    a: run("a", 0),
    b: run("b", 1),
    reports: [report("a", 0), report("b", 1)],
    experiment: `${s.verdict} · 해결 A ${s.a.solved}/${s.total} · B ${s.b.solved}/${s.total}　검사 통과 A ${s.a.passed}/${s.checks} · B ${s.b.passed}/${s.checks}　B 기준 ${s.wins}승 ${s.losses}패 ${s.ties}무 · ${s.p === null ? "p 미산출" : "p=" + s.p.toPrecision(3)} · ${x.fingerprint.slice(0, 8)}`,
  };
}
