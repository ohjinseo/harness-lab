// Detect edits to reference strings that common porting shortcuts miss.
// An optional source string is inspected as text only.
export function semanticHints(input, expected, source = "") {
  const tags = [];
  if (typeof expected === "boolean") {
    if (!expected && [...input].length === 1 && /\p{Lo}/u.test(input))
      tags.push(
        source.includes(input) ? "explicit-exception" : "negative-letter",
      );
    return tags;
  }
  const text = Array.isArray(expected) ? expected.join("\n") : expected;
  if (typeof text !== "string" || input === text) return tags;
  if (
    /^&[a-z0-9]+;$/i.test(input) &&
    [...text].length <= 2 &&
    text.length < input.length
  )
    tags.push("entity");
  if (
    /\p{M}/u.test(input) &&
    /\p{Cased}/u.test(input) &&
    text !== input.toUpperCase() &&
    text !== input.toLowerCase()
  )
    tags.push("context");
  let i = 0;
  while (i < Math.min(input.length, text.length) && input[i] === text[i]) i++;
  if (i > 0 && i < input.length && text.length <= input.length + 1) {
    const left = input[i - 1],
      right = input[i];
    if (/\p{Pd}/u.test(left + right)) tags.push("punctuation-break");
    if (/\S/u.test(left) && /\S/u.test(right) && text.slice(i).startsWith("\n"))
      tags.push("inserted-line");
  }
  if (input.includes("\t") && text.includes("\n")) tags.push("tab-wrap");
  return tags;
}

export function prioritizeSemantic(xs, base, signals, budget) {
  const groups = new Map();
  for (const i of xs.keys()) {
    for (const tag of signals[i]) {
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(i);
    }
  }
  // Preserve the first two cross-runtime probes; interleave paths of distinct kinds.
  const picks = new Set(base.slice(0, Math.min(2, budget)));
  const groupsBySize = [...groups].sort((a, b) => a[1].length - b[1].length);
  for (const [tag, members] of groupsBySize) {
    if (picks.size >= budget) break;
    const score = (i) => {
      if (tag === "entity") return xs[i].length;
      if (tag === "inserted-line")
        return (
          new Set([...xs[i]].filter((c) => /\p{P}/u.test(c))).size * 10 -
          xs[i].length
        );
      if (tag === "tab-wrap") return xs[i].trim().length;
      if (tag === "punctuation-break")
        return (/\s/u.test(xs[i]) ? 0 : 100) - xs[i].length;
      return -xs[i].length;
    };
    const best = members.reduce((a, b) => (score(a) >= score(b) ? a : b));
    picks.add(best);
  }
  for (const i of base) {
    if (picks.size >= budget) break;
    picks.add(i);
  }
  return [...picks];
}
