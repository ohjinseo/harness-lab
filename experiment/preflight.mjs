import { readFile } from "node:fs/promises";
import { validate } from "./runner.mjs";
import { withProjects } from "./github.mjs";
const tasks = JSON.parse(await readFile(process.argv[2], "utf8"));
validate(
  {
    arms: ["A", "B"].map((name) => ({
      name,
      command: ["unused"],
      instructions: "",
    })),
    repeats: 1,
    timeoutMs: 1,
  },
  tasks,
);
if (tasks.some((t) => !t.repo)) throw Error("GitHub 과제 파일을 지정하세요.");
await withProjects(tasks, (projects) => {
  for (const [name, { reference: r }] of projects)
    console.log(name, r.before.join(" "), "→", r.after.join(" "));
});
