import { createInterface } from "node:readline";
import {
  FixedBudget,
  observedUsage,
  tokenOrder,
} from "../../experiment/budget.mjs";
for await (const line of createInterface({ input: process.stdin })) {
  const { rows, size, adaptive } = JSON.parse(line);
  const state = new FixedBudget(rows.length);
  const trials = [];
  let policy = "input";
  let indices = Array.from({ length: size }, (_, i) => i);
  rounds: for (let start = 0; start < rows.length; start += size) {
    if (start === size && adaptive) ({ indices, policy } = tokenOrder(trials));
    for (const i of indices) {
      const [a, b] = rows[start + i];
      trials.push({ a, b });
      if (state.push(a.success, b.success)) break rounds;
    }
  }
  console.log(
    JSON.stringify({
      ...state.result(),
      policy,
      usage: observedUsage(trials).total,
    }),
  );
}
