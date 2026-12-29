// Lexical hints only. No evaluation of the supplied code. Keep both sides of each
// literal threshold and check if a presumed continuous range crosses a gap.
export function boundaryHints(source, xs, expected) {
  const index = new Map();
  xs.forEach((x, i) => {
    if ([...x].length === 1) index.set(x.codePointAt(0), i);
  });
  const hints = new Map();
  function add(cp, reason) {
    const i = index.get(cp);
    if (i === undefined) return;
    if (!hints.has(i)) hints.set(i, new Set());
    hints.get(i).add(reason);
  }
  const number = "(0x[0-9a-f]+|[0-9]+)";
  const threshold = new RegExp("(?:[<>]=?|===?)\\s*" + number + "\\b", "gi");
  for (const match of source.matchAll(threshold)) {
    const n = Number(match[1]);
    for (const d of [-1, 0, 1]) add(n + d, d === 0 ? "endpoint" : "adjacent");
  }
  const range = new RegExp(
    "\\b([a-z_$][\\w$]*)\\s*>=\\s*" +
      number +
      "\\s*&&\\s*\\1\\s*<=\\s*" +
      number +
      "\\b",
    "gi",
  );
  for (const [, , start, end] of source.matchAll(range)) {
    const lo = Number(start),
      hi = Number(end);
    if (hi < lo || hi > 0x10ffff || hi - lo > 512) continue;
    const values = [];
    for (let cp = lo; cp <= hi; cp++) {
      const i = index.get(cp);
      if (i !== undefined) values.push({ cp, y: expected[i] });
    }
    for (let i = 1; i < values.length; i++) {
      const left = values[i - 1],
        right = values[i];
      if (
        typeof left.y === "number" &&
        typeof right.y === "number" &&
        right.y - left.y !== right.cp - left.cp
      ) {
        add(right.cp, "nonlinear");
      }
    }
  }
  // Case expansion is a second boundary: one character may map to multiple characters.
  if (/\.to(?:Upper|Lower)Case\s*\(/.test(source)) {
    for (const [cp, i] of index) {
      const upper = xs[i].toUpperCase();
      if (
        [...upper].length > 1 &&
        upper[0] === upper[0].toLowerCase() &&
        upper !== upper.toLowerCase()
      )
        add(cp, "caseExpansion");
    }
  }
  return hints;
}
export function withBoundaries(order, hints, limit) {
  const ranked = [...hints].sort(
    (a, b) => score(b[1]) - score(a[1]) || a[0] - b[0],
  );
  const focus = ranked
    .filter(([, tags]) => score(tags) > 1)
    .map(([i]) => i)
    .slice(0, 2);
  return [...new Set([...focus, ...order])].slice(0, limit);
}
function score(tags) {
  return (
    Number(tags.has("nonlinear")) * 4 +
    Number(tags.has("caseExpansion")) * 2 +
    Number(tags.has("endpoint"))
  );
}
