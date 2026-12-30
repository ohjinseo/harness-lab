import { createInterface } from "node:readline";
import { FixedBudget, observedUsage } from "../../experiment/budget.mjs";
for await (const line of createInterface({ input: process.stdin })) {
  const rows = JSON.parse(line);
  const state = new FixedBudget(rows.length);
  for (const [a, b] of rows) if (state.push(a.success, b.success)) break;
  const result = state.result();
  const trials = rows
    .slice(0, result.observedPairs)
    .map(([a, b]) => ({ a, b }));
  console.log(
    JSON.stringify({ ...result, usage: observedUsage(trials).total }),
  );
}
