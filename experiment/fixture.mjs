// Deterministic example submissions. No model is called.
import { readFile, writeFile } from "node:fs/promises";
const strict = (await readFile("AGENTS.md", "utf8")).includes("boundaries");
const src = await readFile("solution.js", "utf8");
const body = src.includes("pageSize")
  ? strict
    ? "Math.ceil(count/pageSize)"
    : "Math.floor(count/pageSize)+1"
  : strict
    ? "Array.from(new Set(input))"
    : "input.filter((x,i)=>i===0||x!==input[i-1])";
await writeFile("solution.js", src.replace("undefined", body));
