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

// Only the prefix actually launched is billable evidence. Never extrapolate
// the cost of an unobserved suffix or report a partial sum as a total.
export function observedUsage(trials) {
  function totals(arms) {
    const result = { calls: arms.length };
    for (const field of ["ms", "tokens"]) {
      let total = 0,
        known = 0;
      for (const arm of arms) {
        const value = arm[field];
        if (value == null) continue;
        if (
          !Number.isSafeInteger(value) ||
          value < 0 ||
          !Number.isSafeInteger(total + value)
        )
          throw Error("Invalid usage measurement");
        total += value;
        known++;
      }
      result[field] = known === arms.length ? total : null;
      result[field + "Measured"] = known;
    }
    return result;
  }
  const a = trials.map((t) => t.a),
    b = trials.map((t) => t.b);
  return { a: totals(a), b: totals(b), total: totals([...a, ...b]) };
}

// Use only the first complete round. Keep the original index so switching
// task order never changes which arm goes first for a given task/repeat.
export function tokenOrder(firstRound) {
  const indices = firstRound.map((_, i) => i);
  const costs = firstRound.map(({ a, b }) => {
    const valid = (x) => Number.isSafeInteger(x) && x >= 0;
    if (!valid(a.tokens) || !valid(b.tokens) || !valid(a.tokens + b.tokens))
      return null;
    return a.tokens + b.tokens;
  });
  if (costs.includes(null)) return { indices, policy: "input-missing-usage" };
  return {
    indices: indices.sort((a, b) => costs[a] - costs[b]),
    policy: "first-round-tokens",
  };
}
