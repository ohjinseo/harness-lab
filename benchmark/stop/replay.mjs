// The only component observing the trial stream is the production counter.
// The Python verifier keeps the expected rank and the fifth repetition private.
import { FixedBudget } from "../../experiment/budget.mjs";
import { createInterface } from "node:readline";
for await (const line of createInterface({ input: process.stdin })) {
  const [a, b] = JSON.parse(line);
  if (a.length !== b.length) throw Error("Unbalanced replay");
  const counter = new FixedBudget(a.length);
  for (let i = 0; i < a.length; i++) {
    if (counter.push(Number(a[i]), Number(b[i]))) break;
  }
  console.log(JSON.stringify(counter.result()));
}
