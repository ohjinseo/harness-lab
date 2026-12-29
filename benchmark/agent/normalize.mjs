// Reduce a reported mismatch to built-in string normalization, without submitted code.
import { execFileSync } from "node:child_process";
import { getQuickJS } from "quickjs-emscripten";

if (
  process.env.npm_node_execpath &&
  process.env.npm_node_execpath !== process.execPath
) {
  const { npm_node_execpath, ...env } = process.env;
  execFileSync(npm_node_execpath, [process.argv[1]], { stdio: "inherit", env });
  process.exit(0);
}
const inputs = ["\u1100\u1175\u11a7", "\ua7f1", "\u1100\u1175", "A"];
const python = JSON.parse(
  execFileSync(
    process.env.PYTHON || "python3",
    [
      "-c",
      "import json,sys,unicodedata as u; print(json.dumps({'version':u.unidata_version,'out':[u.normalize('NFKC',s) for s in json.load(sys.stdin)]}))",
    ],
    { input: JSON.stringify(inputs) },
  ),
);
const engine = await getQuickJS();
const points = (s) =>
  [...s]
    .map(
      (c) =>
        "U+" + c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0"),
    )
    .join(" ");
console.log(
  "NFKC · CPython Unicode " +
    python.version +
    " · Node Unicode " +
    process.versions.unicode,
);
console.table(
  inputs.map((s, i) => {
    const js = engine.evalCode(JSON.stringify(s) + '.normalize("NFKC")');
    return {
      input: points(s),
      CPython: points(python.out[i]),
      QuickJS: points(js),
      Node: points(s.normalize("NFKC")),
    };
  }),
);
