"""Build the engine's Model straight from Terraform text, without running
`terraform plan`.

This is what lets the browser page work with nothing installed: it reads the
pasted `.tf` text with `python-hcl2` and produces the same `Model` shape that
`model.from_plan_dict()` builds from plan JSON -- literals in `values`,
resource-to-resource links in `refs`, followed by name, never by id.

It only understands a deliberate subset of Terraform. Anything that could
change reachability and isn't modelled (count, for_each, dynamic blocks,
modules, data sources, variables, function calls, unsupported resource
types) raises `HclError(kind="unsupported")` naming the construct, rather
than guessing.

What `python-hcl2` 8.2.0 returns, and how each shape is handled:

* resource type and name keys keep their quotes (`'"aws_vpc"'`)
* blocks are lists of dicts carrying `"__is_block__": True`
* numbers are int/float, booleans are bool
* string literals keep their quotes (`'"10.0.1.0/24"'`)
* bare expressions arrive wrapped as `"${...}"`; a reference such as
  `aws_subnet.public.id` arrives as `"${aws_subnet.public.id}"`
* there is no line-number metadata, hence `resource_spans()`
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass
from typing import Any, Literal

from .model import _NON_RESOURCE_PREFIXES, Model, Resource, is_type

SUPPORTED_TYPES = frozenset({
    "aws_vpc",
    "aws_subnet",
    "aws_internet_gateway",
    "aws_nat_gateway",
    "aws_eip",
    "aws_route_table",
    "aws_route_table_association",
    "aws_security_group",
    "aws_security_group_rule",
    "aws_vpc_security_group_ingress_rule",
    "aws_vpc_security_group_egress_rule",
    "aws_network_acl",
    "aws_network_acl_rule",
    "aws_network_acl_association",
    "aws_instance",
})

# These change reachability, but the engine doesn't model them yet, so a
# config that uses them can't be drawn truthfully.
UNSUPPORTED_TYPES = frozenset({
    "aws_route",
    "aws_default_route_table",
    "aws_main_route_table_association",
    "aws_default_network_acl",
    "aws_default_security_group",
    "aws_network_interface",
    "aws_network_interface_sg_attachment",
    "aws_vpc_peering_connection",
    "aws_ec2_transit_gateway",
    "aws_ec2_transit_gateway_vpc_attachment",
    "aws_vpc_endpoint",
})

# Attributes that never affect reachability: an expression here (a variable
# in a Name tag, say) is tolerated and the value becomes None.
COSMETIC_ATTRS = frozenset({
    "tags",
    "tags_all",
    "name",
    "name_prefix",
    "description",
    "ami",
    "instance_type",
    "availability_zone",
    "key_name",
    "user_data",
})

# Terraform meta-arguments with no network meaning; dropped from values.
_META_ATTRS = frozenset({"depends_on", "lifecycle", "provider", "provisioner", "connection", "timeouts"})

# Top-level blocks that define no resources and are skipped.
_SKIPPED_BLOCKS = frozenset({"variable", "locals", "output", "provider", "terraform", "__comments__"})

# A whole value that is exactly one resource reference: `${aws_x.name}` or
# `${aws_x.name.attr}`.
_PURE_REF = re.compile(r"^\$\{(aws_[a-z0-9_]+)\.([A-Za-z0-9_-]+)(\.[^}]*)?\}$")

# Attributes of a reference that mean "this resource" (an id), as opposed to
# one of its literal values (`aws_vpc.main.cidr_block`).
_IDENTITY_ATTRS = frozenset({"", "id", "arn"})

_HEADER = re.compile(r'^\s*resource\s+"([^"]+)"\s+"([^"]+)"\s*\{')


class HclError(ValueError):
    """The text can't be turned into a Model.

    kind "parse": the text isn't valid HCL (yet) -- `line` says where.
    kind "unsupported": valid Terraform the engine doesn't model -- `message`
    names the construct, `address` the resource, `line` where it starts.
    """

    def __init__(
        self,
        kind: Literal["parse", "unsupported"],
        message: str,
        line: int | None = None,
        address: str | None = None,
        file: str | None = None,
        module: str | None = None,
    ) -> None:
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.line = line
        self.address = address
        self.file = file
        self.module = module


@dataclass(frozen=True)
class HclResult:
    model: Model
    ignored: list[str]  # addresses of resource types that aren't drawn, sorted
    spans: dict[str, tuple[int, int]]  # address -> (first line, last line), 1-based


class _Unsupported(Exception):
    """An expression the adapter can't evaluate; carries what to name."""


@dataclass(frozen=True)
class _AttrRef:
    """A reference to a literal attribute of another resource, resolved
    once every resource has been read."""

    address: str
    attr: str


# ---------------------------------------------------------------------------
# public entry point
# ---------------------------------------------------------------------------
def model_from_hcl(text: str) -> HclResult:
    doc = parse_hcl(text)

    spans = resource_spans(text)

    for block_type in ("module", "data"):
        for entry in doc.get(block_type) or []:
            labels = _labels(entry)
            address = ".".join([block_type, *labels]) if block_type == "data" else f"module.{labels[0]}"
            raise HclError(
                "unsupported",
                f'"{block_type}" blocks ({address}) aren\'t supported yet. '
                f"Paste the resources themselves instead.",
                line=_header_line(text, block_type, labels),
                address=address,
            )

    pending: list[tuple[str, str, str, dict[str, Any], dict[str, list[str]]]] = []
    ignored: list[str] = []
    for entry in doc.get("resource") or []:
        for type_key, by_name in entry.items():
            type_ = _unquote(type_key)
            for name_key, body in by_name.items():
                name = _unquote(name_key)
                address = f"{type_}.{name}"
                line = spans.get(address, (None, None))[0]

                for meta in ("count", "for_each"):
                    if meta in body:
                        raise HclError(
                            "unsupported",
                            f'"{meta}" on {address} isn\'t supported yet. '
                            f"Write each copy out as its own resource.",
                            line=line,
                            address=address,
                        )
                if "dynamic" in body:
                    raise HclError(
                        "unsupported",
                        f'"dynamic" blocks on {address} aren\'t supported yet. '
                        f"Write each block out by hand.",
                        line=line,
                        address=address,
                    )
                if type_ in UNSUPPORTED_TYPES:
                    raise HclError(
                        "unsupported",
                        f"{type_} ({address}) changes how traffic flows, but it isn't supported yet.",
                        line=line,
                        address=address,
                    )
                if type_ not in SUPPORTED_TYPES:
                    ignored.append(address)
                    continue

                values, refs = _convert_resource(body, address, line)
                pending.append((address, type_, name, values, refs))

    # Second pass: references to literal attributes of other resources
    # (`aws_vpc.main.cidr_block`) become that resource's literal value.
    by_address = {address: values for address, _, _, values, _ in pending}
    resources: dict[str, Resource] = {}
    for address, type_, name, values, refs in pending:
        line = spans.get(address, (None, None))[0]
        resolved = {}
        for attr, value in values.items():
            try:
                resolved[attr] = _resolve(value, by_address)
            except _Unsupported as e:
                if attr in COSMETIC_ATTRS:
                    resolved[attr] = None
                    continue
                raise HclError(
                    "unsupported",
                    f'"{attr}" on {address} uses {e}, which isn\'t supported yet. '
                    f"Write the value out literally.",
                    line=line,
                    address=address,
                ) from None
        resources[address] = Resource(address=address, type=type_, name=name, values=resolved, refs=refs)

    return HclResult(model=Model(resources), ignored=sorted(ignored), spans=spans)


def parse_hcl(text: str, file: str | None = None) -> dict[str, Any]:
    """Parse one file's text with python-hcl2; a failure becomes
    HclError("parse", ..., line=..., file=file)."""
    import hcl2  # imported here so the rest of the engine runs without it

    try:
        return hcl2.load(io.StringIO(text))
    except Exception as e:  # lark raises several exception types
        first = (str(e).strip().splitlines() or ["could not parse this Terraform"])[0]
        line = getattr(e, "line", None)
        raise HclError(
            "parse", first, line=line if isinstance(line, int) and line > 0 else None, file=file
        ) from None


# ---------------------------------------------------------------------------
# value conversion
# ---------------------------------------------------------------------------
def _convert_resource(
    body: dict[str, Any], address: str, line: int | None
) -> tuple[dict[str, Any], dict[str, list[str]]]:
    values: dict[str, Any] = {}
    refs: dict[str, list[str]] = {}
    for key, raw in body.items():
        attr = _unquote(key)
        if attr == "__is_block__" or attr in _META_ATTRS:
            continue
        found: list[str] = []
        try:
            values[attr] = _convert(raw, found)
        except _Unsupported as e:
            if attr in COSMETIC_ATTRS:
                values[attr] = None
                continue
            raise HclError(
                "unsupported",
                f'"{attr}" on {address} uses {e}, which isn\'t supported yet. '
                f"Write the value out literally.",
                line=line,
                address=address,
            ) from None
        cleaned = []
        for a in found:
            if not a.startswith(_NON_RESOURCE_PREFIXES) and a not in cleaned:
                cleaned.append(a)
        if cleaned:
            refs[attr] = cleaned

    _fill_defaults(address, values)
    return values, refs


def _fill_defaults(address: str, values: dict[str, Any]) -> None:
    """Fill in what `terraform plan` would supply, so both Model sources
    agree. Each default is listed here, with why.

    * Inline security group rules: `security_groups` defaults to [] (plan
      JSON shows a known-empty list). Without it, rules.sg_rules would treat
      the key as unknown and borrow the group references of the other rules
      in the same direction.

    Deliberately NOT filled in: a default egress rule. AWS adds allow-all
    egress to a new group, but the Terraform AWS provider deletes it, so a
    group with no `egress` block allows no outbound traffic. Everything
    else (the VPC's main route table, default NACL) is handled by the gates
    themselves when the association is absent.
    """
    if is_type(address, "aws_security_group"):
        for direction in ("ingress", "egress"):
            for rule in values.get(direction) or []:
                if isinstance(rule, dict):
                    rule.setdefault("security_groups", [])


def _convert(value: Any, found: list[str]) -> Any:
    if isinstance(value, dict):
        return {
            _unquote(k): _convert(v, found) for k, v in value.items() if k != "__is_block__"
        }
    if isinstance(value, list):
        return [_convert(v, found) for v in value]
    if isinstance(value, str):
        return _convert_string(value, found)
    return value


def _convert_string(raw: str, found: list[str]) -> Any:
    quoted = len(raw) >= 2 and raw[0] == '"' and raw[-1] == '"'
    inner = raw[1:-1] if quoted else raw

    match = _PURE_REF.match(inner)
    if match:
        type_, name, attr = match.group(1), match.group(2), (match.group(3) or "").lstrip(".")
        address = f"{type_}.{name}"
        found.append(address)
        if attr in _IDENTITY_ATTRS:
            return address
        return _AttrRef(address, attr)

    if "${" in inner or "%{" in inner:
        expr = inner.replace("$${", "").replace("%%{", "")
        if "${" in expr or "%{" in expr:
            raise _Unsupported(_describe(inner))
    if quoted:
        return inner.replace('\\"', '"').replace("\\\\", "\\").replace("$${", "${").replace("%%{", "%{")
    return inner


def _describe(expr: str) -> str:
    """A short name for an expression the adapter won't evaluate."""
    body = expr[2:-1] if expr.startswith("${") and expr.endswith("}") else expr
    if body.startswith("var."):
        return f"a variable ({body.split('.')[1].split()[0]})"
    if body.startswith("local."):
        return "a local value"
    call = re.match(r"^([a-z_][a-z0-9_]*)\(", body)
    if call:
        return f"the function {call.group(1)}()"
    return f"the expression {expr}"


def _resolve(value: Any, by_address: dict[str, dict[str, Any]]) -> Any:
    if isinstance(value, _AttrRef):
        target = by_address.get(value.address)
        literal = None if target is None else target.get(value.attr)
        if target is None or isinstance(literal, (_AttrRef, dict, list)) or literal is None:
            raise _Unsupported(f"{value.address}.{value.attr}")
        return literal
    if isinstance(value, dict):
        return {k: _resolve(v, by_address) for k, v in value.items()}
    if isinstance(value, list):
        return [_resolve(v, by_address) for v in value]
    return value


def _unquote(key: str) -> str:
    if len(key) >= 2 and key[0] == '"' and key[-1] == '"':
        return key[1:-1]
    return key


def _labels(entry: dict[str, Any]) -> list[str]:
    """The labels of a top-level block entry: `{'"aws_ami"': {'"a"': {...}}}`
    gives ["aws_ami", "a"]."""
    labels = []
    node: Any = entry
    while isinstance(node, dict):
        keys = [k for k in node if k != "__is_block__"]
        if len(keys) != 1 or not (keys[0].startswith('"')):
            break
        labels.append(_unquote(keys[0]))
        node = node[keys[0]]
    return labels


def _header_line(text: str, block_type: str, labels: list[str]) -> int | None:
    pattern = re.compile(
        r"^\s*" + re.escape(block_type) + "".join(r'\s+"' + re.escape(lb) + '"' for lb in labels)
    )
    for number, line in enumerate(text.splitlines(), start=1):
        if pattern.match(line):
            return number
    return None


# ---------------------------------------------------------------------------
# source line spans
# ---------------------------------------------------------------------------
def resource_spans(text: str) -> dict[str, tuple[int, int]]:
    """Map each `resource "t" "n" {` to its (first line, last line), 1-based
    and inclusive, by counting braces. Braces inside strings (including
    `${...}` interpolations), heredocs and comments don't count."""
    spans: dict[str, tuple[int, int]] = {}
    lines = text.splitlines()

    depth = 0
    # Mode stack: "code" at the bottom; "str" inside a string; "interp"
    # inside ${...} within a string (which holds its own brace depth).
    stack: list[list[Any]] = [["code", 0]]
    current: tuple[str, int] | None = None
    heredoc: str | None = None

    for number, line in enumerate(lines, start=1):
        if heredoc is not None:
            if line.strip() == heredoc:
                heredoc = None
            continue

        if depth == 0 and stack[-1][0] == "code" and current is None:
            m = _HEADER.match(line)
            if m:
                current = (f"{m.group(1)}.{m.group(2)}", number)

        i = 0
        while i < len(line):
            mode = stack[-1][0]
            ch = line[i]
            nxt = line[i + 1] if i + 1 < len(line) else ""
            if mode == "str":
                if ch == "\\":
                    i += 2
                    continue
                if ch in "$%" and nxt == "{":
                    stack.append(["interp", 0])
                    i += 2
                    continue
                if ch == '"':
                    stack.pop()
            else:  # code or interp
                if ch == "#" or (ch == "/" and nxt == "/"):
                    break
                if ch == "/" and nxt == "*":
                    end = line.find("*/", i + 2)
                    if end == -1:
                        break  # block comment runs on; good enough for spans
                    i = end + 2
                    continue
                if ch == "<" and nxt == "<" and mode == "code":
                    m = re.match(r"<<-?([A-Za-z_][A-Za-z0-9_]*)\s*$", line[i:])
                    if m:
                        heredoc = m.group(1)
                        break
                if ch == '"':
                    stack.append(["str", 0])
                elif ch == "{":
                    if mode == "interp":
                        stack[-1][1] += 1
                    else:
                        depth += 1
                elif ch == "}":
                    if mode == "interp":
                        if stack[-1][1] == 0:
                            stack.pop()
                        else:
                            stack[-1][1] -= 1
                    else:
                        depth -= 1
                        if depth == 0 and current is not None:
                            spans[current[0]] = (current[1], number)
                            current = None
            i += 1

        if stack[-1][0] != "code" and stack[-1][0] == "str" and len(stack) == 2:
            # An unterminated single-line string: reset so one stray quote
            # doesn't swallow the rest of the file.
            stack = [["code", 0]]

    return spans
