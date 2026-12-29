import { semanticHints, prioritizeSemantic } from "./semantic.mjs";
import { boundaryHints, withBoundaries } from "./boundaries.mjs";
import { structural } from "./priority.mjs";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const scalar = (v) =>
  typeof v === "string" || typeof v === "boolean" || Number.isFinite(v);
export function plan(
  records,
  budget = 8,
  { profile = false, source = "" } = {},
) {
  if (typeof source !== "string" || source.length > 1024 * 1024)
    throw Error("Source must be at most 1,048,576 UTF-16 code units");
  if (source && !profile) throw Error("Use --profile with --source");
  if (!Array.isArray(records) || !records.length || records.length > 20000)
    throw Error("Provide 1 to 20,000 cases");
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > 128)
    throw Error("Budget must be an integer from 1 to 128");
  const inputs = new Set(),
    ids = new Set(),
    inventory = new Set();
  for (const row of records) {
    if (!row || typeof row.id !== "string" || !row.id.trim() || ids.has(row.id))
      throw Error("Missing or duplicate case ID");
    if (typeof row.input !== "string" || inputs.has(row.input))
      throw Error("Inputs must be distinct strings");
    if (!(
      scalar(row.expected) ||
      (Array.isArray(row.expected) && row.expected.every(scalar))
    ))
      throw Error("A reference value is required for every case");
    if (
      !Array.isArray(row.signals) ||
      row.signals.some((v) => typeof v !== "string" || !v.trim())
    )
      throw Error("Signals must be an array of names");
    if (
      Object.keys(row).some(
        (k) => !["id", "input", "expected", "signals"].includes(k),
      )
    )
      throw Error(
        "Unexpected field: supply only id, input, expected and signals",
      );
    row.signals.forEach((key) => inventory.add(key));
    if (inventory.size > 64)
      throw Error("At most 64 signal names are supported");
    inputs.add(row.input);
    ids.add(row.id);
  }
  const keys = [...inventory].sort();
  const masks = records.map((r) =>
    keys.map((k) => (r.signals.includes(k) ? "1" : "0")).join(""),
  );
  const xs = records.map((r) => r.input),
    ys = records.map((r) => r.expected);
  const limit = Math.min(records.length, budget);
  const base = structural(xs, ys, masks, limit);
  const hints = profile ? boundaryHints(source, xs, ys) : new Map();
  const tags = profile
    ? records.map((r) => semanticHints(r.input, r.expected, source))
    : [];
  const selected = profile
    ? prioritizeSemantic(xs, withBoundaries(base, hints, limit), tags, limit)
    : base;
  const covered = new Set();
  const cases = selected.map((index, i) => {
    const { id, signals } = records[index];
    const added = [...new Set(signals)].filter((s) => !covered.has(s));
    added.forEach((s) => covered.add(s));
    return {
      rank: i + 1,
      id,
      added,
      ...(profile
        ? { hints: [...(hints.get(index) ?? []), ...tags[index]] }
        : {}),
    };
  });
  return {
    cases,
    covered: [...covered],
    uncovered: keys.filter((s) => !covered.has(s)),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [path, ...args] = process.argv.slice(2);
  try {
    const budget =
      args.length && !args[0].startsWith("--") ? args.shift() : "8";
    let profile = false,
      source = "";
    while (args.length) {
      const flag = args.shift();
      if (flag === "--profile") profile = true;
      else if (flag === "--source" && args.length)
        source = readFileSync(args.shift(), "utf8");
      else throw Error("Expected --profile or --source FILE");
    }
    if (!path)
      throw Error(
        "Usage: npm run plan -- cases.json [budget] [--profile] [--source FILE]",
      );
    console.log(
      JSON.stringify(
        plan(JSON.parse(readFileSync(path, "utf8")), Number(budget), {
          profile,
          source,
        }),
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
