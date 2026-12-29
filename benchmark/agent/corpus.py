"""Extract verified CPython string literals without executing test modules."""

import ast
import hashlib
import json
from pathlib import Path
import sys
import urllib.request

BASE = "https://raw.githubusercontent.com/python/cpython/v3.13.13/Lib/test/"


def manifest():
    return json.loads(Path(__file__).with_name("cpython-files.json").read_text())


def read(directory, name, digest, download=False):
    path = Path(directory, name)
    if path.is_file():
        data = path.read_bytes()
    elif download:
        with urllib.request.urlopen(
            BASE + name.replace("__", "/"), timeout=30
        ) as response:
            data = response.read()
    else:
        raise FileNotFoundError(
            f"Missing CPython input {name}. Run corpus.py with --fetch."
        )
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected CPython source for {name}")
    if download and not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return data


def literals(directory, files):
    values = set()
    for name, digest in files.items():
        tree = ast.parse(read(directory, name, digest))
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                s = node.value
                if 0 < len(s) <= 80 and all(
                    c.isprintable() or c in "\r\t\n" for c in s
                ):
                    values.add(s)
    return values


def extract(directory, fresh=False):
    files = manifest()
    original = literals(directory, files["development"])
    if not fresh:
        return sorted(original)
    return sorted(literals(directory, files["validation"]) - original)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("directory")
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    for suite in manifest().values():
        for name, digest in suite.items():
            read(args.directory, name, digest, args.fetch)
    print("Verified CPython files", file=sys.stderr)
