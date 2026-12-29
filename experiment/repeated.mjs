// Exact two-sided randomization test for two equal-sized sets of complete
// benchmark runs. Use integer solved counts, never rounded leaderboard scores.
export function exactRuns(a, b) {
  const k = a?.length;
  if (
    !Array.isArray(a) ||
    !Array.isArray(b) ||
    k !== b.length ||
    k < 2 ||
    k > 25
  )
    throw Error("Each arm needs 2–25 equally numerous runs");
  const all = [...a, ...b];
  if (!all.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1000000))
    throw Error("Expected integer solved counts");
  const min = Math.min(...all);
  const delta = Math.abs(a.reduce((s, x, i) => s + x - b[i], 0));
  const weights = all.map((x) => x - min);
  const total = weights.reduce((s, x) => s + x, 0);
  const width = k * Math.max(...weights) + 1;
  if (width * (k + 1) > 2000000)
    throw Error("Exact count distribution exceeds memory budget");
  // dp[j][s] counts ways of assigning j runs to A with sum s. Each run
  // appears once, even if its score is tied. C(50,25) fits in 53 bits.
  const dp = Array.from({ length: k + 1 }, () => new Float64Array(width));
  const high = new Int32Array(k + 1);
  dp[0][0] = 1;
  for (let i = 0; i < weights.length; i++) {
    const v = weights[i];
    for (let j = Math.min(i + 1, k); j > 0; j--) {
      const from = dp[j - 1],
        to = dp[j];
      for (let s = 0; s <= high[j - 1]; s++) to[s + v] += from[s];
      high[j] = Math.max(high[j], high[j - 1] + v);
    }
  }
  let ways = 0,
    tail = 0;
  for (let s = 0; s <= high[k]; s++) {
    ways += dp[k][s];
    if (Math.abs(2 * s - total) >= delta) tail += dp[k][s];
  }
  return { p: tail / ways, ways, tail };
}
export function holm(rows) {
  let bound = 0;
  const ordered = rows.slice().sort((x, y) => x.p - y.p);
  ordered.forEach((r, i) => {
    bound = Math.min(1, Math.max(bound, (rows.length - i) * r.p));
    r.adjusted = bound;
  });
  return rows;
}
export function compareRuns(panel) {
  const pairs = [];
  for (let i = 0; i < panel.agents.length; i++) {
    const a = panel.agents[i];
    for (const b of panel.agents.slice(i + 1)) {
      const x = panel.counts[a],
        y = panel.counts[b];
      const delta = y.reduce((s, v, j) => s + v - x[j], 0);
      pairs.push({
        a,
        b,
        deltaPP: (100 * delta) / (x.length * panel.tasks),
        ...exactRuns(x, y),
      });
    }
  }
  return holm(pairs);
}

function fromReport(report) {
  if (report?.summary?.contract?.reference || report?.summary?.contract?.b)
    throw Error("Resolve independent contract discrepancies first");
  if (
    report?.schema !== "harness-lab/1" ||
    !Array.isArray(report.trials) ||
    report.trials.length !== report.repeats * report.taskCount ||
    !Array.isArray(report.labels) ||
    report.labels.length !== 2 ||
    report.labels[0] === report.labels[1]
  )
    throw Error("Incomplete Harness Lab report");
  if (report.mode === "fixture")
    throw Error("Demo fixtures are not independent runs");
  if (report.mode === "recorded")
    throw Error("Recorded patches are not independent runs");
  if (
    !Number.isInteger(report.repeats) ||
    report.repeats < 2 ||
    report.repeats > 25
  )
    throw Error("Expected 2–25 independent runs");
  const tasks = new Map();
  const rows = [];
  for (const t of report.trials) {
    const contract = report.projects?.[t.task]?.contract;
    if (
      contract &&
      (!Array.isArray(contract.referenceFailures) ||
        contract.referenceFailures.length ||
        [t.a, t.b].some(
          (a) =>
            !Array.isArray(a.contractFailures) || a.contractFailures.length,
        ))
    )
      throw Error("Resolve independent contract discrepancies first");
    if (
      !Number.isInteger(t.repeat) ||
      t.repeat < 1 ||
      t.repeat > report.repeats ||
      typeof t.task !== "string" ||
      !Array.isArray(t.names) ||
      !t.names.length ||
      !t.names.every((n) => typeof n === "string" && n.trim()) ||
      new Set(t.names).size !== t.names.length
    )
      throw Error("Invalid trial");
    const names = JSON.stringify(t.names);
    if (tasks.has(t.task) && tasks.get(t.task) !== names)
      throw Error("Changed checks between repeats");
    tasks.set(t.task, names);
    for (const [i, arm] of [t.a, t.b].entries()) {
      if (
        arm.error !== null ||
        !Array.isArray(arm.checks) ||
        arm.checks.length !== t.names.length ||
        arm.checks.some((x) => !["PASS", "FAIL"].includes(x))
      )
        throw Error(
          "Incomplete trial, resolve execution errors before analysis",
        );
      rows.push([
        report.labels[i],
        t.task,
        String(t.repeat),
        arm.checks.every((x) => x === "PASS") ? "1" : "0",
      ]);
    }
  }
  if (tasks.size !== report.taskCount) throw Error("Task count mismatch");
  return rows;
}

export function readPanel(text, { allowMissing = false } = {}) {
  const data = text.replace(/^\uFEFF/, "").trimEnd();
  let rows;
  const isReport = data.trimStart().startsWith("{");
  if (isReport) rows = fromReport(JSON.parse(data));
  else {
    const [header, ...lines] = data.split(/\r?\n/);
    if (header !== "agent,task,run,success" || data.includes('"'))
      throw Error(
        "Expected unquoted agent,task,run,success CSV or Harness Lab JSON",
      );
    rows = lines.map((line) => line.split(","));
  }
  if (rows.length > 1000000) throw Error("Maximum one million observations");
  const groups = new Map(),
    tasks = new Set();
  for (const row of rows) {
    const [agent, task, run, success] = row;
    if (
      row.length !== 4 ||
      ![agent, task, run].every(
        (x) =>
          typeof x === "string" &&
          x.trim() === x &&
          x.length > 0 &&
          !/[\p{Cc}\p{Cf}]/u.test(x),
      ) ||
      !["0", "1"].includes(success)
    )
      throw Error("Invalid result row");
    if (!groups.has(agent)) groups.set(agent, new Map());
    const runs = groups.get(agent);
    if (!runs.has(run)) runs.set(run, new Map());
    const scores = runs.get(run);
    if (scores.has(task)) throw Error("Duplicate agent/task/run");
    scores.set(task, Number(success));
    tasks.add(task);
  }
  const agents = [...groups.keys()];
  if (!isReport) agents.sort();
  if (agents.length < 2 || agents.length > 32)
    throw Error("Expected 2–32 agents");
  const runs = [...groups.get(agents[0]).keys()].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
  if (
    runs.length < 2 ||
    runs.length > 25 ||
    agents.some(
      (a) =>
        groups.get(a).size !== runs.length ||
        runs.some((r) => !groups.get(a).has(r)),
    )
  )
    throw Error("Unbalanced run identifiers or unsupported run count");
  if (agents.length * runs.length * tasks.size > 2000000)
    throw Error("Panel too sparse");
  const blocks = agents.flatMap((a) => runs.map((r) => groups.get(a).get(r)));
  const missing = blocks.reduce((s, b) => s + tasks.size - b.size, 0);
  const removed = [...tasks]
    .filter((t) => blocks.some((b) => !b.has(t)))
    .sort();
  if (removed.length && !allowMissing)
    throw Error(
      "Missing observations. Inspect source or explicitly use --complete-cases",
    );
  if (removed.length === tasks.size) throw Error("No complete tasks");
  const counts = Object.create(null),
    bounds = Object.create(null);
  for (const agent of agents) {
    const byRun = runs.map((r) => groups.get(agent).get(r));
    const sums = byRun.map((b) => {
      let n = 0;
      for (const v of b.values()) n += v;
      return n;
    });
    counts[agent] = byRun.map(
      (b, i) => sums[i] - removed.reduce((s, t) => s + (b.get(t) ?? 0), 0),
    );
    bounds[agent] = {
      low: sums,
      high: sums.map((n, i) => n + tasks.size - byRun[i].size),
    };
  }
  return {
    agents,
    runs,
    counts,
    bounds,
    missing,
    removed,
    rows: rows.length,
    tasks: tasks.size - removed.length,
  };
}
export function analyze(panel) {
  const pairs = compareRuns(panel);
  const warnings = [];
  const minimumAdjusted = Math.min(1, (2 * pairs.length) / pairs[0].ways);
  if (minimumAdjusted >= 0.05) {
    let k = panel.runs.length,
      ways = pairs[0].ways;
    while ((2 * pairs.length) / ways >= 0.05) {
      k++;
      ways = (ways * (2 * k) * (2 * k - 1)) / (k * k);
    }
    warnings.push(
      `현재 반복 수로는 Holm 보정 후 우위를 판정할 수 없습니다. ${pairs.length}쌍의 검정에는 구성별 최소 ${k}회가 필요합니다. 이는 검정력을 보장하지 않습니다.`,
    );
  }
  if (panel.removed.length)
    warnings.push("불완전한 과제를 모든 구성에서 제외했습니다.");
  if (panel.runs.length < 5)
    warnings.push("반복 수가 적어 작은 차이를 구분하기 어렵습니다.");
  for (const row of pairs) {
    const { a, b } = row;
    row.verdict = row.adjusted < 0.05 ? (row.deltaPP > 0 ? b : a) : null;
    if (panel.missing) {
      const gap = (x, y) =>
        (100 *
          panel.bounds[b][x].reduce(
            (sum, v, i) => sum + v - panel.bounds[a][y][i],
            0,
          )) /
        panel.runs.length /
        (panel.tasks + panel.removed.length);
      row.allTaskDeltaRangePP = [gap("low", "high"), gap("high", "low")];
      if (
        row.verdict &&
        row.allTaskDeltaRangePP.some(
          (v) => Math.sign(v) !== Math.sign(row.deltaPP),
        )
      ) {
        row.verdict = null;
        row.reason = "missing-direction";
        warnings.push(
          `${a} / ${b} 전체 과제에서 같은 방향을 보장할 수 없어 판정을 보류합니다.`,
        );
      }
    }
  }
  return {
    schema: "harness-lab/repeated-1",
    ...panel,
    minimumAdjusted,
    warnings,
    pairs,
  };
}
