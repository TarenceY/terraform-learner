"""A small expression evaluator for the text python-hcl2 hands back.

python-hcl2 8.2.0 gives expressions as text: ``"${var.x}"`` for a bare
expression and ``'"...${var.x}..."'`` for a quoted string with a template
inside. `evaluate()` turns that into plain Python values, with `Ref`s where a
value points at another resource.

It understands a deliberate subset: literals, strings with templates, lists
and objects, traversals (``var.x``, ``local.x``, ``module.m.o`` and
``<type>.<name>[.<attr>]``) and five functions. Everything else raises
`Unsupported` naming the construct, rather than guessing.
"""

from __future__ import annotations

import ipaddress
import re
from dataclasses import dataclass
from typing import Any, Protocol


class Unsupported(Exception):
    """An expression this evaluator refuses; `.what` names the construct."""

    def __init__(self, what: str):
        super().__init__(what)
        self.what = what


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


@dataclass(frozen=True)
class Ref:
    """A reference to a resource. `attr` is "" for identity (id, arn)."""

    address: str
    attr: str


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


_TOKEN = re.compile(r"""
    (?P<ws>\s+)
  | (?P<num>\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)
  | (?P<ident>[A-Za-z_][A-Za-z0-9_-]*)
  | (?P<op>\.\.\.|==|!=|<=|>=|&&|\|\||=>|[-+*/%<>!?:.,=()\[\]{}])
""", re.X)

_OPERATORS = {"+", "-", "*", "/", "%", "==", "!=", "<", ">", "<=", ">=", "&&", "||", "!"}
_IDENTITY_ATTRS = frozenset({"id", "arn"})
_FUNCTIONS = {"cidrsubnet", "concat", "lookup", "merge", "tostring"}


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
        try:
            node = self.expr()
            kind, value = self.peek()
            if kind is not None:
                self.refuse_after(value)
        except Unsupported as e:
            # A conditional is often met first as an operator (`==`) or a
            # parenthesis; name it for what it is.
            if (e.what.startswith(("an operator", "a parenthesised"))
                    and ("op", "?") in self.toks):
                raise Unsupported("a conditional (? :)") from None
            raise
        return node

    def refuse_after(self, value: str):
        if value == "?":
            raise Unsupported("a conditional (? :)")
        if value in _OPERATORS:
            raise Unsupported(f"an operator ({value})")
        raise Unsupported(f"the expression {self.text}")

    def expr(self):
        node = self.primary()
        kind, value = self.peek()
        if kind == "op" and (value == "?" or value in _OPERATORS):
            self.refuse_after(value)
        return node

    def primary(self):
        kind, value = self.take()
        if kind == "num":
            return ("lit", float(value) if re.search(r"[.eE]", value) else int(value))
        if kind == "str":
            return _template(value)
        if kind == "op":
            if value == "[":
                return self.list_()
            if value == "{":
                return self.object_()
            if value == "-" and self.peek()[0] == "num":
                return ("neg", self.primary())
            if value in _OPERATORS:
                raise Unsupported(f"an operator ({value})")
            if value == "(":
                raise Unsupported("a parenthesised expression")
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
                self.refuse_after(self.peek()[1])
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
                    self.refuse_after(self.peek()[1])
            self.expect(")")
            return ("call", name, args)
        if name in ("true", "false", "null"):
            return ("lit", {"true": True, "false": False, "null": None}[name])
        parts = [name]
        is_data = name == "data"
        while True:
            if self.is_op("."):
                kind, value = self.peek(1)
                if kind == "op" and value == "*":
                    raise Unsupported("a splat expression (.*)")
                if kind not in ("ident", "num"):
                    raise Unsupported(f"the expression {self.text}")
                parts.append(value)
                self.i += 2
            elif self.is_op("["):
                if self.is_op("*", 1):
                    raise Unsupported("a splat expression ([*])")
                if not (is_data and len(parts) >= 3):
                    raise Unsupported("an index expression ([ ])")
                self.skip_index()
            else:
                break
        return self.traversal(parts)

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

    def traversal(self, parts: list[str]):
        head = parts[0]
        if head == "var" and len(parts) >= 2:
            return ("var", parts[1], parts[2:])
        if head == "local" and len(parts) >= 2:
            return ("local", parts[1], parts[2:])
        if head == "module" and len(parts) >= 3:
            return ("module", parts[1], parts[2], parts[3:])
        if head == "data":
            if len(parts) >= 3:
                return ("data", parts[1], parts[2])
            raise Unsupported("a data source")
        if "_" in head and len(parts) in (2, 3):
            return ("res", head, parts[1], parts[2] if len(parts) == 3 else "")
        if "_" in head and len(parts) > 3:
            raise Unsupported(f"a nested attribute ({'.'.join(parts)})")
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
        return -_eval(node[1], scope)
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
        value = scope.var(node[1])
        if value is MISSING:
            raise Unsupported(f"a variable ({node[1]}) with no value")
        return _walk(value, node[2], f"var.{node[1]}")
    if kind == "local":
        return _walk(scope.local(node[1]), node[2], f"local.{node[1]}")
    if kind == "module":
        return _walk(scope.module_output(node[1], node[2]), node[3],
                     f"module.{node[1]}.{node[2]}")
    if kind == "res":
        address = scope.resource(node[1], node[2])
        if address is None:
            raise Unsupported(f"a reference to {node[1]}.{node[2]}, which is not in this module")
        return Ref(address, "" if node[3] in _IDENTITY_ATTRS else node[3])
    if kind == "data":
        scope.data(node[1], node[2])
        raise Unsupported("a data source")  # a scope's data() always raises
    if kind == "call":
        return _call(node[1], [_eval(a, scope) for a in node[2]])
    raise Unsupported("an expression")


def _walk(value: Any, path: list[str], label: str):
    for step in path:
        if not isinstance(value, dict) or step not in value:
            raise Unsupported(f"an attribute ({label}.{step}) that is not there")
        value = value[step]
        label = f"{label}.{step}"
    return value


def _call(name: str, args: list[Any]):
    where = f"{name}()"
    for a in args:
        if isinstance(a, Ref) and name in ("cidrsubnet", "lookup", "tostring"):
            raise Unsupported(f"a resource reference inside {where}")
    if name == "cidrsubnet":
        return _cidrsubnet(args, where)
    if name == "concat":
        out: list[Any] = []
        for a in args:
            if not isinstance(a, list):
                raise Unsupported("concat() of something that is not a list")
            out.extend(a)
        return out
    if name == "merge":
        out_map: dict[str, Any] = {}
        for a in args:
            if not isinstance(a, dict):
                raise Unsupported("merge() of something that is not a map")
            out_map.update(a)
        return out_map
    if name == "lookup":
        if len(args) not in (2, 3) or not isinstance(args[0], dict) or not isinstance(args[1], str):
            raise Unsupported("lookup() with arguments it cannot read")
        if args[1] in args[0]:
            return args[0][args[1]]
        if len(args) == 3:
            return args[2]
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


def evaluate(raw: Any, scope: Scope) -> Any:
    """Turn a python-hcl2 value into plain Python, with `Ref`s inside."""
    if isinstance(raw, dict):
        return {(k[1:-1] if _is_quoted(k) else k): evaluate(v, scope)
                for k, v in raw.items() if k != "__is_block__"}
    if isinstance(raw, list):
        return [evaluate(v, scope) for v in raw]
    if isinstance(raw, str):
        if _is_quoted(raw):
            return _eval(_template(raw[1:-1]), scope)
        if raw.startswith("${") and raw.endswith("}"):
            return _eval(_Parser(raw[2:-1]).parse(), scope)
        return raw
    return raw
