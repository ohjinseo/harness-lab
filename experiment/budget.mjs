// One step consumes both arms for exactly one task repetition.
// No look-ahead. An unfinished pair can still shift the margin by one.
export class FixedBudget {
  #total;
  #done = 0;
  #delta = 0;
  #closed = false;
  constructor(total) {
    if (!Number.isSafeInteger(total) || total < 1 || total > 1000000)
      throw Error("Invalid pair budget");
    this.#total = total;
  }
  push(a, b) {
    if (this.#closed) throw Error("Decision already final");
    if (![0, 1].includes(a) || ![0, 1].includes(b))
      throw Error("Binary outcomes required");
    this.#delta += b - a;
    this.#done++;
    const remaining = this.#total - this.#done;
    this.#closed = remaining === 0 || Math.abs(this.#delta) > remaining;
    return this.#closed;
  }
  result() {
    if (!this.#closed) throw Error("Decision is not fixed");
    const remaining = this.#total - this.#done;
    return {
      plannedPairs: this.#total,
      observedPairs: this.#done,
      skippedPairs: remaining,
      margin: this.#delta,
      rank: this.#delta === 0 ? "tie" : this.#delta > 0 ? "b" : "a",
      finalDeltaBoundsPP: [
        (100 * (this.#delta - remaining)) / this.#total,
        (100 * (this.#delta + remaining)) / this.#total,
      ],
    };
  }
}

export function solved(arm) {
  if (
    arm.error !== null ||
    !Array.isArray(arm.checks) ||
    !arm.checks.length ||
    arm.checks.some((c) => !["PASS", "FAIL"].includes(c)) ||
    arm.contractFailures?.length
  )
    throw Error("Cannot rank unresolved execution or contract errors");
  return Number(arm.checks.every((c) => c === "PASS"));
}
