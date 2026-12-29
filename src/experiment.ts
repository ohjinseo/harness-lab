import type { Pair, Report, Run } from "./model";
type Attempt = {
  ms: number | null;
  tokens: number | null;
  error: string | null;
  contractFailures?: string[];
  official?: {
    total: number;
    passed: number;
    skipped: number;
    xfail: number;
    failed: string[];
  };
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
  projects?: Record<
    string,
    {
      contract?: {
        count: number;
        referenceFailures: string[];
        baseFailures: string[];
      };
      repo: string;
      base: string;
      kinds: ("fix" | "regression")[];
    }
  >;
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
      if (r.official) {
        const o = r.official;
        requireValid(
          [o.passed, o.total, o.skipped, o.xfail].every(valid) &&
            o.total > 0 &&
            Array.isArray(o.failed) &&
            o.failed.every((name) => typeof name === "string") &&
            o.total === o.passed + o.skipped + o.xfail + o.failed.length,
        );
      }
      requireValid(
        (r.ms === null || valid(r.ms)) &&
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
      ms: runs.some((r) => r.ms === null)
        ? null
        : runs.reduce((s, r) => s + r.ms!, 0),
      tokens: runs.some((r) => r.tokens === null)
        ? null
        : runs.reduce((s, r) => s + r.tokens!, 0),
    };
  });
  const deltas = Array.from(tasks.values(), (v) => v.delta);
  const wins = deltas.filter((d) => d > 0).length,
    losses = deltas.filter((d) => d < 0).length;
  // A repository can contribute many related fixes. Treat its net direction
  // as one vote when there is more than one task from that repository.
  const clusters = new Map<string, number>();
  for (const [id, { delta }] of tasks) {
    const key =
      x.projects && Object.hasOwn(x.projects, id)
        ? "repo:" + x.projects[id].repo
        : "task:" + id;
    clusters.set(key, (clusters.get(key) ?? 0) + delta);
  }
  const directions = Array.from(clusters.values());
  const positive = directions.filter((d) => d > 0).length;
  const negative = directions.filter((d) => d < 0).length;
  const p = a.errors + b.errors ? null : signTest(positive, negative);
  const deltaPP = (100 * (b.solved - a.solved)) / x.trials.length;
  const verdict =
    p === null
      ? "실행 오류로 판정 보류"
      : p >= 0.05 ||
          (positive - negative) * deltaPP <= 0 ||
          (wins - losses) * deltaPP <= 0
        ? "우위 판단 근거 부족"
        : deltaPP > 0
          ? "B 해결률 우세"
          : "A 해결률 우세";
  const gained: { task: string; repeat: number }[] = [];
  const lost: typeof gained = [];
  const regressions: { task: string; repeat: number; check: string }[] = [];
  const brokenBaseline: typeof regressions = [];
  const contract = { checks: 0, a: 0, b: 0, reference: 0, base: 0 };

  for (const t of x.trials) {
    const id = { task: t.task, repeat: t.repeat };
    const project =
      x.projects && Object.hasOwn(x.projects, t.task)
        ? x.projects[t.task]
        : null;
    if (project)
      requireValid(
        typeof project.repo === "string" &&
          typeof project.base === "string" &&
          Array.isArray(project.kinds) &&
          project.kinds.length === t.names.length &&
          project.kinds.every((v) => v === "fix" || v === "regression"),
      );
    if (t.a.error || t.b.error) continue;
    if (project?.contract) {
      const c = project.contract;
      requireValid(valid(c.count) && c.count > 0 && c.count <= t.names.length);
      for (const list of [
        c.referenceFailures,
        c.baseFailures,
        t.a.contractFailures,
        t.b.contractFailures,
      ]) {
        requireValid(
          Array.isArray(list) &&
            list.length <= c.count &&
            new Set(list).size === list.length &&
            list.every((v) => t.names.includes(v)),
        );
      }
      contract.checks += c.count;
      contract.reference += c.referenceFailures.length;
      contract.base += c.baseFailures.length;
      contract.a += t.a.contractFailures!.length;
      contract.b += t.b.contractFailures!.length;
    }
    if (ok(t.b) && !ok(t.a)) gained.push(id);
    if (ok(t.a) && !ok(t.b)) lost.push(id);
    t.names.forEach((check, i) => {
      if (t.b.checks[i] === "PASS") return;
      if (t.a.checks[i] === "PASS") regressions.push({ ...id, check });
      if (project?.kinds[i] === "regression")
        brokenBaseline.push({ ...id, check });
    });
  }
  const decision =
    p === null
      ? "실행 오류로 교체 보류"
      : contract.reference || contract.b
        ? "독립 검사 불일치 검토"
        : brokenBaseline.length
          ? "기존 동작 실패로 교체 보류"
          : regressions.length
            ? "신규 불일치 검토"
            : verdict === "B 해결률 우세"
              ? "B 교체 검토"
              : "교체 근거 부족";
  const extra = b.solved - a.solved;
  const tokensPerExtraSolve =
    extra > 0 && p !== null && a.tokens !== null && b.tokens !== null
      ? (b.tokens - a.tokens) / extra
      : null;
  return {
    a,
    b,
    total: x.trials.length,
    checks: x.trials.reduce((s, t) => s + t.names.length, 0),
    gained,
    lost,
    regressions,
    ...(clusters.size < tasks.size
      ? { groups: { count: clusters.size, positive, negative } }
      : {}),
    ...(contract.checks ? { contract } : {}),
    brokenBaseline,
    decision,
    tokensPerExtraSolve,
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
      label:
        (x.projects && Object.hasOwn(x.projects, t.task)
          ? x.projects[t.task].repo + " · "
          : "") +
        t.task +
        " #" +
        t.repeat,
      line: t.repeat,
      exit: null,
      success: ok(t[k]),
      details: [
        t[k].error ?? (ok(t[k]) ? "해결" : "미해결"),
        ...(t[k].official
          ? [
              `공식 테스트 ${t[k].official.passed}/${t[k].official.total} 통과 · 건너뜀 ${t[k].official.skipped} · 예상된 실패 ${t[k].official.xfail}`,
            ]
          : []),
        t[k].ms === null ? "시간 미측정" : t[k].ms + " ms",
        (t[k].tokens ?? "미측정") + " 토큰",
      ].join(" · "),
    })),
  });
  const report = (k: "a" | "b", i: number): Report => ({
    name: x.labels[i],
    cases: x.trials.flatMap((t) =>
      t.names.map((name, j) => ({
        suite:
          x.projects && Object.hasOwn(x.projects, t.task)
            ? x.projects[t.task].repo + " · " + t.task
            : t.task,
        class: "#" + t.repeat,
        name:
          x.projects && Object.hasOwn(x.projects, t.task)
            ? (x.projects[t.task].contract?.referenceFailures.includes(name)
                ? "[기준과 독립 검사 불일치] "
                : "") +
              (x.projects[t.task].kinds[j] === "fix"
                ? "[수정 전후 차이] "
                : "[기존 동작] ") +
              name
            : name,
        status: t[k].error ? ("SKIP" as const) : t[k].checks[j],
      })),
    ),
  });
  return {
    title: x.labels.join(" → "),
    a: run("a", 0),
    b: run("b", 1),
    reports: [report("a", 0), report("b", 1)],
    experiment: `${s.decision} · ${s.contract ? `독립 검사 실패 A ${s.contract.a} · B ${s.contract.b} · 기준 ${s.contract.reference} / ${s.contract.checks} · ` : ""}신규 해결 ${s.gained.length} · 해결 상실 ${s.lost.length} · 원본 동작 실패 ${s.brokenBaseline.length} · ${s.contract ? "평가 통과" : "해결"} A ${s.a.solved}/${s.total} · B ${s.b.solved}/${s.total}　검사 통과 A ${s.a.passed}/${s.checks} · B ${s.b.passed}/${s.checks}　B 기준 ${s.wins}승 ${s.losses}패 ${s.ties}무 · ${s.groups ? `그룹 ${s.groups.count}개 · ` : ""}${s.p === null ? "p 미산출" : "p=" + s.p.toPrecision(3)} · ${x.fingerprint.slice(0, 8)}`,
  };
}
