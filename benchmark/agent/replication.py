"""Reference recipes as specified in replication.txt."""

import html
import json
import pathlib
import posixpath
import re
import textwrap
import unicodedata
import urllib.parse

operations = {
    "header": lambda s: "-".join(w.title() for w in s.split("-")),
    "search": lambda s: re.sub(r"\W+", "", unicodedata.normalize("NFC", s)).lower(),
    "last_word": lambda s: (re.findall(r"\w+", s) or [""])[-1],
    "token_offsets": lambda s: [m.start() for m in re.finditer(r"\b", s)],
    "screaming": lambda s: "_".join(re.findall(r"[A-Za-z0-9]+", s)).upper(),
    "sort_letters": lambda s: "".join(sorted(c for c in s if c.isalpha())),
    "kebab": lambda s: re.sub(r"(?<!^)(?=[A-Z])", "-", s).lower(),
    "visible": lambda s: sum(c.isprintable() and not c.isspace() for c in s),
    "base_letters": lambda s: "".join(
        c
        for c in unicodedata.normalize("NFKD", s)
        if not unicodedata.category(c).startswith("M")
    ),
    "key": lambda s: unicodedata.normalize("NFKC", s).strip().casefold(),
    "acronym": lambda s: "".join(c for c in s if c.isupper()),
    "digit_sum": lambda s: sum(unicodedata.digit(c, 0) for c in s),
    "field": lambda s: s.rsplit(":", 1)[-1].strip(),
    "padded": lambda s: s.expandtabs(2).center(11, "."),
    "clip": lambda s: textwrap.shorten(s, width=10, placeholder=".."),
    "indented": lambda s: textwrap.indent(textwrap.dedent(s), "  "),
    "chunks": lambda s: textwrap.wrap(s, width=6, break_on_hyphens=False),
    "file_stem": lambda s: pathlib.PurePosixPath(s).stem,
    "parent_dir": lambda s: str(pathlib.PurePosixPath(s).parent),
    "path_clean": lambda s: posixpath.normpath("/" + s).lstrip("/"),
    "encoded": lambda s: urllib.parse.quote(s, safe="-_."),
    "entity": lambda s: html.unescape(s).strip(),
    "literal": lambda s: json.dumps(s, ensure_ascii=False),
    "one_line": lambda s: " ".join(
        line.strip() for line in s.splitlines() if line.strip()
    ),
}
