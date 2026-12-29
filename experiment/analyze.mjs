import { readFile, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { readPanel, analyze } from "./repeated.mjs";
const [input, output, ...args] = process.argv.slice(2);
if (!input || !output || args.some((a) => a !== "--complete-cases"))
  throw Error("npm run analyze -- runs.csv report.json [--complete-cases]");
const info = await stat(input);
if (!info.isFile()) throw Error("Expected a regular input file");
if (info.size > 64 * 1024 * 1024) throw Error("Input exceeds 64 MiB");
const bytes = await readFile(input);
const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const result = analyze(
  readPanel(text, { allowMissing: args.includes("--complete-cases") }),
);
result.inputSha256 = createHash("sha256").update(bytes).digest("hex");
await writeFile(output, JSON.stringify(result, null, 2) + "\n", {
  flag: "wx",
  mode: 0o600,
});
for (const message of result.warnings) console.warn(message);
console.log(
  `공통 과제 ${result.tasks}개 · 제외 ${result.removed.length}개 · 구성별 ${result.runs.length}회 · 비교 ${result.pairs.length}쌍`,
);
if (result.missing)
  console.warn(
    "검정은 공통 과제에만 적용됩니다. 전체 과제의 효과 범위는 JSON에서 확인하세요.",
  );
for (const p of result.pairs)
  console.log(
    p.a,
    "→",
    p.b,
    p.deltaPP.toFixed(2) + "%p",
    "Holm p=" + p.adjusted.toPrecision(4),
    p.verdict ?? "우위 보류",
  );
