"""A small expression evaluator for the text python-hcl2 hands back.

python-hcl2 8.2.0 gives expressions as text: ``"${var.x}"`` for a bare
expression and ``'"...${var.x}..."'`` for a quoted string with a template
inside. `evaluate()` turns that into plain Python values, with `Ref`s where a
value points at another resource.

It understands a deliberate subset: literals, strings with templates, lists
and objects, traversals (``var.x``, ``local.x``, ``module.m.o`` and
``<type>.<name>[.<attr>]``, with `[index]` on values), number arithmetic,
comparisons, logic, conditionals and seven functions. Everything else raises
`Unsupported` naming the construct, rather than guessing. Terraform's type
rules are in convert.py.
"""

from __future__ import annotations

import ipaddress
import math
import re
from dataclasses import dataclass
from typing import Any, Protocol


class Unsupported(Exception):
    """An expression this evaluator refuses; `.what` names the construct.

    `.fatal` says that Terraform stops on it wherever it is written, even in
    the branch of a conditional that isn't chosen: an undeclared name, say."""

    fatal = False

    def __init__(self, what: str, fatal: bool = False):
        super().__init__(what)
        self.what = what
        self.fatal = fatal or self.fatal


class DataSource(Unsupported):
    """A reference to a declared `data` block. CloudVane never looks data up,
    so the value is unknown; cosmetic attributes drop it, others refuse."""

    def __init__(self, address: str):
        super().__init__(f"a data source ({address})")
        self.address = address


class Undeclared(Unsupported):
    """A reference to something that isn't declared. `.what` is the rest of
    the sentence ("data.x.y, which isn't declared in ..."). Cosmetic
    attributes must not swallow it."""

    fatal = True


class Mistake(Unsupported):
    """Something Terraform itself would reject (an index out of range, a
    missing key, a division by zero, a bad count). `.what` is a whole clause;
    the message reads `"<attr>" on <address>: <what>.` Cosmetic attributes
    must not swallow it."""


@dataclass(frozen=True)
class Ref:
    """A reference to a resource. `attr` is "" for identity (id, arn)."""

    address: str
    attr: str


def show(value: Any) -> str:
    """`value` as HCL would write it, for messages."""
    if isinstance(value, Ref):
        return "a resource reference"
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, list):
        return "a list"
    return "an object"


class _Missing:
    def __repr__(self) -> str:
        return "MISSING"


MISSING = _Missing()


class Scope(Protocol):
    def var(self, name: str) -> Any: ...
    def local(self, name: str) -> Any: ...
    def module_output(self, module: str, name: str) -> Any: ...
    def resource(self, type_: str, name: str) -> str | None: ...
    def data(self, type_: str, name: str) -> None: ...
    def count_of(self, type_: str, name: str) -> int | None: ...
    # Optional: `declared(type_, name)` and `module_display()`, used to tell a
    # resource that isn't declared from one that has no count.
    # Also optional: `var_or_null(name)`, a variable whose null may be read, and
    # `var_kind(name)`: "string", "number", "bool", "any" or None (another type).
    def count_index(self) -> int: ...


_TOKEN = re.compile(r"""
    (?P<ws>\s+)
  | (?P<num>\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)
  | (?P<ident>[A-Za-z_][A-Za-z0-9_-]*)
  | (?P<op>\.\.\.|==|!=|<=|>=|&&|\|\||=>|[-+*/%<>!?:.,=()\[\]{}])
""", re.X)

_MAX_DEPTH = 64

# How tightly each operator binds, as in HCL.
_BINDS = {"||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, ">": 4, "<=": 4, ">=": 4,
          "+": 5, "-": 5, "*": 6, "/": 6, "%": 6}
_OPERATORS = {*_BINDS, "!"}
_IDENTITY_ATTRS = frozenset({"id", "arn"})
_FUNCTIONS = {"cidrsubnet", "concat", "length", "lookup", "merge", "slice", "tostring"}


def _tokenize(text: str) -> list[tuple[str, Any]]:
    tokens: list[tuple[str, Any]] = []
    i = 0
    while i < len(text):
        if text[i] == '"':
            end = _string_end(text, i)
            tokens.append(("str", text[i + 1:end]))
            i = end + 1
            continue
        m = _TOKEN.match(text, i)
        if not m:
            raise Unsupported(f"the expression {text}")
        i = m.end()
        kind = m.lastgroup
        if kind == "ws":
            continue
        tokens.append((kind, m.group()))
    return tokens


def _string_end(text: str, start: int) -> int:
    """Index of the quote that closes the string opening at `start`."""
    i = start + 1
    while i < len(text):
        c = text[i]
        if c == "\\":
            i += 2
        elif c == "$" and text.startswith("$${", i):
            i += 3
        elif c == "%" and text.startswith("%%{", i):
            i += 3
        elif c == "$" and text.startswith("${", i):
            i = _interp_end(text, i + 2) + 1
        elif c == '"':
            return i
        else:
            i += 1
    raise Unsupported(f"the expression {text}")


def _interp_end(text: str, i: int) -> int:
    """Index of the `}` closing an interpolation whose body starts at `i`."""
    depth = 1
    while i < len(text):
        c = text[i]
        if c == '"':
            i = _string_end(text, i)
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    raise Unsupported(f"the expression {text}")


# ---------------------------------------------------------------- parsing

class _Parser:
    def __init__(self, text: str):
        self.text = text
        self.toks = _tokenize(text)
        self.i = 0
        self.depth = 0

    def peek(self, offset: int = 0):
        j = self.i + offset
        return self.toks[j] if j < len(self.toks) else (None, None)

    def take(self):
        tok = self.peek()
        self.i += 1
        return tok

    def is_op(self, value: str, offset: int = 0) -> bool:
        return self.peek(offset) == ("op", value)

    def expect(self, value: str) -> None:
        if not self.is_op(value):
            raise Unsupported(f"the expression {self.text}")
        self.i += 1

    def parse(self):
        node = self.expr()
        if self.peek()[0] is not None:
            self.refuse()
        return node

    def refuse(self):
        raise Unsupported(f"the expression {self.text}")

    def expr(self):
        self.depth += 1
        if self.depth > _MAX_DEPTH:
            raise Unsupported("an expression nested too deeply")
        try:
            node = self.binary(1)
            if not self.is_op("?"):
                return node
            self.i += 1
            yes = self.expr()
            self.expect(":")
            return ("cond", node, yes, self.expr())
        finally:
            self.depth -= 1

    def binary(self, least: int):
        """Operators that bind at least as tightly as `least`."""
        node = self.unary()
        while self.peek()[0] == "op" and _BINDS.get(self.peek()[1], 0) >= least:
            op = self.take()[1]
            node = ("bin", op, node, self.binary(_BINDS[op] + 1))
        return node

    def unary(self):
        for op, kind in (("-", "neg"), ("!", "not")):
            if self.is_op(op):
                self.i += 1
                return (kind, self.unary())
        return self.primary()

    def primary(self):
        kind, value = self.take()
        if kind == "num":
            return ("lit", _whole(float(value)) if re.search(r"[.eE]", value) else int(value))
        if kind == "str":
            return _template(value)
        if kind == "op":
            if value == "[":
                return self.list_()
            if value == "{":
                return self.object_()
            if value == "(":
                node = self.expr()
                self.expect(")")
                return node
            if value in _OPERATORS:
                raise Unsupported(f"an operator ({value})")
        if kind == "ident":
            return self.ident(value)
        raise Unsupported(f"the expression {self.text}")

    def list_(self):
        if self.peek() == ("ident", "for"):
            raise Unsupported("a for expression")
        items = []
        while not self.is_op("]"):
            items.append(self.expr())
            if self.is_op(","):
                self.i += 1
            elif not self.is_op("]"):
                self.refuse()
        self.expect("]")
        return ("list", items)

    def object_(self):
        if self.peek() == ("ident", "for"):
            raise Unsupported("a for expression")
        pairs = []
        while not self.is_op("}"):
            kind, key = self.take()
            if kind == "str":
                key = _plain_string(key)
            elif kind == "num":
                key = str(key)
            elif kind != "ident":
                raise Unsupported(f"the expression {self.text}")
            if not (self.is_op("=") or self.is_op(":")):
                raise Unsupported(f"the expression {self.text}")
            self.i += 1
            pairs.append((key, self.expr()))
            if self.is_op(","):
                self.i += 1
        self.expect("}")
        return ("obj", pairs)

    def ident(self, name: str):
        if self.is_op("("):
            if name not in _FUNCTIONS:
                raise Unsupported(f"the function {name}()")
            self.i += 1
            args = []
            while not self.is_op(")"):
                args.append(self.expr())
                if self.is_op(","):
                    self.i += 1
                elif not self.is_op(")"):
                    self.refuse()
            self.expect(")")
            if (name == "length" and len(args) == 1 and args[0][0] == "res"
                    and not args[0][3]):
                return ("count_of", args[0][1], args[0][2])
            return ("call", name, args)
        if name in ("true", "false", "null"):
            return ("lit", {"true": True, "false": False, "null": None}[name])
        if name == "count":
            if self.is_op(".") and self.peek(1) == ("ident", "index"):
                self.i += 2
                return ("count_index",)
            raise Unsupported("the reference count" + (
                f".{self.peek(1)[1]}" if self.is_op(".") and self.peek(1)[0] == "ident" else ""))
        parts = [name]
        steps: list[tuple[str, Any]] = []   # once an index is seen, the rest
        is_data = name == "data"
        is_res = "_" in name and name not in ("var", "local", "module", "data")
        # how many leading names a value reference needs before it may be indexed
        need = {"var": 2, "local": 2, "module": 3}.get(name)
        if is_res:
            need = 2
        while True:
            if self.is_op("."):
                kind, value = self.peek(1)
                if kind == "op" and value == "*":
                    if is_res and len(parts) >= 2:
                        steps.append(("splat",))
                        self.i += 2
                        continue
                    raise Unsupported("a splat expression (.*)")
                if kind not in ("ident", "num"):
                    raise Unsupported(f"the expression {self.text}")
                if steps or (is_res and len(parts) >= 2):
                    steps.append(("attr", value))
                else:
                    parts.append(value)
                self.i += 2
            elif self.is_op("["):
                if self.is_op("*", 1):
                    if is_res and len(parts) >= 2 and self.is_op("]", 2):
                        steps.append(("splat",))
                        self.i += 3
                        continue
                    raise Unsupported("a splat expression ([*])")
                if is_data and len(parts) >= 3:
                    self.skip_index()
                elif need is not None and len(parts) >= need:
                    self.i += 1
                    steps.append(("idx", self.expr()))
                    self.expect("]")
                else:
                    raise Unsupported("an index expression ([ ])")
            else:
                break
        return self.traversal(parts, steps)

    def skip_index(self) -> None:
        """Step over `[ ... ]` without evaluating it (an index on a data
        reference; the whole value is unknown either way)."""
        depth = 0
        while True:
            kind, value = self.take()
            if kind is None:
                raise Unsupported(f"the expression {self.text}")
            if kind == "op" and value == "[":
                depth += 1
            elif kind == "op" and value == "]":
                depth -= 1
                if depth == 0:
                    return

    def traversal(self, parts: list[str], steps: list[tuple[str, Any]]):
        head = parts[0]
        if head == "var" and len(parts) >= 2:
            return ("var", parts[1], [("attr", p) for p in parts[2:]] + steps)
        if head == "local" and len(parts) >= 2:
            return ("local", parts[1], [("attr", p) for p in parts[2:]] + steps)
        if head == "module" and len(parts) >= 3:
            return ("module", parts[1], parts[2], [("attr", p) for p in parts[3:]] + steps)
        if head == "data":
            if len(parts) >= 3:
                return ("data", parts[1], parts[2])
            raise Unsupported("a data source")
        if "_" in head and len(parts) == 2:
            rest = steps[1:] if steps and steps[0][0] in ("idx", "splat") else steps
            if len(rest) > 1 or (rest and rest[0][0] != "attr"):
                if all(k == "attr" for k, _ in rest):
                    attrs = [v for k, v in steps if k == "attr"]
                    raise Unsupported(f"a nested attribute ({'.'.join(parts + attrs)})")
                raise Unsupported("an index expression ([ ])")
            return ("res", head, parts[1], steps)
        raise Unsupported(f"the reference {'.'.join(parts)}")


def _plain_string(inner: str) -> str:
    return (inner.replace('\\"', '"').replace("\\\\", "\\")
            .replace("$${", "${").replace("%%{", "%{"))


def _template(inner: str):
    """Parse the inside of a quoted string into literal and `${}` parts."""
    parts: list[Any] = []
    buf: list[str] = []
    i = 0
    while i < len(inner):
        c = inner[i]
        if c == "\\" and i + 1 < len(inner) and inner[i + 1] in '"\\':
            buf.append(inner[i + 1])
            i += 2
        elif inner.startswith("$${", i):
            buf.append("${")
            i += 3
        elif inner.startswith("%%{", i):
            buf.append("%{")
            i += 3
        elif inner.startswith("%{", i):
            raise Unsupported("a template directive (%{ })")
        elif inner.startswith("${", i):
            end = _interp_end(inner, i + 2)
            if buf:
                parts.append("".join(buf))
                buf = []
            parts.append(_Parser(inner[i + 2:end]).parse())
            i = end + 1
        else:
            buf.append(c)
            i += 1
    if buf or not parts:
        parts.append("".join(buf))
    if len(parts) == 1 and isinstance(parts[0], str):
        return ("lit", parts[0])
    return ("tmpl", parts)


# ------------------------------------------------------------- evaluation

def _text(value: Any, where: str) -> str:
    if isinstance(value, Ref):
        raise Unsupported(f"a resource reference inside {where}")
    if value is None:
        raise Unsupported(f"null inside {where}")
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, (int, float, str)):
        return str(value)
    raise Unsupported(f"a list or object inside {where}")


def _eval(node, scope: Scope):
    kind = node[0]
    if kind == "lit":
        return node[1]
    if kind == "neg":
        value = _eval(node[1], scope)
        if not _is_number(value):
            raise Unsupported("an operator (-) on something that isn't a number")
        return -value
    if kind == "not":
        return not _truth(_eval(node[1], scope), "the value after !")
    if kind == "bin":
        op = node[1]
        if op in ("&&", "||"):
            return _logic(op, node[2], node[3], scope)
        if op in ("==", "!="):
            same = _same(op, _eval_nullable(node[2], scope), _eval_nullable(node[3], scope))
            return same if op == "==" else not same
        a, b = _eval(node[2], scope), _eval(node[3], scope)
        return _order(op, a, b) if op in _ORDER else _arith(op, a, b)
    if kind == "cond":
        return _conditional(node, scope)
    if kind == "tmpl":
        parts = node[1]
        if len(parts) == 1:
            return _eval(parts[0], scope)
        return "".join(p if isinstance(p, str) else _text(_eval(p, scope), "a string")
                       for p in parts)
    if kind == "list":
        return [_eval(n, scope) for n in node[1]]
    if kind == "obj":
        return {k: _eval(n, scope) for k, n in node[1]}
    if kind == "var":
        value = _elsewhere(lambda: scope.var(node[1]))
        if value is MISSING:
            raise Unsupported(f"a variable ({node[1]}) with no value", fatal=True)
        return _walk(value, node[2], f"var.{node[1]}", scope)
    if kind == "local":
        return _walk(_elsewhere(lambda: scope.local(node[1])), node[2], f"local.{node[1]}", scope)
    if kind == "module":
        return _walk(_elsewhere(lambda: scope.module_output(node[1], node[2])), node[3],
                     f"module.{node[1]}.{node[2]}", scope)
    if kind == "count_index":
        return scope.count_index()
    if kind == "count_of":
        return _count_of(node[1], node[2], scope)
    if kind == "res":
        return _resource(node[1], node[2], node[3], scope)
    if kind == "data":
        scope.data(node[1], node[2])
        raise Unsupported("a data source")  # a scope's data() always raises
    if kind == "call":
        return _call(node[1], [_eval(a, scope) for a in node[2]])
    raise Unsupported("an expression")


def _whole(value: float) -> int | float:
    from .convert import whole   # convert imports this module

    return whole(value)


def _elsewhere(read):
    """A value that is worked out somewhere else (a local, say). Terraform
    works those out whether or not they're used, so a mistake there counts."""
    try:
        return read()
    except Mistake as e:
        e.fatal = True
        raise


def _eval_nullable(node, scope: Scope):
    """`_eval`, for the places where a null variable is fine as it is."""
    read = getattr(scope, "var_or_null", None)
    if node[0] == "var" and not node[2] and read is not None:
        return _elsewhere(lambda: read(node[1]))
    return _eval(node, scope)


def _name(ref: Ref) -> str:
    return f"{ref.address}.{ref.attr or 'id'}"


def _truth(value: Any, what: str) -> bool:
    if isinstance(value, Ref):
        raise Unsupported(f"a condition on {_name(value)}")
    if value in ("true", "false"):
        return value == "true"
    if not isinstance(value, bool):
        raise Mistake(f"{what} isn't true or false ({show(value)})")
    return value


def _skipped(node, scope: Scope) -> tuple[Any, Unsupported | None]:
    """The value of a part whose result isn't used, or why it has none.
    What Terraform refuses even there is raised."""
    try:
        return _eval_nullable(node, scope), None
    except Unsupported as e:
        if e.fatal:
            raise
        return None, e


def _logic(op: str, left, right, scope: Scope) -> bool:
    side = f"one side of {op}"
    first = _truth(_eval(left, scope), side)
    if first == (op == "&&"):
        return _truth(_eval(right, scope), side)
    value, failed = _skipped(right, scope)
    if failed is None and not isinstance(value, Ref):
        _truth(value, side)
    return first


def _conditional(node, scope: Scope) -> Any:
    from .convert import kind_of, unify

    _, condition, yes, no = node
    chosen, other = (yes, no) if _truth(_eval(condition, scope), "the condition") else (no, yes)
    unused, failed = _skipped(other, scope)
    value = _eval_nullable(chosen, scope)
    if value is None:
        return None
    if unused is not None and "unknown" not in (kind_of(value), kind_of(unused)):
        return unify([value, unused])[0][0]
    # The other branch's type isn't plain to see.
    if _keeps_its_type(value):
        return value
    if failed is not None:
        if isinstance(failed, Mistake) and other[0] in ("var", "local", "module", "res"):
            return value   # an index or a key that isn't there has no type
        raise failed
    if unused is not None:
        raise Unsupported(f"a conditional (? :) between a value and {_name(unused)}")
    kind = _null_kind(other, scope)
    if kind is None:
        raise Unsupported("a conditional (? :) whose other result is a null of a type it cannot tell")
    return unify([value], set() if kind == "any" else {kind})[0][0]


def _keeps_its_type(value: Any) -> bool:
    """Whether `value` stays as it is whatever the other branch's type: text
    does, but a number next to text becomes text."""
    if isinstance(value, list):
        return all(_keeps_its_type(v) for v in value)
    if isinstance(value, dict):
        return all(_keeps_its_type(v) for v in value.values())
    return value is None or isinstance(value, (str, Ref))


def _null_kind(node, scope: Scope) -> str | None:
    """The type of a part that came out null: "any" when it has none."""
    if node[0] == "lit":
        return "any"
    if node[0] == "var" and not node[2] and hasattr(scope, "var_kind"):
        return scope.var_kind(node[1])
    return None


def _same(op: str, a: Any, b: Any) -> bool:
    """`==`: the same type and the same value."""
    for value in (a, b):
        if isinstance(value, Ref):
            raise Unsupported(f"a comparison ({op}) with {_name(value)}")
    if a is None or b is None:
        return a is b
    if isinstance(a, (list, dict)) or isinstance(b, (list, dict)):
        raise Unsupported(f"a comparison ({op}) of lists or objects")
    if _is_number(a) and _is_number(b):
        _far_enough(op, a, b)
        return a == b
    return type(a) is type(b) and a == b


_ORDER = {"<": lambda a, b: a < b, ">": lambda a, b: a > b, "<=": lambda a, b: a <= b, ">=": lambda a, b: a >= b}


def _order(op: str, a: Any, b: Any) -> bool:
    from .convert import read_number

    numbers = []
    for value in (a, b):
        if isinstance(value, Ref):
            raise Unsupported(f"a comparison ({op}) with {_name(value)}")
        number = value if _is_number(value) else read_number(value) if isinstance(value, str) else None
        if number is None:
            raise Mistake(f"one side of {op} isn't a number ({show(value)})")
        numbers.append(number)
    _far_enough(op, *numbers)
    return _ORDER[op](*numbers)


def _far_enough(op: str, a: int | float, b: int | float) -> None:
    """Terraform keeps far more digits than Python does, so two fractions that
    come out nearly the same may or may not be equal there."""
    if (isinstance(a, float) or isinstance(b, float)) and math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-12):
        raise Unsupported(f"a comparison ({op}) of fractions too close to call")


def _drawn(type_: str) -> bool:
    from .hcl import SUPPORTED_TYPES   # hcl imports this module

    return type_ in SUPPORTED_TYPES


def _must_be_declared(type_: str, name: str, scope: Scope) -> None:
    declared = getattr(scope, "declared", None)
    if declared is not None and not declared(type_, name):
        raise Undeclared(f"{type_}.{name}, which isn't declared in {scope.module_display()}")
    uses = getattr(scope, "uses_for_each", None)
    if uses is not None and uses(type_, name):
        raise Unsupported(f"for_each on {type_}.{name}")


def _count_of(type_: str, name: str, scope: Scope) -> int:
    """`length(<resource>)`: how many copies a counted resource has."""
    if scope.resource(type_, name) is None:
        raise Unsupported(f"a reference to {type_}.{name}, which is not in this module")
    _must_be_declared(type_, name, scope)
    if not _drawn(type_):
        raise Unsupported(f"{type_}.{name}, which CloudVane doesn't draw")
    n = scope.count_of(type_, name)
    if n is None:
        raise Mistake(f"length() of {type_}.{name}, which has no count", fatal=True)
    return n


def _resource(type_: str, name: str, steps: list[tuple[str, Any]], scope: Scope):
    address = scope.resource(type_, name)
    if address is None:
        raise Unsupported(f"a reference to {type_}.{name}, which is not in this module")
    _must_be_declared(type_, name, scope)
    first = steps[0] if steps else None
    rest = steps[1:] if first and first[0] in ("idx", "splat") else steps
    attr = rest[0][1] if rest else ""
    attr = "" if attr in _IDENTITY_ATTRS else attr
    here = f"{type_}.{name}"
    if not _drawn(type_):
        # Its count isn't worked out; an index is taken as written.
        if first and first[0] == "splat":
            raise Unsupported(f"{here}, which CloudVane doesn't draw")
        if first and first[0] == "idx":
            k = _as_whole(_eval(first[1], scope), "the index")
            return Ref(f"{address}[{k}]", attr)
        return Ref(address, attr)
    n = scope.count_of(type_, name)
    if n is None:
        if first and first[0] == "splat":
            return [Ref(address, attr)]
        if first and first[0] == "idx":
            raise Mistake(f"{here}[…], but {here} has no count", fatal=True)
        return Ref(address, attr)
    if first and first[0] == "idx":
        k = _as_whole(_eval(first[1], scope), "the index")
        if not 0 <= k < n:
            raise Mistake(f"index {k} on {here}, which has {n} copies (out of range)")
        return Ref(f"{address}[{k}]", attr)
    if first and first[0] == "splat":
        return [Ref(f"{address}[{i}]", attr) for i in range(n)]
    raise Mistake(f"{here} has count, so pick a copy: {here}[0], or all of them with {here}[*]", fatal=True)


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _as_whole(value: Any, what: str) -> int:
    """`value` as an int, if it is a whole number (an int, or a float with no
    fraction); anything else is refused."""
    if isinstance(value, str):
        try:
            value = float(value.strip())
        except ValueError:
            raise Mistake(f"{what} isn't a number ({show(value)})") from None
    if isinstance(value, bool) or not isinstance(value, (int, float)) \
            or (isinstance(value, float) and not value.is_integer()):
        raise Mistake(f"{what} isn't a whole number ({show(value)})")
    return int(value)


def _arith(op: str, a: Any, b: Any):
    if not (_is_number(a) and _is_number(b)):
        raise Unsupported(f"an operator ({op}) on something that isn't a number")
    if op == "+":
        return a + b
    if op == "-":
        return a - b
    if op == "*":
        return a * b
    if b == 0:
        raise Mistake(f"division by zero (the operator {op})")
    if op == "/":
        return a // b if isinstance(a, int) and isinstance(b, int) and a % b == 0 else a / b
    if isinstance(a, int) and isinstance(b, int):
        r = abs(a) % abs(b)       # the sign follows the left side, as in Terraform
        return -r if a < 0 else r
    return math.fmod(a, b)


def _walk(value: Any, steps: list[tuple[str, Any]], label: str, scope: Scope):
    for kind, step in steps:
        if kind == "attr":
            if not isinstance(value, dict) or step not in value:
                raise Unsupported(f"an attribute ({label}.{step}) that is not there")
            value = value[step]
            label = f"{label}.{step}"
            continue
        key = _eval(step, scope)
        if isinstance(value, list):
            i = _as_whole(key, "the index")
            if not 0 <= i < len(value):
                raise Mistake(f"index {i} on {label}, which has {len(value)} items (out of range)")
            value = value[i]
            label = f"{label}[{i}]"
        elif isinstance(value, dict):
            if not isinstance(key, str):
                raise Unsupported(f"a map key on {label} that isn't a string ({show(key)})")
            if key not in value:
                raise Mistake(f'the key "{key}" on {label} isn\'t there')
            value = value[key]
            label = f'{label}["{key}"]'
        else:
            raise Unsupported(f"an index on {label}, which isn't a list or a map")
    return value


def _call(name: str, args: list[Any]):
    from .convert import TypedList, TypedMap, as_kind, unify

    where = f"{name}()"
    for a in args:
        if isinstance(a, Ref) and name in ("cidrsubnet", "lookup", "tostring"):
            raise Unsupported(f"a resource reference inside {where}")
    if name == "cidrsubnet":
        return _cidrsubnet(args, where)
    if name == "length":
        if len(args) != 1 or not isinstance(args[0], (list, dict, str)):
            raise Unsupported("length() of something it cannot read")
        return len(args[0])
    if name == "slice":
        if len(args) != 3 or not isinstance(args[0], list):
            raise Unsupported("slice() of something that is not a list")
        start = _as_whole(args[1], "slice() with a start")
        end = _as_whole(args[2], "slice() with an end")
        if not 0 <= start <= end <= len(args[0]):
            raise Unsupported(f"slice() with a range ({start} to {end}) outside a list of {len(args[0])} items")
        out = args[0][start:end]
        return TypedList(out, args[0].kind) if isinstance(args[0], TypedList) else out
    if name == "concat":
        out: list[Any] = []
        for a in args:
            if not isinstance(a, list):
                raise Unsupported("concat() of something that is not a list")
            out.extend(a)
        if args and all(isinstance(a, TypedList) for a in args):
            items, kind = unify(out, {a.kind for a in args if a.kind})
            return TypedList(items, kind)
        return out
    if name == "merge":
        out_map: dict[str, Any] = {}
        for a in args:
            if not isinstance(a, dict):
                raise Unsupported("merge() of something that is not a map")
            out_map.update(a)
        if args and all(isinstance(a, TypedMap) and a.kind == args[0].kind for a in args):
            return TypedMap(out_map, args[0].kind)
        return out_map
    if name == "lookup":
        if len(args) not in (2, 3) or not isinstance(args[0], dict) or not isinstance(args[1], str):
            raise Unsupported("lookup() with arguments it cannot read")
        if args[1] in args[0]:
            return args[0][args[1]]
        if len(args) == 3:
            kind = args[0].kind if isinstance(args[0], TypedMap) else None
            return as_kind(args[2], kind, "the default of lookup()")
        raise Unsupported(f"lookup() of a key ({args[1]}) that is not there")
    if name == "tostring":
        if len(args) != 1:
            raise Unsupported("tostring() with the wrong number of arguments")
        return None if args[0] is None else _text(args[0], where)
    raise Unsupported(f"the function {name}()")


def _cidrsubnet(args: list[Any], where: str) -> str:
    if len(args) != 3:
        raise Unsupported("cidrsubnet() with the wrong number of arguments")
    prefix, newbits, netnum = args
    if (not isinstance(prefix, str) or isinstance(newbits, bool) or isinstance(netnum, bool)
            or not isinstance(newbits, int) or not isinstance(netnum, int)):
        raise Unsupported("cidrsubnet() with arguments it cannot read")
    try:
        net = ipaddress.ip_network(prefix, strict=False)
    except ValueError:
        raise Unsupported(f"cidrsubnet() of a bad prefix ({prefix})") from None
    if net.version != 4:
        raise Unsupported("cidrsubnet() on an IPv6 prefix")
    new_len = net.prefixlen + newbits
    if newbits < 0 or new_len > 32 or netnum < 0 or netnum >= 2 ** newbits:
        raise Unsupported("cidrsubnet() with arguments out of range")
    base = int(net.network_address) + (netnum << (32 - new_len))
    return f"{ipaddress.ip_address(base)}/{new_len}"


def _is_quoted(s: str) -> bool:
    return len(s) >= 2 and s[0] == '"' and s[-1] == '"'


def _guarded(run):
    try:
        return run()
    except RecursionError:
        raise Unsupported("an expression nested too deeply") from None


def evaluate(raw: Any, scope: Scope, nullable: bool = False) -> Any:
    """Turn a python-hcl2 value into plain Python, with `Ref`s inside. A null
    variable is refused, unless `nullable` and it is the whole value."""
    if isinstance(raw, dict):
        return {(k[1:-1] if _is_quoted(k) else k): evaluate(v, scope)
                for k, v in raw.items() if k != "__is_block__"}
    if isinstance(raw, list):
        return [evaluate(v, scope) for v in raw]
    if isinstance(raw, str):
        if _is_quoted(raw):
            return _guarded(lambda: _eval(_template(raw[1:-1]), scope))
        if raw.startswith("${") and raw.endswith("}"):
            read = _eval_nullable if nullable else _eval
            return _guarded(lambda: read(_Parser(raw[2:-1]).parse(), scope))
        return raw
    if isinstance(raw, float):
        return _whole(raw)
    return raw
