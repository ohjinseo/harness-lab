import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  rm,
  readFile,
  writeFile,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { offlineNode } from "../experiment/offline.mjs";
import { execute } from "../experiment/process.mjs";
import { observe } from "../experiment/probe.mjs";
import { compare, validate } from "../experiment/runner.mjs";

const mac = { skip: process.platform !== "darwin" };
const fixture = async (ctx) => {
  const dir = await mkdtemp(join(tmpdir(), "hl-offline-"));
  ctx.after(() => rm(dir, { recursive: true, force: true }));
  const work = join(dir, 'candidate "quoted"');
  await mkdir(work);
  await writeFile(join(work, "index.js"), "module.exports=42");
  await writeFile(join(dir, "private"), "held out");
  await symlink(join(dir, "private"), join(work, "alias"));
  return work;
};
const tasks = JSON.parse(
  await readFile(new URL("../examples/tasks.json", import.meta.url)),
);
const config = {
  arms: ["A", "B"].map((name) => ({
    name,
    instructions: name,
    command: ["node", "-e", "process.exit(0)"],
  })),
  timeoutMs: 4000,
  repeats: 1,
  isolation: "macos-offline",
};
test("an unknown isolation policy never falls back to host execution", () => {
  assert.throws(
    () => validate({ ...config, isolation: "offline-ish" }, tasks),
    /Unknown isolation/,
  );
  if (process.platform !== "darwin")
    assert.throws(() => validate(config, tasks), /requires macOS/);
});
test(
  "offline rejects unconfined commands before preparing any work",
  mac,
  () => {
    for (const unsupported of [
      { setup: ["npm", "ci"] },
      { runner: "native" },
      { tests: [{ tap: {} }] },
    ])
      assert.throws(
        () => validate(config, [{ ...tasks[0], ...unsupported }]),
        /rejects/,
      );
    for (const command of [
      ["sh", "-c", "true"],
      ["node", "-e", "x", "more"],
      ["node", "script.js"],
    ])
      assert.throws(
        () =>
          validate(
            { ...config, arms: config.arms.map((a) => ({ ...a, command })) },
            tasks,
          ),
        /only node/,
      );
  },
);
test(
  "the macOS profile alone limits files, child processes and loopback traffic",
  mac,
  async (ctx) => {
    const dir = await fixture(ctx);
    let contacts = 0;
    const server = createServer((socket) => {
      contacts++;
      socket.destroy();
    });
    await new Promise((ok, fail) =>
      server.once("error", fail).listen(0, "127.0.0.1", ok),
    );
    ctx.after(() => server.close());
    for (const writable of [false, true]) {
      const [app, ...args] = offlineNode(
        dir,
        [
          "--input-type=module",
          "-e",
          `
 import fs from "node:fs";
 import {spawnSync} from "node:child_process";
 import net from "node:net";
 const status=fn=>{try{fn();return "allowed"}catch(e){return e.code}};
 const result={
   read:fs.readFileSync("index.js","utf8"),
   sibling:status(()=>fs.readFileSync("../private")),
   link:status(()=>fs.readFileSync("alias")),
   outside:status(()=>fs.writeFileSync("../private","changed")),
   local:status(()=>fs.writeFileSync("index.js","module.exports=42")),
   child:spawnSync("/usr/bin/true").error?.code,
   network:await new Promise(resolve=>net.connect(${server.address().port},"127.0.0.1").on("connect",()=>resolve("allowed")).on("error",e=>resolve(e.code)))
 };
 console.log(JSON.stringify(result))
 `,
        ],
        writable,
      );
      const { stdout } = await promisify(execFile)(app, args, {
        cwd: dir,
        env: {},
        timeout: 5000,
      });
      const r = JSON.parse(stdout);
      assert.equal(r.read, "module.exports=42");
      assert.equal(r.local, writable ? "allowed" : "EPERM");
      for (const k of ["sibling", "link", "outside", "child", "network"])
        assert.match(r[k], /^(EPERM|EACCES)$/, k);
    }
    assert.equal(contacts, 0);
    assert.equal(await readFile(join(dir, "../private"), "utf8"), "held out");
  },
);
test(
  "offline editor gets prompt, bounded execution and no inherited sentinel",
  mac,
  async (ctx) => {
    const work = await fixture(ctx);
    const key = "HL_TEST_ONLY_" + process.pid;
    process.env[key] = "not-for-trial";
    try {
      const cmd = [
        "node",
        "-e",
        `const fs=require("node:fs");if(process.env["${key}"]||process.env.HOME||process.env.PATH)process.exit(4);fs.writeFileSync("index.js",fs.readFileSync(0))`,
      ];
      const result = await execute(
        cmd,
        work,
        "module.exports=123",
        4000,
        "macos-offline",
      );
      assert.equal(result.error, null);
      assert.equal((await observe(work, "m.default")).value, 123);
      assert.equal(
        (
          await execute(
            ["node", "-e", "while(true){}"],
            work,
            "",
            200,
            "macos-offline",
          )
        ).error,
        "timeout",
      );
    } finally {
      delete process.env[key];
    }
  },
);
test("offline comparison can submit and grade normal code", mac, async () => {
  const arms = config.arms.map((a) => ({
    ...a,
    command: [
      "node",
      "-e",
      `require('node:fs').writeFileSync('solution.js','function solve(x){return Math.ceil(x.count/x.pageSize)}')`,
    ],
  }));
  const r = await compare({ ...config, arms }, tasks.slice(0, 1));
  assert.equal(r.isolation, "macos-offline");
  assert.equal(r.summary.a.solved, 1);
  assert.equal(r.summary.b.solved, 1);
});
test("a misspelled CLI isolation switch cannot start the trusted command", async (ctx) => {
  const work = await fixture(ctx);
  const file = join(work, "config.json");
  const marker = join(work, "not-started");
  const dest = join(work, "out.json");
  await writeFile(
    file,
    JSON.stringify({
      ...config,
      isolation: undefined,
      arms: config.arms.map((a) => ({
        ...a,
        command: [
          "node",
          "-e",
          `require("fs").writeFileSync(${JSON.stringify(marker)},"ran")`,
        ],
      })),
    }),
  );
  await assert.rejects(
    promisify(execFile)(process.execPath, [
      "--experimental-strip-types",
      "experiment/run.mjs",
      file,
      "examples/tasks.json",
      dest,
      "--macos-ofline",
    ]),
    /npm run compare/,
  );
  for (const path of [marker, dest])
    await assert.rejects(readFile(path), { code: "ENOENT" });
});
