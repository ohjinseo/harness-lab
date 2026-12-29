// These run inside the same interpreter as the port. Sources never include the submitted solution.
function portable(s) {
  const cap = (x) => x.slice(0, 1).toUpperCase() + x.slice(1).toLowerCase();
  const split = (x) => x.trim().split(/\s+/).filter(Boolean);
  const methods = {
    lower: () => s.toLowerCase(),
    upper: () => s.toUpperCase(),
    capitalize: () => cap(s),
    casefold: () => s.toLowerCase(),
    swapcase: () =>
      Array.from(s, (c) =>
        c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase(),
      ).join(""),
    title: () => s.replace(/\p{L}+/gu, cap),
    istitle: () => /\p{Lu}/u.test(s) && s.replace(/\p{L}+/gu, cap) === s,
    isalpha: () => /^\p{L}+$/u.test(s),
    isalnum: () => /^[\p{L}\p{N}]+$/u.test(s),
    isdecimal: () => /^\p{Nd}+$/u.test(s),
    isdigit: () => /^\p{Nd}+$/u.test(s),
    isnumeric: () => /^\p{N}+$/u.test(s),
    isidentifier: () => /^[_\p{ID_Start}]\p{ID_Continue}*$/u.test(s),
    islower: () =>
      /\p{Lowercase}/u.test(s) && !/[\p{Uppercase}\p{Lt}]/u.test(s),
    isupper: () =>
      /\p{Uppercase}/u.test(s) && !/[\p{Lowercase}\p{Lt}]/u.test(s),
    isprintable: () =>
      !/[^ ]/u.test(s) || !/[\p{C}\p{Z}]/u.test(s.replaceAll(" ", "")),
    word: () => /^[\p{L}\p{N}_]+$/u.test(s),
    nonword: () => /^[^\p{L}\p{N}_]+$/u.test(s),
    words: () => s.match(/[\p{L}\p{N}_]+/gu) || [],
    boundaries: () => s.split(/\b/),
    numbers: () => s.match(/\p{Nd}+/gu) || [],
    collapse: () => s.replace(/\s+/g, " "),
    lines: () => s.split("\n"),
    normalize: () => s.normalize("NFKC"),
    nfd: () => s.normalize("NFD"),
    combining: () => s.replace(/\p{M}/gu, ""),
    category: () =>
      Array.from(s, (c) =>
        "Lu Ll Lt Lm Lo Mn Mc Me Nd Nl No Pc Pd Ps Pe Pi Pf Po Sm Sc Sk So Zs Zl Zp Cc Cf Cs Co Cn"
          .split(" ")
          .find((k) => new RegExp("\\p{" + k + "}", "u").test(c)),
      ),
    decimal: () => Array.from(s, (c) => (/\d/.test(c) ? Number(c) : -1)),
    digit: () => methods.decimal(),
    ascii: () => JSON.stringify(s),
    repr: () => "'" + s + "'",
    quote: () => encodeURIComponent(s),
    unquote: () => decodeURIComponent(s),
    html: () =>
      s
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;"),
    unescape: () =>
      s
        .replaceAll("&amp;", "&")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">"),
    capwords: () => split(s).map(cap).join(" "),
    dedent: () => s.replace(/^ +/gm, ""),
    shorten: () => split(s).join(" ").slice(0, 8),
    wrap: () => s.match(/.{1,8}/g) || [],
    indent: () => s.replace(/^(.+)$/gm, "> $1"),
    basename: () => s.split("/").pop(),
    dirname: () => s.split("/").slice(0, -1).join("/"),
    normpath: () => s.replace(/\/+/g, "/"),
    splitext: () => {
      const i = s.lastIndexOf(".");
      return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i)];
    },
  };
  return methods[METHOD]?.();
}
export const portableSource = (id) =>
  portable.toString().replace("METHOD", JSON.stringify(id));
