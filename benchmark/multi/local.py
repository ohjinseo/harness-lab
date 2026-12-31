"""Local Mac skill conditions, evaluated on the same vanilla TodoMVC page."""

import sys
from concurrent.futures import ThreadPoolExecutor

from cases import ROOT, load, sha
from live import DESIGN, skill, trial

MODELS = ["gpt-6.3-astra", "gpt-6.2-sol"]


def task():
    directory = ROOT / ".corpus/famous/sources"
    text = """Style the supplied TodoMVC page as a polished dark task manager. Return only standalone CSS, no HTML edits, JS, explanation, remote resources, URLs, or imports. There is no other CSS. Real rows are generated from the template. Support narrow devices (320px) through desktop, long unbroken titles, English and German translations, and enlarged text. Keep header, count and controls visible and unclipped. Keep all controls usable without hover, at least 24x24 CSS px including checkboxes, filter links, delete button and clear button. Delete is empty and needs a visible CSS icon. Avoid overlap. Use at least 16px on entry. Show keyboard focus on entry and filters. Keep selected filter distinct.\n"""
    for f in ["todo.html", "template.js"]:
        raw = (directory / f).read_text()
        assert sha(raw) == load(ROOT / "benchmark/famous/sources.json")[f]["sha256"]
        text += raw
    return text


if __name__ == "__main__":
    if "--live" not in sys.argv:
        sys.exit("Use --live to spend model quota")
    assert len({sha(skill(a)) for a in DESIGN}) == len(DESIGN)
    with ThreadPoolExecutor(3) as pool:
        list(
            pool.map(
                trial,
                [
                    (m, a, "css", task())
                    for i in range(len(DESIGN))
                    for m, a in zip(MODELS, [DESIGN[i], DESIGN[-i - 1]], strict=True)
                ],
            )
        )
