// Rank a cached reference corpus by disagreement with inexpensive porting assumptions.
// Candidates, smoke-test verdicts and fault labels are never passed to this module.
export function prioritize(inputs, expected, probes, limit) {
  const groups = new Map();
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    const disagreement = probes
      .map((fn) =>
        JSON.stringify(fn(input)) !== JSON.stringify(expected[i]) ? 1 : 0,
      )
      .join("");
    const signature =
      disagreement +
      "|" +
      typeof expected[i] +
      "|" +
      (typeof expected[i] === "boolean"
        ? expected[i]
        : Array.isArray(expected[i])
          ? expected[i].length
          : Math.sign(expected[i].length - input.length));
    if (!groups.has(signature)) groups.set(signature, []);
    groups.get(signature).push(i);
  }
  const chosen = [];
  for (const priority of [true, false]) {
    const buckets = [...groups]
      .filter(([k]) => k.split("|")[0].includes("1") === priority)
      .map(([, v]) =>
        v.sort((a, b) => inputs[a].length - inputs[b].length || a - b),
      )
      .sort((a, b) => a.length - b.length);
    for (
      let round = 0;
      chosen.length < limit && buckets.some((v) => round < v.length);
      round++
    ) {
      for (const v of buckets)
        if (round < v.length && chosen.length < limit) chosen.push(v[round]);
    }
  }
  return chosen;
}

// Portable approximations of common JavaScript string operations, not ground truth.
export function proxies(name) {
  const lower = (s) => s.toLowerCase(),
    upper = (s) => s.toUpperCase();
  const cap = (s) => upper(s.slice(0, 1)) + lower(s.slice(1));
  const expand = (n) => (s) => s.replaceAll("\t", " ".repeat(n));
  const split = (s) => s.trim().split(/\s+/).filter(Boolean);
  const test = (re) => (s) => re.test(s);
  const map = {
    lower: [lower],
    upper: [upper],
    capitalize: [cap],
    casefold: [lower],
    swapcase: [
      (s) =>
        Array.from(s, (c) => (c === upper(c) ? lower(c) : upper(c))).join(""),
    ],
    title: [(s) => s.split(" ").map(cap).join(" ")],
    isalpha: [test(/^[A-Za-z]+$/), test(/^\p{L}+$/u)],
    isascii: [test(/^[\x00-\x7f]*$/)],
    isdecimal: [test(/^\d+$/)],
    isdigit: [test(/^\d+$/), test(/^\p{Nd}+$/u)],
    isnumeric: [test(/^\d+$/), test(/^\p{N}+$/u)],
    isalnum: [test(/^[A-Za-z0-9]+$/), test(/^[\p{L}\p{N}]+$/u)],
    isidentifier: [
      test(/^[a-zA-Z_]\w*$/),
      test(/^[_\p{ID_Start}]\p{ID_Continue}*$/u),
    ],
    islower: [(s) => lower(s) === s && upper(s) !== s],
    isupper: [(s) => upper(s) === s && lower(s) !== s],
    istitle: [(s) => s.length > 0 && cap(s) === s],
    isspace: [test(/^\s+$/), test(/^\p{White_Space}+$/u)],
    isprintable: [test(/^[ -~]*$/), test(/^[^\p{C}]*$/u)],
    strip: [(s) => s.trim()],
    lstrip: [(s) => s.trimStart()],
    rstrip: [(s) => s.trimEnd()],
    split: [split],
    rsplit: [split],
    splitlines: [(s) => s.split(/\r?\n/)],
    "splitlines(True)": [(s) => s.split(/(?<=\n)/)],
    "split(None,1)": [(s) => split(s).slice(0, 2)],
    "rsplit(None,1)": [(s) => split(s).slice(-2)],
    expandtabs: [expand(8)],
    "expandtabs(4)": [expand(4)],
    "center(8)": [(s) => s.padStart(Math.floor((8 + s.length) / 2)).padEnd(8)],
    "ljust(8)": [(s) => s.padEnd(8)],
    "rjust(8)": [(s) => s.padStart(8)],
    "zfill(8)": [(s) => s.padStart(8, "0")],
    "count('')": [(s) => s.length + 1],
    "partition(':')": [
      (s) => {
        let [first, ...rest] = s.split(":");
        return [first, rest.length ? ":" : "", rest.join(":")];
      },
    ],
    "rpartition(':')": [
      (s) => {
        let parts = s.split(":");
        let last = parts.pop();
        return [parts.join(":"), parts.length ? ":" : "", last];
      },
    ],
  };
  return map[name] ?? [];
}
