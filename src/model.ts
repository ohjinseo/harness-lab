export type Call = {
  kind: string;
  label: string;
  exit: number | null;
  success?: boolean | null;
  line: number;
  details?: string;
};
export type Run = {
  agent: string;
  format: "codex" | "claude" | "generic" | "demo" | "experiment";
  name: string;
  events: Call[];
  tokens: number | null;
  turns: number;
  warnings: number;
  failed: boolean;
};
type Verdict = "PASS" | "FAIL" | "ERROR" | "SKIP" | "—";
type TestCase = {
  suite: string;
  class: string;
  name: string;
  status: Exclude<Verdict, "—">;
};
export type Report = { name: string; cases: TestCase[] };
export type Pair = {
  title: string;
  a: Run;
  b: Run;
  sample?: boolean;
  experiment?: string;
  reports?: [Report, Report];
};
export type Row = {
  name: string;
  a?: Call;
  b?: Call;
  check?: [Verdict, Verdict];
};
function example(name: string, commands: string[], tokens: number): Run {
  return {
    name,
    agent: "예제",
    format: "demo",
    tokens,
    turns: 1,
    warnings: 0,
    failed: false,
    events: commands.map((label, i) => ({
      label,
      kind: "command_execution",
      line: i + 2,
      exit: 0,
    })),
  };
}
const common = ["cat Settings.ts", "npm run test:unit"];
export const sample: Pair = {
  title: "검증 지침 간소화",
  sample: true,
  a: example("default.md", [...common, "npm run regression"], 10000),
  b: example("compact.md", common, 7500),
};
export const demoChecks: Row[] = [
  "값 저장",
  "편집 취소",
  "기본값 표시",
  "저장 후 재실행",
  "취소 후 재실행",
].map((name, i) => ({ name, check: ["PASS", i === 4 ? "FAIL" : "PASS"] }));

// Pair by occurrence, keeping both original line numbers. Reordered calls remain visible.
export function align(a: Call[], b: Call[]): Row[] {
  const key = (x: Call) => JSON.stringify([x.kind, x.label]);
  const byKey = new Map<string, number[]>();
  for (let i = b.length - 1; i >= 0; i--) {
    const k = key(b[i]);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k)!.push(i);
  }
  const seen = new Set<number>();
  const rows: Row[] = a.map((x) => {
    const i = byKey.get(key(x))?.pop();
    if (i !== undefined) seen.add(i);
    return { name: x.label, a: x, b: i === undefined ? undefined : b[i] };
  });
  b.forEach((x, i) => {
    if (!seen.has(i)) rows.push({ name: x.label, b: x });
  });
  return rows;
}
export function differs(row: Row) {
  if (!row.a || !row.b) return true;
  if (row.a.exit != null && row.b.exit != null)
    return row.a.exit !== row.b.exit;
  return outcome(row.a) !== outcome(row.b);
}

export function compareTests(a: Report, b: Report): Row[] {
  const rows = new Map<string, Row>();
  [a, b].forEach((report, i) => {
    for (const test of report.cases) {
      const parts = [test.suite, test.class, test.name];
      const key = JSON.stringify(parts);
      const row: Row = rows.get(key) ?? {
        name: parts.filter(Boolean).join(" › "),
        check: ["—", "—"],
      };
      row.check![i] = test.status;
      rows.set(key, row);
    }
  });
  return [...rows.values()];
}

export function failed(status: string) {
  return status === "FAIL" || status === "ERROR";
}
export function regression({ check }: Row) {
  return check?.[0] === "PASS" && failed(check[1]);
}
export function describe({ check }: Row) {
  if (!check) return "";
  const [a, b] = check;
  if (a === "—") return "후보 보고서에만 있는 테스트입니다.";
  if (b === "—") return "후보 보고서에 결과가 없습니다.";
  if (check.includes("SKIP")) return "건너뛴 테스트가 있어 판정을 보류합니다.";
  if (a === "PASS" && failed(b))
    return "기준에서 통과한 테스트가 후보에서 실패했습니다.";
  if (failed(a) && b === "PASS")
    return "기준에서 실패한 테스트가 후보에서 통과했습니다.";
  return failed(b) ? "양쪽 모두 실패했습니다." : "양쪽 모두 통과했습니다.";
}

export function outcome(call: Call) {
  return call.exit == null ? (call.success ?? null) : call.exit === 0;
}
