import collections
import hashlib
import json
import random
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BASE = ROOT / ".corpus/multi"


def sha(x):
    return hashlib.sha256(x.encode()).hexdigest()


def load(p):
    return json.loads(p.read_text())


def build():
    data = {t["instance_id"]: t for t in load(ROOT / ".corpus/hard/data.json")}
    old = {row["id"] for row in load(ROOT / "benchmark/hard/results.json").values()}
    pools = collections.defaultdict(list)
    for d in sorted((ROOT / ".corpus/patchdiff/data/tool_results").iterdir()):
        results = load(d / "results.json")
        for p in map(json.loads, (d / "all_preds.jsonl").read_text().splitlines()):
            k = p["instance_id"]
            t = data[k]
            patch = p["model_patch"] or ""
            if (
                k in old
                or k in results["no_logs"] + results["no_generation"]
                or not 130 < len(patch) < 3500
                or len(t["problem_statement"]) > 2500
            ):
                continue
            if not patch.startswith("diff --git") or re.search(
                r"^diff --git a/(?:test|[^ ]*/tests?/|reproduce|script|debug)",
                patch,
                re.MULTILINE,
            ):
                continue
            label = k in results["resolved"]
            pools[t["repo"], label].append(
                (len(patch) + len(t["problem_statement"]), k, d.name, patch)
            )
    selected = []
    used = set()
    for round_id in range(3):
        for repo in sorted({k[0] for k in pools}):
            for y in (False, True):
                pool = sorted(pools[repo, y])
                for size, k, origin, patch in pool:
                    if k in used:
                        continue
                    used.add(k)
                    selected.append(
                        {
                            "id": sha(patch)[:10],
                            "issue": k,
                            "source": origin,
                            "repo": repo,
                            "label": y,
                            "text": data[k]["problem_statement"],
                            "patch": patch,
                            "round": round_id,
                        }
                    )
                    break
    random.Random(7153).shuffle(selected)
    return selected


if __name__ == "__main__":
    out = build()
    print(collections.Counter((x["round"], x["label"]) for x in out))
    print(collections.Counter(x["repo"] for x in out))
    print(sum(len(x["text"]) + len(x["patch"]) for x in out))
