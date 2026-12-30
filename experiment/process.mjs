import { offlineNode } from "./offline.mjs";
import { realpathSync } from "node:fs";
import { spawn } from "node:child_process";
export function usage(output) {
  let tokens = null;
  for (const line of output.split("\n")) {
    try {
      const event = JSON.parse(line);
      if (event.type === "turn.completed") {
        const u = event.usage;
        const n = u.input_tokens + u.output_tokens;
        if (Number.isSafeInteger(n) && n >= 0) tokens = (tokens ?? 0) + n;
      } else if (
        event.type === "usage" &&
        Number.isSafeInteger(event.tokens) &&
        event.tokens >= 0
      )
        tokens = event.tokens;
    } catch {}
  }
  return tokens;
}
export function execute(command, cwd, prompt, timeout, isolation) {
  if (isolation !== undefined && isolation !== "macos-offline")
    throw Error("Unknown isolation policy");
  const offline = isolation === "macos-offline";
  if (offline) {
    if (
      !["node", process.execPath].includes(command[0]) ||
      command.length !== 3 ||
      command[1] !== "-e"
    )
      throw Error("macos-offline accepts only node -e scripts");
    const root = realpathSync(cwd);
    command = offlineNode(
      root,
      [
        "--permission",
        "--allow-fs-read=" + root,
        "--allow-fs-write=" + root,
        "--max-old-space-size=128",
        "-e",
        command[2],
      ],
      true,
    );
  }
  return new Promise((resolve) => {
    const [program, ...args] = command;
    const env = offline
      ? { TZ: "UTC", LANG: "en_US.UTF-8", PWD: realpathSync(cwd) }
      : { ...process.env, PWD: cwd };
    for (const key of Object.keys(env))
      if (/^npm_/i.test(key) || ["INIT_CWD", "OLDPWD"].includes(key))
        delete env[key];
    const child = spawn(program, args, {
      cwd,
      env,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "ignore"],
    });
    let output = "",
      error = null;
    function stop(reason) {
      if (error) return;
      error = reason;
      try {
        if (process.platform === "win32") child.kill("SIGKILL");
        else process.kill(-child.pid, "SIGKILL");
      } catch {}
    }
    const timer = setTimeout(() => stop("timeout"), timeout);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      if (output.length + chunk.length > 4_000_000) stop("output-limit");
      else output += chunk;
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
    child.on("error", (e) => {
      error = e.code || "spawn";
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        error: error ?? (code === 0 ? null : "exit " + code),
        tokens: usage(output),
      });
    });
  });
}
