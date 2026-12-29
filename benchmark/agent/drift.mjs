// A vocabulary of runtime differences, shared by every task. No task id or patch is needed.
export function signals(s) {
  return [
    s.toLowerCase(),
    s.toUpperCase(),
    s.replace(/[^\p{L}]/gu, ""),
    s.replace(/[^\p{L}\p{N}]/gu, ""),
    s.replace(/[\p{C}\p{Z}]/gu, (c) => (c === " " ? c : "")),
    s.replace(/\S/gu, ""),
    s.replace(/[^\p{Nd}]/gu, ""),
    s.normalize("NFKC"),
    /^[_\p{XID_Start}]\p{XID_Continue}*$/u.test(s),
  ];
}

export function classify(source, target) {
  return source.map((values, i) =>
    values.map((value, j) => (value === target[i][j] ? "0" : "1")).join(""),
  );
}

export function diverse(inputs, drift, limit) {
  // Greedy feature coverage. Saturating weights stop repeated patterns dominating.
  const groups = new Map();
  inputs.forEach((s, i) => {
    const mask = drift[i];
    const features = new Set();
    for (let j = 0; j < mask.length; j++)
      if (mask[j] === "1") features.add("op:" + j);
    if (features.size) features.add("mask:" + mask);
    if (s.length > 1) features.add("multi");
    if (/\s/u.test(s)) features.add("space");
    if (/\p{P}/u.test(s)) features.add("punctuation");
    if (/[\u{10000}-\u{10FFFF}]/u.test(s)) features.add("wide");
    if (/\p{M}/u.test(s)) features.add("mark");
    const key = [...features].join("/");
    if (!groups.has(key))
      groups.set(key, { features, indices: [], risk: mask.includes("1") });
    groups.get(key).indices.push(i);
  });
  const covered = new Map(),
    selected = [];
  const buckets = [...groups.values()];
  for (const b of buckets)
    b.indices.sort((i, j) => inputs[i].length - inputs[j].length || i - j);
  while (selected.length < limit) {
    let best,
      high = -1;
    for (const b of buckets) {
      if (!b.indices.length) continue;
      let score = 0;
      for (const f of b.features) {
        const n = covered.get(f) ?? 0;
        score += (f.startsWith("op:") ? 2 : 1) / (1 + n) ** 2;
      }
      score += 1 / (1 + b.indices.length);
      if (b.risk) score += 20;
      if (score > high) {
        best = b;
        high = score;
      }
    }
    if (!best) break;
    selected.push(best.indices.shift());
    for (const f of best.features) covered.set(f, (covered.get(f) ?? 0) + 1);
  }
  return selected;
}

export function combine(primary, secondary, budget) {
  const selected = [];
  for (
    let i = 0;
    selected.length < budget && i < Math.max(primary.length, secondary.length);
    i++
  ) {
    for (const index of [primary[i], secondary[i]]) {
      if (index !== undefined && !selected.includes(index))
        selected.push(index);
      if (selected.length === budget) return selected;
    }
  }
  return selected;
}

// Cover reference behaviors that are poorly represented by individual Unicode scalars.
export function behaviors(inputs, expected, limit) {
  const groups = new Map();
  for (const [i, x] of inputs.entries()) {
    const y = expected[i];
    const value = Array.isArray(y) ? y.join("") : String(y);
    const shape = Array.isArray(y)
      ? y.length
      : typeof y === "string"
        ? y.length - x.length
        : y;
    const key = JSON.stringify([
      shape,
      value === x,
      value.includes("\n"),
      value.includes("\t"),
      /\p{M}/u.test(x),
      /\p{P}/u.test(x),
      /\p{N}/u.test(x),
    ]);
    const list = groups.get(key) ?? [];
    list.push(i);
    groups.set(key, list);
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        a.length - b.length || inputs[b[0]].length - inputs[a[0]].length,
    )
    .slice(0, limit)
    .map((g) => g[0]);
}

export function portfolio(xs, ys, ranked, fallback, limit) {
  const reference = behaviors(xs, ys, limit);
  const selected = new Set(ranked.slice(0, Math.ceil(limit / 2)));
  for (const i of combine(reference, fallback, limit)) {
    if (selected.size >= limit) break;
    selected.add(i);
  }
  return [...selected];
}

// Penalize redundant probes. Reserve slots for structural changes to the input, even
// when all character-level operations agree.
export function structural(xs, ys, drift, limit) {
  const order = diverse(xs, drift, limit);
  const chosen = new Set();
  const covered = new Set();
  // Prefer one input exercising several untested changes. Break ties on total signal count.
  const masks = new Map();
  drift.forEach((m, i) => {
    if (!masks.has(m)) masks.set(m, i);
  });
  while (chosen.size < Math.ceil(limit * 0.75)) {
    let best = -1,
      score = 0;
    for (const [mask, i] of masks) {
      const bits = [...mask].flatMap((v, j) => (v === "1" ? [j] : []));
      const gain = bits.filter((j) => !covered.has(j)).length;
      const weight = gain ? gain * 100 + bits.length : 0;
      if (weight > score) {
        score = weight;
        best = i;
      }
    }
    if (best < 0) break;
    chosen.add(best);
    [...drift[best]].forEach((v, j) => {
      if (v === "1") covered.add(j);
    });
  }
  const priorities = xs.map((x, i) => {
    const y = ys[i],
      out = Array.isArray(y) ? y.join("") : String(y);
    let prefix = 0;
    while (prefix < x.length && x[prefix] === out[prefix]) prefix++;
    const removed = x.length - prefix;
    const replaced = out.length - prefix;
    // Mid-token truncation with a new suffix, or a large layout change.
    const internal = /[\p{L}\p{N}]\p{P}$/u.test(x.slice(0, prefix));
    const change =
      prefix > 0 && removed > 0 && replaced > 0 && !/\s/u.test(x)
        ? (removed / (1 + replaced)) * (internal ? 2 : 1)
        : 0;
    const layout = x.includes("\t")
      ? Math.abs(out.length - x.length) +
        x.trim().length +
        (x.startsWith("\t") ? 1 : 0)
      : 0;
    return { i, change, layout };
  });
  for (const k of ["change", "layout"]) {
    if (chosen.size >= limit) break;
    const best = priorities.reduce((a, b) => (a[k] >= b[k] ? a : b));
    if (best[k] > 0) chosen.add(best.i);
  }
  for (const i of [...behaviors(xs, ys, limit), ...order]) {
    if (chosen.size >= limit) break;
    chosen.add(i);
  }
  return [...chosen];
}

export function extendedSignalsSource() {
  return "s=>[...(" + signals.toString() + ")(s),s.replace(/[^\\p{M}]/gu,'')]";
}
