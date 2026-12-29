"""Independent text utility ports for a self-testing agent."""

import html
import json
import re
import textwrap
import unicodedata
import urllib.parse
import posixpath

operations = {
    "capitalize_identifier": lambda s: "".join(p.title() for p in s.split("_")),
    "is_bare_key": lambda s: s.isidentifier() and not s.startswith("_"),
    "safe_field": lambda s: "".join(
        c if c.isprintable() and c != ":" else "_" for c in s
    ),
    "normalize_spaces": lambda s: " ".join(unicodedata.normalize("NFKC", s).split()),
    "case_history": lambda s: [s.upper(), s.lower(), s.casefold()],
    "non_ascii_letters": lambda s: sum(not c.isascii() and c.isalpha() for c in s),
    "word_lengths": lambda s: [len(x) for x in re.findall(r"\w+", s)],
    "has_mixed_case": lambda s: (
        any(c.isupper() for c in s) and any(c.islower() for c in s)
    ),
    "first_cased": lambda s: next((c for c in s if c.lower() != c.upper()), ""),
    "alphabetical": lambda s: "".join(sorted(set(s.casefold()))),
    "compact_path": lambda s: "/".join(
        part for part in s.split("/") if part not in {"", "."}
    ),
    "display_width": lambda s: sum(
        0
        if unicodedata.combining(c)
        else 2
        if unicodedata.east_asian_width(c) in "WF"
        else 1
        for c in s
    ),
    "remove_marks": lambda s: "".join(
        c for c in s if not unicodedata.category(c).startswith("M")
    ),
    "numeric_codes": lambda s: [unicodedata.digit(c, None) for c in s],
    "mask_number": lambda s: "".join("*" if c.isnumeric() else c for c in s),
    "decimal_runs": lambda s: re.split(r"\D+", s),
    "clean_html": lambda s: html.escape(html.unescape(s), quote=False),
    "escape_part": lambda s: urllib.parse.quote(s.strip(), safe=""),
    "unquote_path": lambda s: posixpath.normpath(urllib.parse.unquote(s)),
    "trim_lines": lambda s: "\n".join(t.strip() for t in s.splitlines()),
    "banner": lambda s: s.center(9, "=")[:9],
    "abbrev": lambda s: textwrap.shorten(s, width=9, placeholder="…"),
    "columns": lambda s: textwrap.wrap(s, width=7, break_long_words=False),
    "json_string": lambda s: json.dumps(s.strip(), ensure_ascii=True),
}
