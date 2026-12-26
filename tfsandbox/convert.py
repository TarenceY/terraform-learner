"""Terraform's type rules, as far as they change a value CloudVane reads.

* `apply_type` turns a value into its variable's declared type, all the way
  down: `map(string)` makes `{ a = 1 }` into `{ a = "1" }`.
* `unify` turns several values into one common type, which Terraform does to
  the two results of a conditional: with `"a"`, a `1` becomes `"1"`.

This matters because `==` looks at the type as well: `1 == "1"` is false.

Terraform tells a list (one item type) from a tuple (written out in square
brackets), and a map from an object. A plain Python list or dict here is a
tuple or an object; `TypedList` and `TypedMap` are the ones with one item type.
"""

from __future__ import annotations

import re
from typing import Any

from .expr import Mistake, Ref, Unsupported, _eval, _Parser, show

_NUMBER = re.compile(r"-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?")
_WORDS = {"string": "text", "number": "a number", "bool": "true or false"}
_MIXED = "the two results of a conditional (? :) have types that don't mix"


class TypedList(list):
    """A `list(…)` or a `set(…)`. `kind` is "string", "number", "bool", or
    None when the items aren't single values."""

    def __init__(self, items: Any = (), kind: str | None = None):
        super().__init__(items)
        self.kind = kind


class TypedMap(dict):
    """A `map(…)`; `kind` as in TypedList."""

    def __init__(self, items: Any = (), kind: str | None = None):
        super().__init__(items)
        self.kind = kind


def whole(value: float) -> int | float:
    """A float with no fraction as an int, while that is exact."""
    return int(value) if value.is_integer() and abs(value) < 2 ** 53 else value


def read_number(text: str) -> int | float | None:
    """Text as a number, if Terraform would read it as one."""
    if not _NUMBER.fullmatch(text):
        return None
    return int(text) if text.lstrip("-").isdigit() else whole(float(text))


def kind_of(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, Ref):
        return "unknown" if value.attr else "string"  # an id is text; another setting could be anything
    if isinstance(value, bool):
        return "bool"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        return "string"
    return "list" if isinstance(value, list) else "map"


def as_kind(value: Any, kind: str | None, label: str) -> Any:
    """A single value as text, a number or a bool."""
    have = kind_of(value)
    if kind is None or have in ("null", "unknown", kind):
        return value
    if kind == "string" and have in ("number", "bool"):
        return show(value)
    if kind == "number" and have == "string" and isinstance(value, str):
        number = read_number(value)
        if number is not None:
            return number
    if kind == "bool" and value in ("true", "false"):
        return value == "true"
    raise Mistake(f"{label} is {show(value)}, which isn't {_WORDS[kind]}")


# ---------------------------------------------------------- one common type
def _common(kinds: set[str]) -> str | None:
    kinds = kinds - {"null"}
    if "string" in kinds:
        return "string"
    if len(kinds) > 1:
        if "unknown" in kinds:
            raise Unsupported("a conditional (? :) between a value and another resource's setting")
        raise Mistake(_MIXED)
    return next(iter(kinds - {"unknown"}), None)


def unify(values: list[Any], kinds: set[str] = frozenset()) -> tuple[list[Any], str | None]:
    """`values` in one common type, and that type's kind (None when they
    aren't single values). `kinds` are types that take part without a value."""
    live = [v for v in values if v is not None]
    have = {kind_of(v) for v in live} | set(kinds)
    if not have & {"list", "map"}:
        kind = _common(have)
        return [as_kind(v, kind, "the result") for v in values], kind
    if len(have) > 1:
        raise Mistake(_MIXED)
    typed = TypedList if have == {"list"} else TypedMap
    parts = [list(v) if typed is TypedList else list(v.values()) for v in live]
    keys = [range(len(v)) if typed is TypedList else sorted(v) for v in live]
    if not any(isinstance(v, typed) for v in live) and all(list(k) == list(keys[0]) for k in keys):
        # The same shape: each place gets its own common type.
        columns = {k: unify([v[k] for v in live])[0] for k in keys[0]}
        done = [
            [columns[k][n] for k in keys[0]] if typed is TypedList else {k: columns[k][n] for k in v}
            for n, v in enumerate(live)
        ]
    else:
        given = {v.kind for v in live if isinstance(v, typed) and v.kind}
        flat, kind = unify([item for part in parts for item in part], given)
        items = iter(flat)
        done = [
            typed([next(items) for _ in v], kind) if typed is TypedList
            else typed([(k, next(items)) for k in v], kind)
            for v in live
        ]
    rest = iter(done)
    return [None if v is None else next(rest) for v in values], None


# ------------------------------------------------------------ declared types
def read_type(declared: Any) -> Any:
    """A variable's `type`, as python-hcl2 gives it: "any", "string", "number",
    "bool", or a tuple such as ("list", "string")."""
    if declared is None:
        return "any"
    text = str(declared)
    if text.startswith("${") and text.endswith("}"):
        text = text[2:-1]
    parser = _Parser(text.strip('"'))
    type_ = _type(parser)
    if parser.peek()[0] is not None:
        raise Unsupported(f"the type {text}")
    return type_


def _type(p: _Parser) -> Any:
    _, name = p.take()
    if name in ("any", "string", "number", "bool"):
        return name
    if name in ("list", "map", "set") and not p.is_op("("):
        return (name, "any")  # the old short way of writing it
    if name not in ("list", "map", "set", "tuple", "object"):
        raise Unsupported(f"the type {p.text}")
    p.expect("(")
    if name == "tuple":
        inner: Any = []
        p.expect("[")
        while not p.is_op("]"):
            inner.append(_type(p))
            if p.is_op(","):
                p.take()
        p.expect("]")
    elif name == "object":
        inner = {}
        p.expect("{")
        while not p.is_op("}"):
            key = p.take()[1]
            p.expect(":" if p.is_op(":") else "=")
            inner[key] = _attribute(p)
            if p.is_op(","):
                p.take()
        p.expect("}")
    else:
        inner = _type(p)
    p.expect(")")
    return (name, inner)


def _attribute(p: _Parser) -> tuple[Any, bool, Any]:
    """One setting of an `object`: its type, whether it's optional, and the
    default as a parsed expression."""
    if p.peek() != ("ident", "optional"):
        return _type(p), False, None
    p.take()
    p.expect("(")
    type_, default = _type(p), None
    if p.is_op(","):
        p.take()
        default = p.expr()
    p.expect(")")
    return type_, True, default


def apply_type(value: Any, type_: Any, label: str) -> Any:
    """`value` in the declared type, or a Mistake naming `label`."""
    if value is None or type_ == "any" or isinstance(value, Ref):
        return value
    if isinstance(type_, str):
        return as_kind(value, type_, label)
    name, inner = type_
    wants = dict if name in ("map", "object") else list
    if not isinstance(value, wants):
        raise Mistake(f"{label} is {show(value)}, which isn't {'an object' if name == 'object' else f'a {name}'}")
    if name == "tuple":
        if len(value) != len(inner):
            raise Mistake(f"{label} has {len(value)} items, but its type takes {len(inner)}")
        return [apply_type(v, t, f"{label}[{i}]") for i, (v, t) in enumerate(zip(value, inner))]
    if name == "object":
        out = {}
        for key, (t, optional, default) in inner.items():
            if value.get(key) is None and default is not None:
                from .unfold import _EMPTY  # unfold imports this module

                out[key] = apply_type(_eval(default, _EMPTY), t, f"{label}.{key}")
            elif key in value:
                out[key] = apply_type(value[key], t, f"{label}.{key}")
            elif optional:
                out[key] = None
            else:
                raise Mistake(f'{label} has no "{key}", which its type asks for')
        return out
    keys = list(value) if name == "map" else range(len(value))
    items = [apply_type(value[k], inner, f"{label}[{show(k)}]") for k in keys]
    kind = inner if isinstance(inner, str) and inner in _WORDS else None
    if kind is None:
        try:
            items, kind = unify(items)
        except Mistake:
            raise Mistake(f"the items of {label} have types that don't mix") from None
    if name == "map":
        return TypedMap(zip(keys, items), kind)
    if name == "set":
        items = [v for i, v in enumerate(items) if v not in items[:i]]
    return TypedList(items, kind)
