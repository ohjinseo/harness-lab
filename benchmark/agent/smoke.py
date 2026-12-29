"""Public smoke checks. The main corpus is intentionally absent."""

import json
import subprocess
import sys
from pathlib import Path
from tasks import operations

answers = json.loads(Path("answers.json").read_text())
assert answers.keys() == operations.keys(), set(answers) ^ set(operations)
for task in answers.values():
    assert len(task["smoke"]) == len(set(task["smoke"])) == 2
    assert all(isinstance(x, str) and len(x) <= 256 for x in task["smoke"])
    assert isinstance(task["fn"], str)
js = """
import {getQuickJS,shouldInterruptAfterDeadline} from 'quickjs-emscripten';
import fs from 'node:fs';
const q=await getQuickJS();
const answers=JSON.parse(fs.readFileSync('answers.json'));
const result={};
for(const [k,{fn,smoke}] of Object.entries(answers)){
  try{
    result[k]=JSON.parse(q.evalCode('const f=('+fn+');JSON.stringify('+JSON.stringify(smoke)+'.map(x=>f(x)))',{memoryLimitBytes:32*1024*1024,shouldInterrupt:shouldInterruptAfterDeadline(Date.now()+2000)}));
  }catch(e){result[k]=String(e)}
}
console.log(JSON.stringify(result));
"""
actual = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", js]))
failed = 0
for name, func in operations.items():
    expected = [func(x) for x in answers[name]["smoke"]]
    if expected != actual[name]:
        failed += 1
        print(name, "expected", repr(expected), "got", repr(actual[name]))
print(f"{len(operations) - failed}/{len(operations)} functions pass")
sys.exit(int(failed > 0))
