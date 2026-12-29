import html
import posixpath
import re
import string
import textwrap
import unicodedata
import urllib.parse

operations = {
    "word": lambda s: bool(re.fullmatch(r"\w+", s)),
    "nonword": lambda s: bool(re.fullmatch(r"\W+", s)),
    "words": lambda s: re.findall(r"\w+", s),
    "boundaries": lambda s: re.split(r"\b", s),
    "numbers": lambda s: re.findall(r"\d+", s),
    "collapse": lambda s: re.sub(r"\s+", " ", s),
    "lines": lambda s: s.split("\n"),
    "normalize": lambda s: unicodedata.normalize("NFKC", s),
    "nfd": lambda s: unicodedata.normalize("NFD", s),
    "combining": lambda s: "".join(c for c in s if not unicodedata.combining(c)),
    "category": lambda s: [unicodedata.category(c) for c in s],
    "decimal": lambda s: [unicodedata.decimal(c, -1) for c in s],
    "digit": lambda s: [unicodedata.digit(c, -1) for c in s],
    "ascii": ascii,
    "repr": repr,
    "quote": urllib.parse.quote,
    "unquote": urllib.parse.unquote,
    "html": html.escape,
    "unescape": html.unescape,
    "capwords": string.capwords,
    "dedent": textwrap.dedent,
    "shorten": lambda s: textwrap.shorten(s, width=8),
    "wrap": lambda s: textwrap.wrap(s, width=8),
    "indent": lambda s: textwrap.indent(s, "> "),
    "basename": posixpath.basename,
    "dirname": posixpath.dirname,
    "normpath": posixpath.normpath,
    "splitext": posixpath.splitext,
}
tokens = [
    "/",
    "//",
    ".",
    "..",
    ".txt",
    "a",
    " ",
    "\n",
    "\t",
    "%",
    "%20",
    "%ff",
    "&",
    "&amp;",
    "&#32;",
    "&lt;",
    "x-y",
    "-----",
    "12345678",
    "a  b",
    "A\n  B",
]
