"""Loads a `terraform show -json` plan into a queryable graph.

The critical rule this module exists to enforce: literals you typed
(CIDRs, ports, regions) live in `planned_values`; anything connecting two
resources lives in `configuration -> references`. Resource IDs are `None`
pre-apply, so relationships must always be followed by name
(`aws_subnet.private`), never by id.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# Terraform never puts a real resource reference behind these prefixes --
# they're expression-language constructs, not other resources, so they're
# filtered out wherever references are collected.
_NON_RESOURCE_PREFIXES = ("var.", "count.", "local.", "each.", "data.", "module.")


class PlanRefused(ValueError):
    """The config or plan doesn't settle something the engine needs to know,
    or uses something it doesn't read yet. `address` is the resource to blame."""

    def __init__(self, message: str, address: str) -> None:
        super().__init__(message)
        self.message = message
        self.address = address


def address_parts(address: str) -> list[str]:
    """Split an address on `.`, but only outside `[...]` and `"..."`.

    'module.a.aws_subnet.pub["x.y"]' -> ["module", "a", "aws_subnet", 'pub["x.y"]'].
    """
    parts: list[str] = []
    depth = 0
    quoted = False
    start = 0
    for i, ch in enumerate(address):
        if ch == '"':
            quoted = not quoted
        elif quoted:
            continue
        elif ch == "[":
            depth += 1
        elif ch == "]":
            depth = max(0, depth - 1)
        elif ch == "." and depth == 0:
            parts.append(address[start:i])
            start = i + 1
    parts.append(address[start:])
    return parts


def split_address(address: str) -> tuple[str, str, str]:
    """Split a full address into (module_path, type, name).

    "aws_vpc.v" -> ("", "aws_vpc", "v");
    "module.a.module.b.aws_vpc.v" -> ("module.a.module.b", "aws_vpc", "v").
    """
    parts = address_parts(address)
    i = 0
    while i + 1 < len(parts) and parts[i] == "module":
        i += 2
    module_path = ".".join(parts[:i])
    rest = parts[i:]
    type_ = rest[0] if rest else ""
    name = ".".join(rest[1:])
    return module_path, type_, name


def is_type(address: str, type_: str) -> bool:
    """True when the address names a resource of `type_`, in any module."""
    return split_address(address)[1] == type_


# Every type that is a route table.
ROUTE_TABLES = ("aws_route_table", "aws_default_route_table")

# A VPC's own route table, as the settings of an aws_vpc that hold its id. AWS
# makes the default table with the VPC. The main one is what a subnet with no
# association uses: the default table, until something makes another one main.
_VPC_TABLES = (".main_route_table_id", ".default_route_table_id")
# The settings that take a route table's id.
TABLE_SETTINGS = frozenset({"route_table_id", "default_route_table_id"})


def vpc_of_table(address: str) -> str | None:
    """'aws_vpc.v.main_route_table_id' -> 'aws_vpc.v'. None for anything else."""
    vpc = next((address.removesuffix(end) for end in _VPC_TABLES if address.endswith(end)), "")
    return vpc if is_type(vpc, "aws_vpc") else None


@dataclass(frozen=True)
class Resource:
    address: str  # "aws_subnet.private"
    type: str  # "aws_subnet"
    name: str  # "private"
    values: dict[str, Any]  # planned_values -> resolved literals
    refs: dict[str, list[str]]  # attribute -> [referenced addresses]


class Model:
    """A queryable view over every resource in a single plan."""

    def __init__(self, resources: dict[str, Resource]) -> None:
        self.resources = resources

    def get(self, address: str) -> Resource | None:
        return self.resources.get(address)

    def of_type(self, type_: str) -> list[Resource]:
        return [r for r in self.resources.values() if r.type == type_]

    def ref(self, address: str, attr: str) -> str | None:
        """The first address `address.attr` refers to, or None if that
        attribute doesn't exist or doesn't reference another resource."""
        resource = self.resources.get(address)
        if resource is None:
            return None
        targets = resource.refs.get(attr)
        return targets[0] if targets else None

    def referrers(
        self,
        address: str,
        *,
        of_type: str | None = None,
        via: str | None = None,
    ) -> list[Resource]:
        """Every resource that references `address`.

        This is the association-pattern helper: Terraform links two things
        (a subnet and a route table, a subnet and a NACL) through a third
        resource that references both by id, rather than a direct
        attribute on either side. `referrers()` finds that third resource:

            assoc = model.referrers(subnet, of_type="aws_route_table_association",
                                     via="subnet_id")

        `of_type` narrows to a resource type; `via` narrows to references
        made through one specific attribute. Either or both may be omitted
        to search more broadly.
        """
        found = []
        for resource in self.resources.values():
            if of_type is not None and resource.type != of_type:
                continue
            if via is not None:
                if address in resource.refs.get(via, ()):
                    found.append(resource)
            else:
                if any(address in targets for targets in resource.refs.values()):
                    found.append(resource)
        return found


def _collect_references(expr: Any, out: list[str]) -> None:
    """Recursively walk one `configuration` expression, collecting every
    `references` list found at any depth.

    Terraform's JSON nests references at varying depths depending on the
    shape of the HCL: a simple attribute like `subnet_id = aws_subnet.x.id`
    puts `references` directly under the attribute, but an inline block
    (like a `route { ... }` on a route table) buries it a level or two
    deeper, and sometimes flattens an entire block's references up to the
    block's own key. Rather than special-case each shape, this just walks
    every dict/list it finds and grabs `references` wherever it appears.
    """
    if isinstance(expr, dict):
        if "references" in expr:
            out.extend(expr["references"])
            return
        for value in expr.values():
            _collect_references(value, out)
    elif isinstance(expr, list):
        for item in expr:
            _collect_references(item, out)


def _clean_addresses(raw: list[str]) -> list[str]:
    """Keep only real resource addresses (`type.name`); drop
    attribute-suffixed entries (`type.name.attr`, two dots) and expression
    constructs that aren't resources at all (`var.x`, `count.index`, ...).

    Order is preserved and duplicates are dropped, so `ref()`'s "first
    reference" is deterministic.
    """
    cleaned: list[str] = []
    for address in raw:
        if address.count(".") != 1:
            continue
        if address.startswith(_NON_RESOURCE_PREFIXES):
            continue
        if address not in cleaned:
            cleaned.append(address)
    return cleaned


def _table_references(raw: list[str]) -> list[str]:
    """Like `_clean_addresses`, for a setting that takes a route table's id: a
    VPC's own table is kept as written instead of as its VPC."""
    own = [a for a in dict.fromkeys(raw) if vpc_of_table(a)]
    vpcs = {vpc_of_table(a) for a in own}
    return own + [a for a in _clean_addresses(raw) if a not in vpcs]


def _refuse_unsupported(module: dict[str, Any], prefix: str) -> None:
    for r in module.get("resources", []):
        address = r.get("address", "")
        if not address.startswith(prefix):
            address = prefix + address
        if "count_expression" in r:
            raise PlanRefused(
                f"{address} uses count, which isn't supported in the command line yet; "
                "the browser page reads it.",
                address,
            )
        if "for_each_expression" in r:
            raise PlanRefused(f"{address} uses for_each, which CloudVane doesn't support yet.", address)
    for name, call in (module.get("module_calls") or {}).items():
        _refuse_unsupported(call.get("module", {}), f"{prefix}module.{name}.")


def _read_address_setting(address: str, type_: str, values: dict[str, Any], written: dict[str, Any]) -> dict[str, Any]:
    """`values` with the public address setting as written. For a server that
    already exists, the plan also reports whether it has an address now, which
    isn't what the config asks for, so an unwritten setting is dropped."""
    attr = {"aws_instance": "associate_public_ip_address", "aws_subnet": "map_public_ip_on_launch"}.get(type_)
    if attr is None:
        return values
    refs: list[str] = []
    _collect_references(written.get(attr), refs)
    exists = isinstance(values.get("id"), str)  # then a null setting shows state's value instead
    if refs and (not isinstance(values.get(attr), bool) or (exists and type_ == "aws_instance")):
        raise PlanRefused(
            f'The plan doesn\'t say what "{attr}" on {address} is set to, so CloudVane can\'t tell whether '
            "there's a public IP address. Write true or false.",
            address,
        )
    if type_ == "aws_instance" and not refs and not isinstance((written.get(attr) or {}).get("constant_value"), bool):
        values = {k: v for k, v in values.items() if k != attr}
    if type_ == "aws_instance" and values.get(attr) is None and "launch_template" in written:
        raise PlanRefused(
            f"{address} uses a launch template, which may decide whether it gets a public IP address, and "
            f"CloudVane can't read it. Set {attr} to true or false on {address}.",
            address,
        )
    return values


# What decides which VPC an internet gateway works for, and what each names.
_GATEWAY_LINKS = {
    "aws_route_table": {"vpc_id": "aws_vpc"},
    "aws_main_route_table_association": {"vpc_id": "aws_vpc"},
    "aws_internet_gateway": {"vpc_id": "aws_vpc"},
    "aws_internet_gateway_attachment": {"vpc_id": "aws_vpc", "internet_gateway_id": "aws_internet_gateway"},
}


def _names_one(found: list[str], type_: str) -> bool:
    """Is an expression's whole content the id of one resource of `type_`?"""
    names = {f.removesuffix(".id") for f in found}
    return len(names) == 1 and is_type(names.pop(), type_)


def _primary_interface_owner(found: list[str]) -> list[str]:
    """The instances whose primary network interface an expression mentions."""
    suffix = ".primary_network_interface_id"
    return [a[: -len(suffix)] for a in found if a.startswith("aws_instance.") and a.endswith(suffix)]


def from_plan_dict(plan: dict[str, Any]) -> Model:
    """Build a Model from an already-parsed `terraform show -json` dict.

    Split out from `load_plan()` so callers that already have the plan in
    memory (the live `check`/`watch` path, which gets it straight from
    `runner.plan_json()`) don't need to round-trip it through a file first.
    """
    _refuse_unsupported(plan.get("configuration", {}).get("root_module", {}), "")
    values_by_address: dict[str, dict[str, Any]] = {}
    type_and_name: dict[str, tuple[str, str]] = {}

    planned = plan.get("planned_values", {}).get("root_module", {})
    for r in planned.get("resources", []):
        values_by_address[r["address"]] = r.get("values", {})
        type_and_name[r["address"]] = (r["type"], r["name"])

    refs_by_address: dict[str, dict[str, list[str]]] = {}
    inline_tables: dict[str, list[str]] = {}  # route tables with route blocks -> all they mention
    unsettled: set[tuple[str, str]] = set()  # (address, attribute) the plan leaves open
    configuration = plan.get("configuration", {}).get("root_module", {})
    for r in configuration.get("resources", []):
        address = r["address"]
        type_and_name.setdefault(address, (r["type"], r["name"]))

        attr_refs: dict[str, list[str]] = {}
        for attr, expr in r.get("expressions", {}).items():
            found: list[str] = []
            _collect_references(expr, found)
            cleaned = _table_references(found) if attr in TABLE_SETTINGS else _clean_addresses(found)
            if r["type"] in ("aws_eip", "aws_eip_association") and attr in ("network_interface", "network_interface_id"):
                # An Elastic IP on a server's primary interface is on the server.
                attr = attr.replace("network_interface", "instance")
                cleaned = _primary_interface_owner(found)
            if cleaned:
                attr_refs[attr] = cleaned
            wanted = _GATEWAY_LINKS.get(r["type"], {}).get(attr)
            if wanted and found and not values_by_address.get(address, {}).get(attr) and not _names_one(found, wanted):
                unsettled.add((address, attr))
            if r["type"] in ROUTE_TABLES and attr == "route":
                inline_tables[address] = cleaned + [a for a in found if a.startswith(("local.", "module.", "data."))]
        refs_by_address[address] = attr_refs
        values_by_address[address] = _read_address_setting(
            address, r["type"], values_by_address.get(address, {}), r.get("expressions", {})
        )

    resources = {
        address: Resource(
            address=address,
            type=type_,
            name=name,
            values=values_by_address.get(address, {}),
            refs=refs_by_address.get(address, {}),
        )
        for address, (type_, name) in type_and_name.items()
    }
    from .gates import check_gateway_vpcs, elastic_ips  # these import this module
    from .routes import fold_routes, name_inline_targets

    for address, attr in sorted(unsettled):
        if is_type(address, "aws_main_route_table_association"):
            raise PlanRefused(
                f'The plan doesn\'t say what "{attr}" on {address} is, so CloudVane can\'t tell which VPC\'s main '
                "route table it sets. Name the resource directly.",
                address,
            )
    model = name_inline_targets(fold_routes(Model(resources), inline_tables), inline_tables)
    elastic_ips(model)  # refuses an address given out twice
    check_gateway_vpcs(model, unsettled)
    return model


def load_plan(path: str | Path) -> Model:
    """Load a `terraform show -json` plan (a file on disk) into a Model."""
    path = Path(path)
    plan = json.loads(path.read_text(encoding="utf-8"))
    return from_plan_dict(plan)
