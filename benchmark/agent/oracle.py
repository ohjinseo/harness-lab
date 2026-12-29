"""Finite input domain and reference outputs. Never execute submitted code here."""

import json
import sys
import unicodedata

methods = {
    k: (k, ())
    for k in "lower upper capitalize casefold swapcase title isalpha isascii isdecimal isdigit isnumeric isalnum isidentifier islower isupper istitle isspace isprintable strip lstrip rstrip split rsplit splitlines expandtabs".split()
}
methods.update({k + "(8)": (k, (8,)) for k in ("center", "ljust", "rjust", "zfill")})
methods.update(
    {
        "partition(':')": ("partition", (":",)),
        "rpartition(':')": ("rpartition", (":",)),
        "splitlines(True)": ("splitlines", (True,)),
        "split(None,1)": ("split", (None, 1)),
        "rsplit(None,1)": ("rsplit", (None, 1)),
        "expandtabs(4)": ("expandtabs", (4,)),
        "count('')": ("count", ("",)),
    }
)
if sys.version_info[:2] != (3, 13):
    sys.exit("Use CPython 3.13 to reproduce the reference corpus.")
points = [chr(i) for i in range(256)]
points += list("ĀİıǅſΣςﬀⅣ①₁½ᵃ中あ한١१२𝟡𐐀😀🚀") + list(
    "\u0301\u200b\ufeff\u2028\u2029\u3000\u2007\u2060"
)
parts = [
    "",
    "a",
    "A",
    "0",
    "1",
    ":",
    "_",
    " ",
    "\t",
    "\n",
    "\r",
    "\r\n",
    " x ",
    "x y z",
    "a:b:c",
    "abc123",
    "-1",
    "abcde",
    "abcdefgh",
    "abcdefghi",
]
inputs = list(
    dict.fromkeys(
        parts
        + points
        + [
            t
            for c in points
            for t in (
                c + "a",
                "X" + c,
                "a" + c + "B",
                c + "0" + c,
                c + " " + c,
                c + "\tX",
                "A" + c + "\nB",
            )
        ]
        + [a + b for a in parts for b in parts]
    )
)
if "--extended" in sys.argv:
    # Category transitions across the entire Unicode scalar range.
    points = set()
    last = None
    for i in range(0x110000):
        if 0xD800 <= i <= 0xDFFF:
            continue
        c = chr(i)
        cat = unicodedata.category(c)
        if cat != last:
            points.update([i, i - 1])
            last = cat
    inputs = list(
        dict.fromkeys(
            inputs
            + [chr(i) for i in sorted(points) if i >= 0 and not 0xD800 <= i <= 0xDFFF]
        )
    )
holdout = "--holdout" in sys.argv
if holdout:
    from holdout import operations, tokens

    methods = operations
    inputs = list(dict.fromkeys(inputs + [a + b for a in tokens for b in tokens]))
if "--transfer" in sys.argv:
    from transfer import operations

    methods = operations
    extra = [
        "hello-world",
        "a,b",
        '"a,b"',
        "a+b",
        "%2B",
        "1.23",
        "class",
        "123456789012",
        "a b c d e f g",
    ]
    inputs = list(
        dict.fromkeys(inputs + [a + b for a in extra + tokens for b in extra + tokens])
    )
if "--replication" in sys.argv:
    from replication import operations

    methods = operations
if "--verified" in sys.argv:
    from tasks import operations

    methods = operations
if "--corpus" in sys.argv:
    from corpus import extract

    inputs = extract(
        sys.argv[sys.argv.index("--corpus") + 1], "--validation" in sys.argv
    )
if "--features" in sys.argv:

    def signals(s):
        return [
            s.lower(),
            s.upper(),
            "".join(c for c in s if c.isalpha()),
            "".join(c for c in s if c.isalnum()),
            "".join(c for c in s if c.isprintable()),
            "".join(c for c in s if c.isspace()),
            "".join(c for c in s if c.isdecimal()),
            unicodedata.normalize("NFKC", s),
            s.isidentifier(),
        ] + (
            ["".join(c for c in s if unicodedata.category(c).startswith("M"))]
            if "--v4" in sys.argv
            else []
        )

    print(json.dumps([signals(s) for s in inputs]))
    sys.exit()
smoke = json.load(sys.stdin)
if set(methods) != set(smoke):
    sys.exit(f"Unexpected methods: {set(methods) ^ set(smoke)}")


def reference(name, values):
    if holdout:
        return [operations[name](s) for s in values]
    method, args = methods[name]
    return [getattr(str, method)(s, *args) for s in values]


print(
    json.dumps(
        dict(
            inputs=inputs,
            expected={k: reference(k, inputs) for k in methods},
            smoke={k: reference(k, v) for k, v in smoke.items()},
        )
    )
)
