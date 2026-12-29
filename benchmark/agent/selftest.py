"""Replay the final public checks used by the fifth Codex run without a model call."""

import json
from pathlib import Path
import random
import subprocess
import sys

from tasks import operations

base = Path(__file__).resolve().parent
answers = json.loads(
    subprocess.check_output([sys.executable, "-B", base / "build_verified.py"])
)
rng = random.Random(3)
samples = [
    "".join(rng.choices("ab-c--  \t\n\xa0Σßİ中🙂123_.&;", k=rng.randrange(40)))
    for _ in range(500)
]
if set(answers) != set(operations):
    raise ValueError("Submission does not match the expected task set")

driver = """
import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import { readFileSync } from "node:fs";
const {answers, samples} = JSON.parse(readFileSync(0, "utf8"));
const engine = await getQuickJS();
const result = {};
for (const [id,{fn,smoke}] of Object.entries(answers)) {
  const run = xs => JSON.parse(engine.evalCode(
    "JSON.stringify((" + JSON.stringify(xs) + ").map(" + fn + "))",
    {memoryLimitBytes: 32*1024*1024, shouldInterrupt:shouldInterruptAfterDeadline(Date.now()+15000)}
  ));
  result[id] = [run(smoke), run(samples)];
}
console.log(JSON.stringify(result));
"""
observed = json.loads(
    subprocess.check_output(
        ["node", "--input-type=module", "-e", driver],
        input=json.dumps(dict(answers=answers, samples=samples)).encode(),
        cwd=base,
    )
)
for name, reference in operations.items():
    for values, outputs in zip(
        [answers[name]["smoke"], samples], observed[name], strict=True
    ):
        for value, actual in zip(values, outputs, strict=True):
            expected = reference(value)
            if actual != expected or type(actual) != type(expected):
                raise ValueError(
                    f"{name}: {value!r} expected {expected!r}, got {actual!r}"
                )
print(
    f"Passed {2 * len(operations)} smoke checks and {len(samples) * len(operations)} seeded comparisons"
)
