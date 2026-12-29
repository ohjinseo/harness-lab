"""Behavioral requirements independent of the upstream regression test."""

import json
from django.db.models import Expression, Q, Value


class Container(Expression):
    def __init__(self, *children):
        super().__init__()
        self.children = list(children)

    def get_source_expressions(self):
        return self.children

    def set_source_expressions(self, children):
        self.children = children


class Lazy(Container):
    def __bool__(self):
        raise AssertionError("unexpected evaluation")


def replace(x):
    return Container(x).replace_expressions({"unused": Value(1)}).children[0]


def check(fn):
    try:
        return bool(fn())
    except Exception:
        return False


def direct(value):
    old = Value(42)
    return old.replace_expressions({old: value}) is value


print(
    json.dumps(
        {
            "empty_q": check(lambda: replace(Q()) == Q()),
            "none": check(lambda: replace(None) is None),
            "nonempty_q": check(lambda: replace(Q(pk=4)) == Q(pk=4)),
            "lazy_child": check(lambda: isinstance(replace(Lazy()), Lazy)),
            "falsey_replacement": check(lambda: direct(Q())),
            "lazy_replacement": check(lambda: direct(Lazy())),
            "normal_replacement": check(lambda: direct(Value(123))),
            "nested": check(
                lambda: replace(Container(Q(), None)).children == [Q(), None]
            ),
        }
    )
)
