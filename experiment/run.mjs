import { readFile, writeFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { compare, rankOnly } from "./runner.mjs";
const args = process.argv.slice(2);
const ranking = args[0] === "--rank-only";
if (ranking) args.shift();
const restricted = args[0] === "--macos-offline";
if (restricted) args.shift();
const [configPath, suitePath, dest] = args;
if (
  args.length !== 3 ||
  !configPath ||
  !suitePath ||
  !dest ||
  args.some((x) => x.startsWith("--"))
)
  throw Error("npm run compare -- config.json tasks.json report.json");
try {
  await access(dest);
  throw Error("결과 파일이 이미 있습니다. 새 경로를 지정하세요.");
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
const load = async (path) => JSON.parse(await readFile(path, "utf8"));
const config = await load(configPath);
if (restricted) {
  if (config.isolation !== undefined && config.isolation !== "macos-offline")
    throw Error("Conflicting isolation policy");
  config.isolation = "macos-offline";
}
const usesFixture = config.arms.some((a) => a.command.includes("{fixture}"));
for (const a of config.arms) {
  if (
    config.isolation === "macos-offline" &&
    a.command.length === 2 &&
    a.command[0] === "node" &&
    a.command[1] === "{fixture}"
  ) {
    const src = await readFile(
      new URL("./fixture.mjs", import.meta.url),
      "utf8",
    );
    a.command = ["node", "-e", src];
  }
  a.command = a.command.map((s) =>
    s === "{fixture}"
      ? fileURLToPath(new URL("./fixture.mjs", import.meta.url))
      : s,
  );
}
const report = await (ranking ? rankOnly : compare)(
  config,
  await load(suitePath),
);
if (usesFixture) report.mode = "fixture";
await writeFile(dest, JSON.stringify(report, null, 2) + "\n", {
  flag: "wx",
  mode: 0o600,
});
if (ranking) {
  if (report.ranking.order === "input-missing-usage")
    console.warn("첫 반복의 토큰 기록이 누락돼 입력 순서를 유지합니다.");
  const { calls, ms, tokens, tokensMeasured } = report.observedUsage.total;
  console.log(
    `실제 실행 ${calls}회 · 실행 시간 합계 ${ms ?? "미측정"}ms · 토큰 ${tokens ?? "합계 미확인"} (측정 ${tokensMeasured}/${calls}회)`,
  );
  const {
    rank,
    plannedPairs,
    observedPairs,
    skippedPairs,
    finalDeltaBoundsPP,
  } = report.ranking;
  console.log(
    "예정 예산 내 해결 수 순위",
    rank === "tie" ? "동률" : report.labels[rank === "a" ? 0 : 1],
  );
  console.log(
    `실행 ${observedPairs}/${plannedPairs}쌍 · 생략 ${2 * skippedPairs}회 · 최종 차이 범위 ${finalDeltaBoundsPP.map((x) => x.toFixed(2)).join(" ~ ")}%p`,
  );
  console.log(
    "남은 실행도 성공 또는 실패로 채점할 수 있다고 가정합니다. 통계 검정과 회귀 검토는 전체 비교가 필요합니다.",
  );
} else {
  const { a, b, total, deltaPP, wins, losses, ties, p } = report.summary;
  for (const [i, s] of [a, b].entries())
    console.log(
      report.labels[i],
      `${report.summary.contract ? "평가 통과" : "해결"} ${s.solved}/${total} · 실행 오류 ${s.errors} · ${s.ms}ms · 토큰 ${s.tokens ?? "미측정"}`,
    );
  console.log(
    `B − A ${deltaPP.toFixed(1)}%p · B 기준 ${wins}승 ${losses}패 ${ties}무 · ${p === null ? "실행 오류로 판정 보류" : "양측 부호 검정 p=" + p.toPrecision(3)}`,
  );
  console.log(report.summary.verdict);
  if (p === null) process.exitCode = 2;

  console.log(
    report.summary.decision,
    "· 신규 해결",
    report.summary.gained.length,
    "· 해결 상실",
    report.summary.lost.length,
    "· 신규 실패 검사",
    report.summary.regressions.length,
  );
  for (const item of report.summary.regressions)
    console.log("  ", item.task, "#" + item.repeat, item.check);

  for (const item of report.summary.brokenBaseline)
    console.log("원본 동작 실패", item.task, "#" + item.repeat, item.check);
  if (report.summary.contract)
    console.log("독립 검사 불일치", report.summary.contract);

  if (report.summary.groups)
    console.log("독립 그룹별 순증감", report.summary.groups);
  for (const [task, project] of Object.entries(report.projects)) {
    for (const name of project.contract?.referenceFailures ?? [])
      console.log("기준 구현과 독립 검사 불일치", task, name);
  }
}
