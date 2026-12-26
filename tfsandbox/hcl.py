"""Build the engine's Model straight from Terraform text, without running
`terraform plan`.

This is what lets the browser page work with nothing installed: it reads the
pasted `.tf` text with `python-hcl2` and produces the same `Model` shape that
`model.from_plan_dict()` builds from plan JSON -- literals in `values`,
resource-to-resource links in `refs`, followed by name, never by id.

It only understands a deliberate subset of Terraform. Anything that could
change reachability and isn't modelled (count, for_each, dynamic blocks,
data sources, unsupported resource types, and expressions `expr.py` doesn't
evaluate) raises `HclError(kind="unsupported")` naming the construct, rather
than guessing.

What `python-hcl2` 8.2.0 returns, and how each shape is handled:

* resource type and name keys keep their quotes (`'"aws_vpc"'`)
* blocks are lists of dicts carrying `"__is_block__": True`
* numbers are int/float, booleans are bool
* string literals keep their quotes (`'"10.0.1.0/24"'`)
* bare expressions arrive wrapped as `"${...}"`; a reference such as
  `aws_subnet.public.id` arrives as `"${aws_subnet.public.id}"`
* there is no line-number metadata, hence `resource_spans()`; the raw parse
  tree does have lines, which `_misplaced_block()` uses
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field, replace
from typing import Any, Callable, Literal

from .expr import DataSource, Mistake, Ref, Undeclared, Unsupported
from .model import TABLE_SETTINGS, Model, is_type, vpc_of_table
from .settings import SETTINGS, SHAPES

SUPPORTED_TYPES = frozenset({
    "aws_vpc",
    "aws_subnet",
    "aws_internet_gateway",
    "aws_internet_gateway_attachment",
    "aws_nat_gateway",
    "aws_eip",
    "aws_eip_association",
    "aws_route_table",
    "aws_default_route_table",
    "aws_route",
    "aws_route_table_association",
    "aws_main_route_table_association",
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
_META_ATTRS = frozenset({"count", "depends_on", "lifecycle", "provider", "provisioner", "connection", "timeouts"})

# Every block Terraform reads at the top level of a `.tf` file.
TOP_LEVEL_BLOCKS = frozenset({
    "action",
    "check",
    "data",
    "ephemeral",
    "import",
    "locals",
    "module",
    "moved",
    "output",
    "provider",
    "removed",
    "resource",
    "terraform",
    "variable",
})

# Blocks Terraform itself takes in any resource, whose insides aren't checked.
# Not every type takes `timeouts`, but it can't change where traffic goes.
_ANY_RESOURCE_BLOCKS = frozenset({"connection", "dynamic", "lifecycle", "provisioner", "timeouts"})
# Settings Terraform itself takes directly in any resource.
_ANY_RESOURCE_SETTINGS = frozenset({"count", "depends_on", "for_each", "provider"})

# The network rules, and the drawn types that take them.
_RULE_HOMES = {
    "ingress": "an aws_security_group or an aws_network_acl",
    "egress": "an aws_security_group or an aws_network_acl",
    "route": "an aws_route_table",
}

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


class MissingVar(Unsupported):
    """A variable with no value. `.what` is the whole plain sentence."""

    fatal = True


class NullVar(MissingVar):
    """A variable set to null, where a value is needed."""

    fatal = False


Span = tuple[str, int, int]  # (file, first line, last line), 1-based, inclusive


@dataclass(frozen=True)
class HclResult:
    model: Model
    ignored: list[str]  # full addresses of resource types that aren't drawn, sorted
    spans: dict[str, Span]  # full address -> where it is written
    # full addresses of aws_instances whose label (Name tag, else name) repeats
    labels_clash: set[str] = field(default_factory=set)


# ---------------------------------------------------------------------------
# public entry points
# ---------------------------------------------------------------------------
def model_from_hcl(text: str) -> HclResult:
    return model_from_files({"main.tf": text})


def model_from_files(files: dict[str, str]) -> HclResult:
    from .unfold import model_from_files as _model_from_files  # unfold imports this module

    return _model_from_files(files)


def parse_hcl(text: str, file: str | None = None) -> dict[str, Any]:
    """Parse one file's text with python-hcl2; a failure becomes
    HclError("parse", ..., line=..., file=file)."""
    return parse_tf(text, file)[0]


def parse_tf(text: str, file: str | None = None) -> tuple[dict[str, Any], HclError | None]:
    """`parse_hcl`, plus the refusal for the first thing in the wrong place
    (None when there isn't one). It is returned, not raised: a file in a
    folder no module calls is never read by Terraform, so it isn't refused."""
    import hcl2  # imported here so the rest of the engine runs without it

    try:
        tree = hcl2.parses_to_tree(text)
        misplaced = _misplaced_block(tree, file)
        return hcl2.serialize(hcl2.transform(tree)), misplaced
    except Exception as e:  # lark raises several exception types
        first = (str(e).strip().splitlines() or ["could not parse this Terraform"])[0]
        line = getattr(e, "line", None)
        raise HclError(
            "parse", first, line=line if isinstance(line, int) and line > 0 else None, file=file
        ) from None


# ---------------------------------------------------------------------------
# blocks and attributes in the wrong place
# ---------------------------------------------------------------------------
def _children(tree: Any, *kinds: str) -> list[Any]:
    """The "block"s or "attribute"s written directly in a file's or a block's
    body, in order."""
    return [
        child
        for body in tree.children if getattr(body, "data", None) == "body"
        for child in body.children if getattr(child, "data", None) in kinds
    ]


def _block_header(block: Any) -> list[str]:
    """A block's type and labels as written: `['resource', '"aws_vpc"', '"v"']`.
    For an attribute, just its name. A name such as `for_each` is a "keyword"."""
    return [
        "".join(str(token) for token in part.scan_values(lambda _: True))
        for part in block.children if getattr(part, "data", None) in ("identifier", "keyword", "string")
    ]


def _inner(node: Any, kind: str) -> list[Any]:
    return [c for c in node.children if getattr(c, "data", None) == kind]


def _written_rules(attribute: Any) -> list[list[tuple[str, int]]]:
    """The settings, each with its line, of each rule in a list:
    `ingress = [{ from_port = 80 }]`. One that isn't written out there (a
    local, say) has none: those are checked once they're worked out, in
    `_convert_resource`."""
    return [
        [
            (_unquote("".join(str(token) for token in key.scan_values(lambda _: True))), key.meta.line)
            for rule in _inner(item, "object")
            for element in _inner(rule, "object_elem")
            for key in _inner(element, "object_elem_key")
        ]
        for value in _inner(attribute, "expr_term")
        for list_ in _inner(value, "tuple")
        for item in list_.children if getattr(item, "data", None) is not None
    ]


def _lacks_brackets(attribute: Any) -> bool:
    """Whether the value is written out as one rule: `ingress = { … }`."""
    return any(_inner(value, "object") for value in _inner(attribute, "expr_term"))


def _not_a_setting(name: str, inside: str) -> str:
    return f"`{name}` is set inside `{inside}`, but it isn't a setting you can write there. Check the spelling."


def _not_a_rule_list(name: str, inside: str) -> str:
    return (
        f"`{name}` inside `{inside}` has to be a list of rules. Write each rule as a block, `{name} {{ … }}`, "
        f"or put them in square brackets, `{name} = [{{ … }}]`."
    )


def _misplaced_block(tree: Any, file: str | None) -> HclError | None:
    """The refusal for the first thing that Terraform wouldn't accept where it
    is written: an attribute outside every block, an unknown top-level block,
    a top-level block inside another one, or, inside a drawn resource, a
    network rule it doesn't take, a block or a setting it doesn't have, or one
    rule without the square brackets that make it a list.

    For a top-level block inside another one, only a header with labels counts. Providers can't define
    nested blocks with labels, but they can use the bare names: a Kubernetes
    autoscaler has a real `resource { }` block."""
    for top in _children(tree, "block", "attribute"):
        header = _block_header(top)
        written = " ".join(header)
        if top.data == "attribute":
            return HclError(
                "unsupported",
                f"`{written}` is set outside every block, so it doesn't belong to anything. "
                "Move it inside the block it's for.",
                line=top.meta.line, file=file,
            )
        if header[0] not in TOP_LEVEL_BLOCKS:
            return HclError(
                "unsupported",
                f"`{written}` isn't a block Terraform knows on its own. Check the spelling, "
                "or move it inside the resource it belongs to.",
                line=top.meta.line, file=file,
            )
        type_ = _unquote(header[1]) if header[0] == "resource" and len(header) > 1 else None
        drawn = type_ in SUPPORTED_TYPES
        # The settings by the path of the block they go in. Every path but ""
        # is a block, so this is also the list of blocks.
        takes = SETTINGS[type_] if drawn else {}
        # Each thing with the path of the block it is in: "" directly in the
        # resource, None in a block whose insides aren't checked.
        inside: list[tuple[Any, str | None]] = [(c, "") for c in _children(top, "block", "attribute")]
        while inside:
            child, within = inside.pop(0)
            inner = _block_header(child)
            name = inner[0]
            path = None if within is None else within + name
            is_rule = drawn and name in _RULE_HOMES and path not in takes
            if child.data == "attribute":
                # aws_network_acl_rule's `egress` is true or false, not a list of rules.
                is_rule = is_rule and path is not None and (type_, path) != ("aws_network_acl_rule", "egress")
            else:
                scoped_data = header[0] == "check" and name == "data"  # the one that is allowed
                if name in TOP_LEVEL_BLOCKS and len(inner) > 1 and not scoped_data:
                    return HclError(
                        "unsupported",
                        f"`{' '.join(inner)}` is written inside `{written}`, but it has to stand on its own. "
                        f"Move it below the closing }} of `{written}`.",
                        line=child.meta.line, file=file,
                    )
            if is_rule:
                return HclError(
                    "unsupported",
                    f"`{name}` is written inside `{written}`, but it can't go there. "
                    f"It has to sit directly inside {_RULE_HOMES[name]}.",
                    line=child.meta.line, file=file,
                )
            if child.data == "attribute":
                if not drawn or path is None or (within == "" and name in _ANY_RESOURCE_SETTINGS):
                    continue
                settings = takes[within.rstrip(".")]
                if name not in settings and (path in takes or (within == "" and name in _ANY_RESOURCE_BLOCKS)):
                    return HclError(
                        "unsupported",
                        f"`{name}` inside `{written}` is a block, not a setting. Write it without the = sign.",
                        line=child.meta.line, file=file,
                    )
                if name in settings and path in takes and _lacks_brackets(child):
                    return HclError(
                        "unsupported", _not_a_rule_list(name, written), line=child.meta.line, file=file
                    )
                wrong = [(name, child.meta.line)] if name not in settings else [
                    (key, line) for rule in _written_rules(child) for key, line in rule
                    if path in takes and key not in takes[path]
                ]
                if wrong:
                    return HclError("unsupported", _not_a_setting(wrong[0][0], written), line=wrong[0][1], file=file)
                continue
            if within == "" and name in _ANY_RESOURCE_BLOCKS:
                path = None
            elif drawn and path is not None and path not in takes:
                return HclError(
                    "unsupported",
                    f"`{name}` is written as a block inside `{written}`, but there's no block called that here. "
                    "Check the spelling. If it's a setting, write it with an = sign.",
                    line=child.meta.line, file=file,
                )
            deeper = None if path is None else path + "."
            inside = [(c, deeper) for c in _children(child, "block", "attribute")] + inside
    return None


# ---------------------------------------------------------------------------
# value conversion
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class Where:
    """Where a refusal points: the module folder ("" for root), the file and
    the line the construct starts on."""

    module: str
    file: str
    line: int | None


def unsupported(message: str, where: Where, address: str | None = None) -> HclError:
    return HclError(
        "unsupported", message, line=where.line, address=address, file=where.file, module=where.module
    )


def screen_resource(type_: str, body: dict[str, Any], address: str, where: Where) -> bool:
    """Refuse a resource the engine can't draw truthfully; True when it is
    a supported type, False when it is just left out (listed as ignored)."""
    if "for_each" in body:
        raise unsupported(
            f'"for_each" on {address} isn\'t supported yet. Write each copy out as its own resource.',
            where, address,
        )
    if "dynamic" in body:
        raise unsupported(
            f'"dynamic" blocks on {address} aren\'t supported yet. Write each block out by hand.',
            where, address,
        )
    if type_ in UNSUPPORTED_TYPES:
        raise unsupported(
            f"{type_} ({address}) changes how traffic flows, but it isn't supported yet.", where, address
        )
    return type_ in SUPPORTED_TYPES


# Whether AWS hands a new server a public IPv4 address.
_ADDRESS_SETTINGS = {"aws_instance": "associate_public_ip_address", "aws_subnet": "map_public_ip_on_launch"}


def read_address_setting(type_: str, address: str, values: dict[str, Any], where: Where) -> None:
    """Make the resource's public address setting True, False or None (not
    set), or refuse: a wrong guess here would change where traffic stops."""
    attr = _ADDRESS_SETTINGS.get(type_)
    if attr is None:
        return
    value = values.get(attr)
    if value in ("true", "false"):  # Terraform reads these strings as booleans
        value = value == "true"
    if value is not None and not isinstance(value, bool):
        raise refused_mistake(attr, address, "the value isn't true or false", where)
    values[attr] = value
    if type_ == "aws_instance" and value is None and "launch_template" in values:
        raise unsupported(
            f"{address} uses a launch template, which may decide whether it gets a public IP address, and "
            f"CloudVane can't read it. Set {attr} to true or false on {address}.",
            where, address,
        )


def refused_mistake(attr: str, address: str, what: str, where: Where) -> HclError:
    """A mistake Terraform would reject too: `what` is a whole clause."""
    return unsupported(f'"{attr}" on {address}: {what}.', where, address)


def refused_value(attr: str, address: str, what: str, where: Where) -> HclError:
    return unsupported(
        f'"{attr}" on {address} uses {what}, which isn\'t supported yet. Write the value out literally.',
        where, address,
    )


def _check_rules(type_: str, attr: str, raw: Any, value: Any, address: str, where: Where) -> None:
    """Refuse a list of rules that isn't one, or a misspelt setting in it,
    where `_misplaced_block` couldn't tell because the rules come from a local,
    a variable or a function. It points at the resource, since they can be
    written anywhere."""
    takes = SETTINGS[type_]
    if attr not in takes[""] or attr not in takes or value is None:
        return
    for part in (value, *(value if isinstance(value, list) else ())):
        if isinstance(part, Ref):  # another resource's setting, which is never read as rules
            raise Unsupported(f"{part.address}.{part.attr}")
    if not isinstance(value, list) or not all(isinstance(rule, dict) for rule in value):
        raise unsupported(_not_a_rule_list(attr, address), where, address)
    if isinstance(raw, list) and any(isinstance(r, dict) and "__is_block__" in r for r in raw):
        return  # written as blocks, which `_misplaced_block` has checked
    for rule in value:
        for key in rule:
            if key not in takes[attr]:
                raise unsupported(_not_a_setting(key, f"{attr} on {address}"), where, address)


_Path = tuple[str | int, ...]  # ("ingress", 0, "cidr_blocks"): in the first `ingress`


def check_shapes(type_: str, address: str, values: dict[str, Any], where: Where, text: str) -> None:
    """Refuse a list setting that isn't given a list, and any other setting
    that is given one. `values` are worked out, so this also covers what comes
    from a local, a variable or another resource. It points at the setting."""
    wrong = _wrong_shape(type_, values, "", ())
    if wrong is None:
        return
    path, problem = wrong
    line = _setting_line(text, where.line, path) or where.line
    raise unsupported(f"`{path[-1]}` on {address} {problem}", replace(where, line=line), address)


def _wrong_shape(type_: str, values: dict[str, Any], within: str, at: _Path) -> tuple[_Path, str] | None:
    """The first setting with the wrong shape: where it is, and what's wrong."""
    known = SETTINGS[type_][within.rstrip(".")]
    for name, value in values.items():
        full, here = within + name, (*at, name)
        if full in SETTINGS[type_]:  # blocks or rules, which are a list of objects by now
            for i, part in enumerate(value or ()):
                wrong = _wrong_shape(type_, part, f"{full}.", (*here, i))
                if wrong:
                    return wrong
        elif value is None or name not in known or full in SHAPES[type_]["map"]:
            continue  # the parser also puts comments in here
        elif full not in SHAPES[type_]["list"]:
            if isinstance(value, list):
                return here, f"takes one value, not a list. Take off the square brackets: `{name} = …`."
            if isinstance(value, dict):
                return here, f"takes one value, not a group of settings in {{ }}. Write `{name} = …`."
        elif not isinstance(value, list):
            return here, f"has to be a list, even with one item in it. Put square brackets around it: `{name} = [ … ]`."
        elif any(item is None or isinstance(item, (list, dict)) for item in value):
            return here, "has to be a plain list. Each item in it has to be one value, not null or another list."
    return None


def _setting_line(text: str, resource_line: int | None, path: _Path) -> int | None:
    """The line a setting is written on in the resource that starts on
    `resource_line`. For a rule that is written somewhere else, it's the line
    of the list that uses it. This reads the text again, which only a refusal
    has to pay for."""
    import hcl2

    tree = hcl2.parses_to_tree(text)
    node = next((b for b in _children(tree, "block") if b.meta.line == resource_line), None)
    line = None
    while node is not None and path:
        name, *rest = path
        named = [c for c in _children(node, "block", "attribute") if _block_header(c)[0] == name]
        index = rest[0] if rest else 0
        if named and named[-1].data == "attribute":
            line = named[-1].meta.line
            rules = _written_rules(named[-1])
            if rest and index < len(rules):
                line = dict(rules[index]).get(rest[1], line)
            return line
        node = named[index] if index < len(named) else None
        path = tuple(rest[1:])
    return line


def _convert_resource(
    type_: str,
    body: dict[str, Any],
    address: str,
    where: Where,
    evaluate_value: Callable[[Any], Any],
) -> tuple[dict[str, Any], dict[str, list[str]]]:
    """Turn one resource body into (values, refs). `evaluate_value` works
    out a raw value in the resource's module (raising `Unsupported`).

    A reference to a resource's identity becomes that resource's full
    address in `values` and is listed in `refs`; a reference to one of its
    literal attributes stays a `Ref` until every resource has been read."""
    values: dict[str, Any] = {}
    refs: dict[str, list[str]] = {}
    for key, raw in body.items():
        attr = _unquote(key)
        if attr == "__is_block__" or attr in _META_ATTRS:
            continue
        found: list[str] = []
        try:
            value = evaluate_value(raw)
            if attr in TABLE_SETTINGS and isinstance(value, Ref) and vpc_of_table(f"{value.address}.{value.attr}"):
                value = Ref(f"{value.address}.{value.attr}", "")  # a VPC's own table: routes.py finds it
            values[attr] = _identities(value, found)
            _check_rules(type_, attr, raw, values[attr], address, where)
        except Unsupported as e:
            if isinstance(e, Mistake):
                raise refused_mistake(attr, address, e.what, where) from None
            if isinstance(e, Undeclared):
                raise unsupported(
                    f'"{attr}" on {address} uses {e.what}.', where, address
                ) from None
            if attr in COSMETIC_ATTRS:
                values[attr] = None
                continue
            if isinstance(e, DataSource):
                raise unsupported(
                    f'"{attr}" on {address} uses {e.what}, which CloudVane can\'t look up. '
                    "Write the value out, or create the resource yourself.",
                    where, address,
                ) from None
            if isinstance(e, MissingVar):
                raise unsupported(e.what, where, address) from None
            raise refused_value(attr, address, e.what, where) from None
        cleaned = []
        for a in found:
            if a not in cleaned:
                cleaned.append(a)
        if cleaned:
            refs[attr] = cleaned

    _fill_defaults(address, values)
    return values, refs


def _identities(value: Any, found: list[str]) -> Any:
    """Replace identity `Ref`s with the address they name, collecting every
    referenced address in `found`. Literal-attribute `Ref`s stay."""
    if isinstance(value, Ref):
        found.append(value.address)
        return value.address if value.attr == "" else value
    if isinstance(value, dict):
        return {k: _identities(v, found) for k, v in value.items()}
    if isinstance(value, list):
        return [_identities(v, found) for v in value]
    return value


def resolve_attr_refs(value: Any, by_address: dict[str, dict[str, Any]]) -> Any:
    """Replace each literal-attribute `Ref` with that resource's literal
    value; raises `Unsupported` when it isn't a literal."""
    if isinstance(value, Ref):
        target = by_address.get(value.address)
        literal = None if target is None else target.get(value.attr)
        if target is None or isinstance(literal, (Ref, dict, list)) or literal is None:
            raise Unsupported(f"{value.address}.{value.attr}")
        return literal
    if isinstance(value, dict):
        return {k: resolve_attr_refs(v, by_address) for k, v in value.items()}
    if isinstance(value, list):
        return [resolve_attr_refs(v, by_address) for v in value]
    return value


def _fill_defaults(address: str, values: dict[str, Any]) -> None:
    """Fill in what `terraform plan` would supply, so both Model sources
    agree. Each default is listed here, with why.

    * Inline security group rules: `security_groups` defaults to [] (plan
      JSON shows a known-empty list). Without it, rules.sg_rules would treat
      the key as unknown and borrow the group references of the other rules
      in the same direction.

    Deliberately NOT filled in: a default egress rule. AWS adds allow-all
    egress to a new group, but the Terraform AWS provider deletes it, so a
    group with no `egress` block allows no outbound traffic. The VPC's main
    route table (gates.main_route_table) and default NACL are handled by the
    gates when the association is absent.
    """
    if is_type(address, "aws_security_group"):
        for direction in ("ingress", "egress"):
            for rule in values.get(direction) or []:
                if isinstance(rule, dict):
                    rule.setdefault("security_groups", [])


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


# ---------------------------------------------------------------------------
# declaration lines
# ---------------------------------------------------------------------------
_BLOCK_HEAD = re.compile(r'^\s*([A-Za-z_][\w-]*)((?:\s+(?:"[^"]*"|[A-Za-z_][\w-]*))*)\s*\{')
_LABEL = re.compile(r'"([^"]*)"|([A-Za-z_][\w-]*)')
_ATTR = re.compile(r"^\s*([A-Za-z_][\w-]*)\s*=(?!=)")
_LOCALS_ONE_LINE = re.compile(r"^\s*locals\s*\{\s*([A-Za-z_][\w-]*)\s*=(?!=)")


def scan_declarations(text: str) -> list[tuple[str, tuple[str, ...], int]]:
    """Every declaration in one file, in order, as (kind, labels, line):

    * a top-level block: `("resource", ("aws_vpc", "v"), 3)` (labels quoted
      or bare);
    * a key inside a `locals` block: `("local", ("name",), 8)`;
    * a top-level attribute (what a `.tfvars` file holds):
      `("attr", ("name",), 1)`.

    Braces and `#`, `//`, `/* */` comments inside strings, `${}` templates,
    heredocs and comments don't count, as in `resource_spans`."""
    found: list[tuple[str, tuple[str, ...], int]] = []
    depth = 0
    stack: list[list[Any]] = [["code", 0]]
    heredoc: str | None = None
    in_block_comment = False
    top: str | None = None

    for number, line in enumerate(text.splitlines(), start=1):
        if heredoc is not None:
            if line.strip() == heredoc:
                heredoc = None
            continue
        if in_block_comment:
            end = line.find("*/")
            if end == -1:
                continue
            in_block_comment = False
            line = " " * (end + 2) + line[end + 2:]

        if len(stack) == 1:
            if depth == 0:
                m = _BLOCK_HEAD.match(line)
                if m:
                    labels = tuple(a or b for a, b in _LABEL.findall(m.group(2)))
                    found.append((m.group(1), labels, number))
                    top = m.group(1)
                    if top == "locals":
                        one = _LOCALS_ONE_LINE.match(line)
                        if one:
                            found.append(("local", (one.group(1),), number))
                else:
                    a = _ATTR.match(line)
                    if a:
                        found.append(("attr", (a.group(1),), number))
            elif depth == 1 and top == "locals":
                a = _ATTR.match(line)
                if a:
                    found.append(("local", (a.group(1),), number))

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
            else:
                if ch == "#" or (ch == "/" and nxt == "/"):
                    break
                if ch == "/" and nxt == "*":
                    end = line.find("*/", i + 2)
                    if end == -1:
                        in_block_comment = True
                        break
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
            i += 1

        if len(stack) == 2 and stack[-1][0] == "str":
            stack = [["code", 0]]  # an unterminated string must not swallow the file
    return found
