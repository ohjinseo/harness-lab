"""Draw candidate indexes only. No examples, source, or ground truth enter this process."""

import json
import sys
import hypothesis
from hypothesis import Phase, given, seed, settings, strategies as st

if hypothesis.__version__ != "6.179.0":
    raise SystemExit("Use hypothesis==6.179.0")
sizes, count, budget = json.load(sys.stdin)
assert len(sizes) >= budget
out = []


@seed(317)
@settings(database=None, max_examples=count, phases=[Phase.generate], deadline=None)
@given(order=st.permutations(tuple(range(len(sizes)))), data=st.data())
def sample(order, data):
    out.append([[g, data.draw(st.integers(0, sizes[g] - 1))] for g in order[:budget]])


sample()
if len(out) != count:
    raise ValueError("Insufficient distinct draws")
print(json.dumps(out))
