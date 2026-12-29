"""Reference recipes as specified in transfer.txt."""

import csv
import json
import keyword
import pathlib
import re
import textwrap
import unicodedata
import urllib.parse

operations = {
    "slug": lambda s: "-".join(re.findall(r"\w+", s.casefold())),
    "initials": lambda s: "".join(w[0].upper() for w in s.split()),
    "safe_name": lambda s: "".join(c if c.isalnum() else "_" for c in s),
    "title_line": lambda s: " ".join(w.capitalize() for w in s.split(" ")),
    "first_token": lambda s: next(iter(re.findall(r"[^\W\d_]+", s)), ""),
    "label": lambda s: s.strip().lower().replace(" ", "_"),
    "sort_key": lambda s: unicodedata.normalize("NFKD", s).casefold(),
    "accentless": lambda s: "".join(
        c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn"
    ),
    "printable": lambda s: "".join(c if c.isprintable() else "?" for c in s),
    "redact": lambda s: re.sub(r"\d+", "#", s),
    "components": lambda s: re.split(r"[^\w]+", s.strip()),
    "key_ok": lambda s: (
        bool(s)
        and s.replace("-", "_").isidentifier()
        and not keyword.iskeyword(s.replace("-", "_"))
    ),
    "starts_upper": lambda s: s[:1].isupper(),
    "digits_only": lambda s: "".join(c for c in s if c.isdigit()),
    "ascii_label": lambda s: (
        unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    ),
    "same_case": lambda s: s.isupper() or s.islower(),
    "code_width": lambda s: sum(
        2 if unicodedata.east_asian_width(c) in ("W", "F") else 1 for c in s
    ),
    "folded_palindrome": lambda s: (lambda t: t == t[::-1])(
        "".join(c for c in s.casefold() if c.isalnum())
    ),
    "line_count": lambda s: len(s.splitlines()),
    "has_space": lambda s: any(c.isspace() for c in s),
    "preview": lambda s: textwrap.shorten(s, width=12, placeholder="..."),
    "paragraph": lambda s: textwrap.fill(s, width=10, break_long_words=False),
    "tabular": lambda s: [line.expandtabs(3).rstrip() for line in s.splitlines()],
    "reverse_words": lambda s: " ".join(s.split()[::-1]),
    "csv_cell": lambda s: (
        next(csv.reader([s]), []) if "\n" not in s and "\r" not in s else []
    ),
    "url_field": lambda s: urllib.parse.quote_plus(s),
    "query_field": lambda s: urllib.parse.unquote_plus(s),
    "path_parts": lambda s: list(pathlib.PurePosixPath(s).parts),
    "extension": lambda s: pathlib.PurePosixPath(s).suffix,
    "numbered": lambda s: [f"{i}: {v}" for i, v in enumerate(s.splitlines(), 1)],
    "quoted": lambda s: json.dumps(s, ensure_ascii=True),
    "suffix": lambda s: s.removesuffix(".txt").rstrip("."),
}
