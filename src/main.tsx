import React, { useEffect, useRef, useState, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  PanelLeft,
  Search,
  Plus,
  Check,
  CircleX,
  Terminal,
  Folder,
  History,
  HardDrive,
  FileText,
  X,
  FlaskConical,
  ArrowRight,
  GitCompareArrows,
  ArrowLeftRight,
} from "lucide-react";
import {
  sample,
  align,
  demoChecks,
  differs,
  type Run,
  type Pair,
  type Row,
  type Call,
} from "./model";
import "./style.css";

const fmt = (n: number | null) =>
  n == null ? "미측정" : n.toLocaleString("en-US");
const menus = ["검사 결과", "실행 경로", "실험 설정"];
function status(x?: Call) {
  return !x
    ? "—"
    : x.exit === null
      ? "기록"
      : x.exit === 0
        ? "OK"
        : "오류 " + x.exit;
}
function Detail({ row, go }: { row: Row; go: () => void }) {
  const check = row.check;
  const value = (e?: Call) =>
    e ? "L" + e.line + " · " + status(e) + "\n" + e.label : "실행 기록 없음";
  const failed = check && !check[1];
  return (
    <section className="panel inspect" aria-live="polite">
      <div className="tools">
        <h2>{check ? row.name : "호출 기록"}</h2>
        {check && (
          <button className="action end" onClick={go}>
            실행 경로 <ArrowRight />
          </button>
        )}
      </div>
      <div className="evidence">
        <p>
          {check
            ? failed
              ? "설정 취소 후 다시 열었을 때 변경값이 남았습니다."
              : "기대값과 일치합니다."
            : (row.a || row.b)?.kind}
        </p>
        <div className="mini">
          {(["a", "b"] as const).map((k) => (
            <div key={k} className={k === "b" && failed ? "red" : ""}>
              <b>{k.toUpperCase()}</b>
              <code>
                {check
                  ? failed
                    ? k === "a"
                      ? "light"
                      : "dark"
                    : "통과"
                  : value(row[k])}
              </code>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function App() {
  const [pairs, setPairs] = useState<Pair[]>([sample]),
    [id, setId] = useState(0);
  const pair = pairs[id],
    { a, b } = pair;
  const [tab, setTab] = useState(0),
    [selected, select] = useState(4),
    [diff, setDiff] = useState(false);
  const [sidebar, setSidebar] = useState(innerWidth > 680),
    [dialog, setDialog] = useState(""),
    [q, query] = useState(""),
    [cursor, setCursor] = useState(0);
  const [draft, setDraft] = useState<(Run | null)[]>([null, null]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const calls = useMemo(() => align(a.events, b.events), [a, b]);
  const rows =
    tab === 0
      ? pair.sample
        ? demoChecks
        : []
      : tab === 1
        ? diff
          ? calls.filter(differs)
          : calls
        : [];
  const matches = pairs
    .map((p, i) => ({ p, i }))
    .filter(({ p }) =>
      [p.title, p.a.name, p.b.name]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase()),
    );
  function navigate(n: number) {
    setTab(n);
    select(n === 0 ? 4 : 0);
    setDiff(false);
  }
  function choose(i: number) {
    setId(i);
    navigate(pairs[i]?.sample ? 0 : 1);
    setDialog("");
    if (innerWidth <= 680) setSidebar(false);
  }
  function open(mode: string) {
    setError("");
    setDraft([null, null]);
    query("");
    setCursor(0);
    setDialog(mode);
  }
  useEffect(() => {
    if (dialog) {
      modal.current?.showModal();
      modal.current?.querySelector("input")?.focus();
    } else modal.current?.close();
  }, [dialog]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!dialog) open("search");
        return;
      }
      if (e.key === "Escape" && innerWidth <= 680) setSidebar(false);
      if (dialog && dialog !== "search") return;
      const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      if (dialog) {
        setCursor((x) => Math.max(0, Math.min(matches.length - 1, x + d)));
        return;
      }
      if (rows.length) {
        let n = Math.max(0, Math.min(rows.length - 1, selected + d));
        select(n);
        document
          .getElementById("row" + n)
          ?.scrollIntoView({ block: "nearest" });
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  async function load(i: number) {
    setBusy(true);
    setError("");
    try {
      if (!isTauri())
        throw new Error("파일을 열려면 데스크톱 앱으로 실행하세요.");
      const x = await invoke<Run | null>("import_log");
      if (x) setDraft((old) => old.map((r, j) => (i === j ? x : r)));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function save() {
    const [left, right] = draft;
    if (!left || !right) return;
    setPairs([
      ...pairs,
      { a: left, b: right, title: left.name + " → " + right.name },
    ]);
    choose(pairs.length);
  }
  return (
    <div className="app">
      {sidebar && (
        <>
          <div className="mask" onClick={() => setSidebar(false)} />
          <aside className="open">
            <div className="brand">
              <GitCompareArrows />
              Harness Lab
              <button
                className="mobile end"
                onClick={() => setSidebar(false)}
                aria-label="닫기"
              >
                <X />
              </button>
            </div>
            <button className="nav" onClick={() => open("new")}>
              <FileText />
              로그 가져오기
            </button>
            <div className="project">프로젝트</div>
            <div className="nav">
              <Folder />
              로컬 비교
            </div>
            <div className="history">
              {pairs.map((p, i) => (
                <button
                  className={"nav " + (i === id ? "current" : "")}
                  key={i}
                  title={p.title}
                  onClick={() => choose(i)}
                >
                  {p.sample ? <FlaskConical /> : <History />}
                  <span className="txt">{p.title}</span>
                </button>
              ))}
            </div>
            <div className="user">
              <HardDrive />
              로컬 작업 공간
            </div>
          </aside>
        </>
      )}
      <main>
        <header>
          <button aria-label="실험 목록" onClick={() => setSidebar(!sidebar)}>
            <PanelLeft />
          </button>
          <button className="cmd" onClick={() => open("search")}>
            <Search />
            비교 검색<kbd className="end">⌘ K</kbd>
          </button>
          <button className="primary" onClick={() => open("new")}>
            <Plus />새 비교
          </button>
        </header>
        <div className="pad">
          <div className="intro">
            <div className="top">
              로컬 비교 / {pair.sample ? "예제" : "Codex JSONL"}
            </div>
            <div className="title">
              <h1 title={pair.title}>{pair.title}</h1>
              {pair.sample && <span className="red status">회귀 1건</span>}
            </div>
            <div className="meta">
              {pair.sample
                ? "합성 데이터 · 설정 취소 동작"
                : "사용자가 선택한 기록 · 독립 채점 없음"}
            </div>
          </div>
          {(a.failed || b.failed || a.warnings + b.warnings > 0) && (
            <div className="notice">
              실패 또는 불완전한 기록입니다. 실험 설정에서 상태를 확인하세요.
            </div>
          )}
          <div className="navtabs">
            {menus.map((t, i) => (
              <button
                key={t}
                aria-pressed={tab === i}
                className={i === tab ? "active" : ""}
                onClick={() => navigate(i)}
              >
                {t}
                {i === 0 && pair.sample && <span className="count">5</span>}
              </button>
            ))}
          </div>
          <div className="columns">
            <section className="panel">
              <div className="tools">
                <span className="key" title={a.name}>
                  A · {a.name}
                </span>
                <span className="key b" title={b.name}>
                  B · {b.name}
                </span>
                {tab === 1 && (
                  <button
                    id="only"
                    className="end"
                    aria-pressed={diff}
                    onClick={() => {
                      setDiff(!diff);
                      select(0);
                    }}
                  >
                    호출 차이만
                    <i className="toggle" />
                  </button>
                )}
              </div>
              {tab === 2 ? (
                <>
                  {[a, b].map((x, i) => (
                    <div className="task" key={i}>
                      <b>
                        {i ? "B" : "A"} · {x.turns}턴
                      </b>
                      <p>
                        {x.failed ? "실패 기록 있음" : "실패 이벤트 없음"} ·
                        경고 {x.warnings}건 · {fmt(x.tokens)} 토큰
                      </p>
                    </div>
                  ))}
                </>
              ) : (
                <>
                  <div className="tr axis test">
                    <span>{tab ? "도구 호출" : "독립 검사"}</span>
                    <span>기준 A</span>
                    <span>후보 B</span>
                  </div>
                  {rows.map((row, i) => (
                    <button
                      id={"row" + i}
                      key={i}
                      className={"tr test " + (i === selected ? "picked" : "")}
                      onClick={() => select(i)}
                      aria-pressed={i === selected}
                    >
                      <span>
                        {row.check ? (
                          row.check[1] ? (
                            <Check />
                          ) : (
                            <CircleX className="red" />
                          )
                        ) : (
                          <Terminal />
                        )}
                        <span className="clip">{row.name}</span>
                      </span>
                      {(["a", "b"] as const).map((k, j) => (
                        <span
                          key={k}
                          className={
                            row.check
                              ? row.check[j]
                                ? "green"
                                : "red"
                              : row[k]?.exit
                                ? "red"
                                : ""
                          }
                        >
                          {row.check
                            ? row.check[j]
                              ? "PASS"
                              : "FAIL"
                            : status(row[k])}
                        </span>
                      ))}
                    </button>
                  ))}
                  {!rows.length && (
                    <div className="task">
                      {tab
                        ? "표시할 호출이 없습니다."
                        : "독립 검사 결과가 없습니다. 명령 종료만으로 구현 성공을 판정하지 않습니다."}
                    </div>
                  )}
                </>
              )}
            </section>
            {rows[selected] ? (
              <Detail
                row={rows[selected]}
                go={() => {
                  navigate(1);
                  select(Math.max(0, calls.length - 1));
                }}
              />
            ) : (
              <div className="inspect evidence sub">
                {tab === 2
                  ? "이름이 같은 호출은 등장 순서로 연결합니다. 두 로그의 과제와 모델이 동일한지 직접 확인하세요."
                  : "로그는 이 창의 메모리에서만 처리합니다."}
              </div>
            )}
          </div>
          <div className="summary">
            <span>
              토큰{" "}
              <b>
                {fmt(a.tokens)} → {fmt(b.tokens)}
              </b>
            </span>
            <span>
              호출{" "}
              <b>
                {a.events.length} → {b.events.length}
              </b>
            </span>
            <span>
              종료 코드 오류{" "}
              <b>
                {[a, b]
                  .map((x) => x.events.filter((e) => e.exit).length)
                  .join(" → ")}
              </b>
            </span>
          </div>
        </div>
        <footer>
          <HardDrive />
          오프라인<span className="end">↑ ↓ 항목 이동</span>
        </footer>
      </main>
      <dialog ref={modal} onCancel={() => setDialog("")}>
        <div className="dialoghead row">
          <h2>{dialog === "new" ? "두 실행 비교" : "비교 검색"}</h2>
          <button
            aria-label="닫기"
            className="end"
            onClick={() => setDialog("")}
          >
            <X />
          </button>
        </div>
        {dialog === "new" ? (
          <div className="form">
            <p className="sub">
              Codex exec --json 형식의 파일을 선택하세요. 명령에 민감한 정보가
              포함될 수 있습니다.
            </p>
            {draft.map((x, i) => (
              <button
                key={i}
                disabled={busy}
                className="outline"
                onClick={() => load(i)}
              >
                <FileText />
                <span>
                  {i ? "B 후보" : "A 기준"} · {x?.name || "파일 선택"}
                </span>
              </button>
            ))}
            <button onClick={() => setDraft([...draft].reverse())}>
              <ArrowLeftRight />
              기준과 후보 교체
            </button>
            <p role="alert" className="red">
              {error}
            </p>
            <button
              className="primary end"
              disabled={busy || draft.some((x) => !x)}
              onClick={save}
            >
              비교 열기
            </button>
          </div>
        ) : (
          <div className="form">
            <input
              placeholder="비교 이름 또는 파일명"
              aria-label="비교 검색"
              value={q}
              onChange={(e) => {
                query(e.target.value);
                setCursor(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches[cursor])
                  choose(matches[cursor].i);
              }}
            />
            <div className="results">
              {matches.map(({ p, i }, j) => (
                <button
                  key={i}
                  className={cursor === j ? "chosen" : ""}
                  onClick={() => choose(i)}
                >
                  {p.title}
                </button>
              ))}
              {!matches.length && "검색 결과 없음"}
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
