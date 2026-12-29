// Follow-up diagnostic, kept separate from the initial agent score.
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { fetchRevision } from "./github.mjs";
import { observe } from "./probe.mjs";
const commits = [
  "efa4be6096c1f9b77d9d27d6132f6220c43b4e31",
  "5f3ca133e040210b6ea80c350a1d61d9da02e722",
  "10745038c12c6f98e0079b3f28365f28bf74f8e2",
];
const makeProbe = (includePrerelease, prerelease) => `(()=>{
 const opts={includePrerelease:${includePrerelease}}
 const data={}
 for(const major of [0,1,2,10])for(const minor of [0,1,5])for(const patch of [0,1,9])for(const suffix of ${JSON.stringify(prerelease ? ["-0", "-alpha", "-beta.2", "-rc.10"] : [""])}){
 const v=major+'.'+minor+'.'+patch+suffix
 const next=major+'.'+minor+'.'+(patch+1)
 const ranges={exact:v,caret:'^'+v,tilde:'~'+v,lower:'>='+v,upper:'<='+v,interval:'>='+v+' <'+next,exclusion:'>'+v,next:'^'+next,wildcard:'*'}
 for(const [kind,range] of Object.entries(ranges)){
 const cell=data[kind]??={total:0,differences:0}
 cell.total++
 const actual=f.subset(v,range,opts),expected=f.satisfies(v,range,opts)
 if(actual!==expected){
 cell.differences++
 cell.first??={v,range,subset:actual,satisfies:expected}
 }
 }
 }
 return data
})()`;
const results = [];
for (const sha of commits) {
  const dir = await mkdtemp(join(tmpdir(), "hlab-contract-"));
  try {
    await fetchRevision(dir, "npm/node-semver", sha);
    for (const prerelease of [false, true])
      for (const includePrerelease of [false, true]) {
        const r = await observe(dir, makeProbe(includePrerelease, prerelease));
        assert.equal(r.status, "value");
        const cells = Object.values(r.value);
        const total = cells.reduce((s, v) => s + v.total, 0);
        const differences = cells.reduce((s, v) => s + v.differences, 0);
        console.log(sha.slice(0, 8), prerelease ? "pre" : "stable", {
          includePrerelease,
          total,
          differences,
        });
        results.push({
          sha,
          prerelease,
          includePrerelease,
          total,
          differences,
          groups: r.value,
        });
      }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const file = "benchmark/semver/invariant.json";
if (process.argv[2] === "--record")
  await writeFile(file, JSON.stringify(results, null, 2) + "\n", {
    flag: "wx",
  });
else assert.deepEqual(results, JSON.parse(await readFile(file)));
