// The profile is fixed. Never interpolate paths or candidate text into its DSL.
import { realpathSync } from "node:fs";
import { dirname } from "node:path";

export function offlineNode(cwd, args, writable = false) {
  if (process.platform !== "darwin")
    throw Error("macos-offline requires macOS");
  const root = realpathSync(cwd);
  if (root === "/") throw Error("A separate trial directory is required");
  const node = realpathSync(process.execPath);
  const params = ["-D", "NODE=" + node, "-D", "WORK=" + root];
  const parents = [];
  for (let p = dirname(root); p !== "/"; p = dirname(p)) {
    const name = "P" + parents.length;
    params.push("-D", name + "=" + p);
    parents.push('(literal (param "' + name + '"))');
  }
  const profile = `(version 1)
    (deny default)
    (allow process-exec (literal (param "NODE")))
    (allow file-read* (literal (param "NODE")) (subpath (param "WORK"))
      (subpath "/usr/lib") (subpath "/System/Library")
      (literal "/") (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/null"))
    (allow sysctl-read)
    ${parents.length ? "(allow file-read-metadata " + parents.join(" ") + ")" : ""}
    ${writable ? '(allow file-write-data file-write-create (subpath (param "WORK")))' : ""}`;
  return ["/usr/bin/sandbox-exec", ...params, "-p", profile, node, ...args];
}
