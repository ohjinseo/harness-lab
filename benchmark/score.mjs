// Score independently reviewed candidate-level labels. Reject unpaired data.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { metrics } from "./run.mjs";

export function score(labels, predictions) {
  function index(rows, field, allowed) {
    if (!Array.isArray(rows) || !rows.length) throw Error("Empty dataset");
    const map = new Map();
    for (const row of rows) {
      if (
        typeof row.id !== "string" ||
        !row.id.trim() ||
        map.has(row.id) ||
        !allowed.includes(row[field])
      )
        throw Error("Invalid or duplicate " + field);
      map.set(row.id, row[field]);
    }
    return map;
  }
  const truth = index(labels, "bug", [true, false]);
  const predicted = index(predictions, "alert", [true, false, null]);
  if (truth.size !== predicted.size) throw Error("Unpaired data");
  const rows = [...truth].map(([id, bug]) => {
    if (!predicted.has(id)) throw Error("Missing prediction for " + id);
    return { id, bug, alert: predicted.get(id) };
  });
  const decided = rows.filter((r) => r.alert !== null);
  const bugs = rows.filter((r) => r.bug).length;
  const result = metrics(decided);
  return {
    total: rows.length,
    coverage: decided.length / rows.length,
    recallIncludingAbstentions: bugs ? result.tp / bugs : null,
    decided: result,
    missed: rows.filter((r) => r.bug && r.alert === false).map((r) => r.id),
    falseAlarms: rows.filter((r) => !r.bug && r.alert).map((r) => r.id),
    abstained: rows.filter((r) => r.alert === null).map((r) => r.id),
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [labels, predictions] = process.argv
    .slice(2)
    .map((path) => JSON.parse(readFileSync(path, "utf8")));
  console.log(JSON.stringify(score(labels, predictions), null, 2));
}
