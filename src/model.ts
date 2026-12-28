export type Call = {
  kind: string;
  label: string;
  exit: number | null;
  line: number;
};
export type Run = {
  name: string;
  events: Call[];
  tokens: number | null;
  turns: number;
  warnings: number;
  failed: boolean;
};
export type Pair = { title: string; a: Run; b: Run; sample?: boolean };
export type Row = {
  name: string;
  a?: Call;
  b?: Call;
  check?: [boolean, boolean];
};
function example(name: string, commands: string[], tokens: number): Run {
  return {
    name,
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
].map((name, i) => ({ name, check: [true, i !== 4] }));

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
  return !row.a || !row.b || row.a.exit !== row.b.exit;
}
