// Finite domains make ground truth checkable independently of the test sample.
import { compareTests, regression, failed } from "../src/model.ts";
import { pathToFileURL } from "node:url";
const range = (n) => Array.from({ length: n }, (_, i) => i);
const tasks = [
  {
    name: "page-count",
    domain: range(41),
    smoke: [1, 12],
    extra: [0, 10, 11, 20],
    oracle: (n) => range(n).filter((i) => i % 10 === 0).length,
    base: (n) => Math.ceil(n / 10),
    candidates: {
      integer: (n) => Math.floor((n + 9) / 10),
      minimum: (n) => Math.max(1, Math.ceil(n / 10)),
      floor: (n) => Math.floor(n / 10),
      exact: (n) => Math.floor(n / 10) + 1,
      cap: (n) => Math.min(3, Math.ceil(n / 10)),
      stale: (n) => Math.ceil(n / 10),
    },
  },
  {
    name: "access",
    domain: range(16),
    smoke: [1, 0],
    extra: [3, 5, 8, 9],
    // Bit flags: member, suspended, expired, admin. Admin bypasses expiry only.
    oracle: (n) => [1, 8, 9, 12, 13].includes(n),
    base: (n) => !(n & 2) && (!!(n & 8) || (!!(n & 1) && !(n & 4))),
    candidates: {
      equivalent: (n) => !(n & 2) && (!!(n & 8) || (n & 5) === 1),
      suspended: (n) => !!(n & 8) || (n & 7) === 1,
      expired: (n) => !(n & 2) && !!(n & 9),
      memberOnly: (n) => (n & 7) === 1,
      adminExpiry: (n) => !(n & 6) && !!(n & 9),
      allowAll: () => true,
    },
  },
  {
    name: "undo",
    domain: range(5).flatMap((k) =>
      range(3 ** k).map((i) => i.toString(3).padStart(k, "0").slice(0, k)),
    ),
    smoke: ["01", "0"],
    extra: ["02", "012", "021", "001"],
    // 0 edits the draft, 1 saves it, 2 restores the draft. Observe persisted edits.
    oracle: (s) =>
      s
        .slice(0, s.lastIndexOf("1") + 1)
        .split("1")
        .reduce(
          (v, part) =>
            v +
            (part.includes("2") ? part.split("2").at(-1).length : part.length),
          0,
        ),
    base: (s) => edit(s),
    candidates: {
      copy: (s) => edit([...s]),
      cancelSaves: (s) => edit(s.replaceAll("2", "1")),
      ignoreCancel: (s) => edit(s.replaceAll("2", "")),
      forgetSave: (s) => edit(s.replaceAll("1", "")),
      doubleSave: (s) => edit(s.replaceAll("11", "101")),
      reset: (s) => edit(s.slice(s.lastIndexOf("2") + 1)),
    },
  },
];
function edit(s) {
  let saved = 0,
    draft = 0;
  for (const action of s) {
    if (action === "0") draft++;
    else if (action === "1") saved = draft;
    else draft = saved;
  }
  return saved;
}
function run(task, fn, inputs) {
  return {
    name: task.name,
    cases: inputs.map((input) => ({
      suite: task.name,
      class: "",
      name: JSON.stringify(input),
      status: fn(input) === task.oracle(input) ? "PASS" : "FAIL",
    })),
  };
}
export function metrics(rows) {
  let tp = 0,
    fp = 0,
    tn = 0,
    fn = 0;
  for (const { bug, alert } of rows) {
    if (bug) {
      if (alert) tp++;
      else fn++;
    } else if (alert) fp++;
    else tn++;
  }
  const ratio = (a, b) => (b ? a / b : null);
  return {
    tp,
    fp,
    tn,
    fn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    specificity: ratio(tn, tn + fp),
    accuracy: ratio(tp + tn, rows.length),
    f1: ratio(2 * tp, 2 * tp + fp + fn),
  };
}
export function evaluate() {
  const rows = [];
  let uniformExpected = 0;
  for (const t of tasks) {
    if (t.domain.some((x) => t.base(x) !== t.oracle(x)))
      throw Error(t.name + " invalid baseline");
    const inputs = t.smoke.concat(t.extra);
    const a = run(t, t.base, inputs);
    for (const [id, fn] of Object.entries(t.candidates)) {
      const smoke = run(t, fn, t.smoke).cases.some((x) => failed(x.status));
      const b = run(t, fn, inputs);
      const alert = compareTests(a, b).some(regression);
      const witnesses = t.domain.filter((x) => fn(x) !== t.oracle(x));
      // Probability of finding at least one witness with four additional unique inputs.
      if (!smoke && witnesses.length) {
        const remaining = t.domain.length - t.smoke.length;
        uniformExpected +=
          1 -
          range(t.extra.length).reduce(
            (p, i) =>
              (p * Math.max(0, remaining - i - witnesses.length)) /
              (remaining - i),
            1,
          );
      }
      rows.push({
        task: t.name,
        id,
        bug: witnesses.length > 0,
        witness: witnesses[0] ?? null,
        smoke,
        alert,
      });
    }
  }
  return {
    uniformExpected,
    smoke: metrics(rows.map((r) => ({ ...r, alert: r.smoke }))),
    expanded: metrics(rows),
    afterSmokePass: metrics(rows.filter((r) => !r.smoke)),
    rows,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  console.log(JSON.stringify(evaluate(), null, 2));
}
