"""Fold each `aws_route` into the route table it points at.

A separate `aws_route` is one more entry in its table's `route` list, so the
gates only ever read one shape. Both the HCL path and the plan path call
`fold_routes` on the finished Model.

A VPC also comes with a route table of its own, which the code can name through
the VPC (`aws_vpc.v.main_route_table_id`). `_own_tables` gives each one the code
mentions a single Resource, so it folds and reads like any other table.

`name_inline_targets` is for the plan path only: it puts each table's gateway
back on the 0.0.0.0/0 route that uses it.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import replace

from .gates import _names, default_route_table, has_no_block
from .model import ROUTE_TABLES, TABLE_SETTINGS, Model, PlanRefused, Resource, vpc_of_table


class RouteError(ValueError):
    """An aws_route that can't be folded. `address` is the aws_route to point at."""

    def __init__(self, message: str, address: str) -> None:
        super().__init__(message)
        self.message = message
        self.address = address


_GATEWAY_ATTRS = ("gateway_id", "nat_gateway_id")
_RENAMED = {"destination_cidr_block": "cidr_block", "destination_ipv6_cidr_block": "ipv6_cidr_block"}


def _own_tables(model: Model) -> Model:
    """Give every VPC's own route table that the code mentions one Resource of
    type aws_default_route_table, with its `vpc_id` filled in: the one in the
    code, or a made-up one (see `gates.has_no_block`). Then point every setting
    that names such a table through its VPC at that Resource, except on an
    aws_route, where `fold_routes` needs to know how it was written.

    Raises PlanRefused when the code doesn't settle which table is meant."""
    named: dict[str, list[tuple[Resource, str]]] = {}  # VPC -> what names its table, and through which setting
    for resource in model.resources.values():
        for attr in TABLE_SETTINGS & resource.refs.keys():
            tables = resource.refs[attr]
            if len(tables) > 1 and any(vpc_of_table(t) for t in tables):  # a plan lists both sides of a conditional
                raise PlanRefused(
                    f"The plan doesn't say which route table {resource.address} uses: {attr} mentions "
                    f"{', '.join(tables)}. Name one directly.",
                    resource.address,
                )
            if vpc := vpc_of_table(tables[0]):
                named.setdefault(vpc, []).append((resource, attr))

    written: dict[str, str] = {}  # VPC -> its aws_default_route_table
    for table in model.of_type("aws_default_route_table"):
        vpc = vpc_of_table((table.refs.get("default_route_table_id") or [""])[0])
        if vpc is None:
            raise PlanRefused(
                f"{table.address} doesn't say which VPC's default route table it manages. Set "
                "default_route_table_id to the VPC's own, like aws_vpc.main.default_route_table_id.",
                table.address,
            )
        if vpc in written:
            raise PlanRefused(
                f"{written[vpc]} and {table.address} both manage {vpc}'s default route table, and each would undo "
                "the other. Keep one of them.",
                table.address,
            )
        written[vpc] = table.address

    links = _main_table_links(model)
    moved = {
        vpc: link.address for vpc, link in links.items()
        if not vpc_of_table(link.refs["route_table_id"][0]) and link.refs["route_table_id"][0] != written.get(vpc)
    }
    resources = dict(model.resources)
    for vpc, link in links.items():
        resources[link.address] = replace(link, refs={**link.refs, "vpc_id": [vpc]})
    for vpc, users in named.items():
        for resource, attr in users:
            by = moved.get(vpc)
            if by and resource.address != by and resource.refs[attr][0].endswith(".main_route_table_id"):
                raise PlanRefused(
                    f"{by} gives {vpc} a different main route table, so main_route_table_id on {resource.address} "
                    f"means one table the first time you apply and another after that. Write "
                    f"{vpc}.default_route_table_id for the table AWS made, or name the new one directly.",
                    resource.address,
                )
        own = written.get(vpc)
        if own is None:
            name = "default_route_table_id" if vpc in moved else "main_route_table_id"
            own = f"{vpc}.{name}"
            resources[own] = Resource(
                own, "aws_default_route_table", name, {"route": [], "written_by": []}, {}
            )
        resources[own] = replace(
            resources[own],
            values={**resources[own].values, "vpc_id": vpc},
            refs={**resources[own].refs, "vpc_id": [vpc]},
        )
        for resource, attr in users:
            if attr == "route_table_id" and resource.type != "aws_route":
                now = resources[resource.address]
                resources[now.address] = replace(now, refs={**now.refs, attr: [own]})
    return Model(resources)


def _main_table_links(model: Model) -> dict[str, Resource]:
    """VPC -> the aws_main_route_table_association that sets its main table."""
    links: dict[str, Resource] = {}
    for link in model.of_type("aws_main_route_table_association"):
        vpc = _names(model, link, "vpc_id")
        found = model.get(vpc) if vpc else None
        if found is None or found.type != "aws_vpc":
            raise PlanRefused(
                f"{link.address} doesn't name a VPC in your project. Set vpc_id to an aws_vpc, like aws_vpc.main.id.",
                link.address,
            )
        if vpc in links:
            raise PlanRefused(
                f"{links[vpc].address} and {link.address} both set {vpc}'s main route table, but a VPC has only one. "
                "Keep one of them.",
                link.address,
            )
        target = (link.refs.get("route_table_id") or [""])[0]
        table = model.get(target)
        table_vpc = vpc_of_table(target)
        if table is not None and table.type == "aws_default_route_table":
            table_vpc = vpc_of_table(table.refs["default_route_table_id"][0])
        elif table is not None and table.type == "aws_route_table":
            table_vpc = _names(model, table, "vpc_id") or vpc  # with no VPC, the "Gateway" gate stops the trip
        if table_vpc is None:
            raise PlanRefused(
                f"{link.address} doesn't point at a route table in your project. "
                "Set route_table_id to an aws_route_table, like aws_route_table.public.id.",
                link.address,
            )
        if table_vpc != vpc:
            raise PlanRefused(
                f"{link.address} makes a route table in {table_vpc} the main one of {vpc}. "
                "A VPC's main route table has to be one of its own.",
                link.address,
            )
        links[vpc] = link
    return links


def fold_routes(model: Model, inline_tables: Collection[str] | None = None) -> Model:
    """`inline_tables` (plan path): the route tables whose configuration has a
    `route` expression. Planned values can hold routes read back from state,
    so they say nothing about what was written. None (HCL path): judge by the
    table's own values."""
    model = _own_tables(model)
    routes = sorted(model.of_type("aws_route"), key=lambda r: r.address)
    if not routes:
        return model

    added: dict[str, list[dict]] = {}  # table address -> folded route dicts
    added_refs: dict[str, list[str]] = {}
    writers: dict[str, list[str]] = {}  # table address -> the aws_route behind each folded route
    for route in routes:
        targets = route.refs.get("route_table_id")
        vpc = vpc_of_table(targets[0]) if targets else None
        table = default_route_table(model, vpc) if vpc else model.get(targets[0]) if targets else None
        if table is None or table.type not in ROUTE_TABLES:
            raise RouteError(
                f"{route.address} doesn't point at a route table in your project. "
                f"Set route_table_id to an aws_route_table, like aws_route_table.public.id.",
                route.address,
            )
        # Judged on the table as written, before any folding.
        if inline_tables is None:
            inline = table.values.get("route")
            is_inline = isinstance(inline, list) and bool(inline)
        else:
            is_inline = table.address in inline_tables
        if is_inline:
            raise RouteError(
                f"{table.address} has route blocks inside it, and {route.address} adds a route to it too. "
                f"Terraform says not to mix the two styles: use one or the other.",
                route.address,
            )
        if vpc and not has_no_block(table):
            raise RouteError(
                f"{route.address} adds a route to {vpc}'s default route table, which {table.address} manages. "
                f"Creating {table.address} clears that table, and Terraform may do that before or after it adds the "
                f"route. Set route_table_id to {table.address}.id, so the route always comes second.",
                route.address,
            )
        for attr in _GATEWAY_ATTRS:
            if inline_tables is not None and len(route.refs.get(attr, ())) > 1:
                raise PlanRefused(
                    f"The plan doesn't say which gateway {route.address} uses: {attr} mentions "
                    f"{', '.join(route.refs[attr])}. Name one directly.",
                    route.address,
                )
        entry: dict = {}
        for attr, value in route.values.items():
            if attr == "route_table_id":
                continue
            key = _RENAMED.get(attr, attr)
            target = route.refs.get(attr)
            if target and value != target[0]:
                value = target[0]
            entry[key] = value
        for attr, target in route.refs.items():  # unknown values are left out of a plan
            if attr != "route_table_id" and attr not in route.values and target:
                entry[_RENAMED.get(attr, attr)] = target[0]
        added.setdefault(table.address, []).append(entry)
        writers.setdefault(table.address, []).append(route.address)
        refs = added_refs.setdefault(table.address, [])
        for attr, target in route.refs.items():
            if attr == "route_table_id":
                continue
            for address in target[:1]:
                if address not in refs:
                    refs.append(address)

    resources: dict[str, Resource] = {}
    for address, resource in model.resources.items():
        if resource.type == "aws_route":
            continue
        if address in added:
            kept = [] if inline_tables is not None else list(resource.values.get("route") or [])
            values = {**resource.values, "route": kept + added[address]}
            if has_no_block(resource):
                values["written_by"] = writers[address]
            table_refs = list(resource.refs.get("route", []))
            table_refs += [a for a in added_refs[address] if a not in table_refs]
            resource = replace(resource, values=values, refs={**resource.refs, "route": table_refs})
        resources[address] = resource
    return Model(resources)


_GATEWAY_ATTRS = ("gateway_id", "nat_gateway_id")


def name_inline_targets(model: Model, inline_tables: dict[str, list[str]]) -> Model:
    """Write the gateway's address into each inline table's 0.0.0.0/0 route.

    A plan lists what a table's `route` blocks mention (`inline_tables` holds
    that, locals and modules included), but not which route mentions which. An
    id read back from state matches one resource, and an id that isn't known
    yet is left out of the values. If more than one mention could be that
    missing id, raises PlanRefused."""
    resources = dict(model.resources)
    for address, mentions in inline_tables.items():
        table = model.get(address)
        routes = []
        for route in table.values.get("route") or []:
            if isinstance(route, dict) and route.get("cidr_block") == "0.0.0.0/0":
                route = {**route, **_inline_target(model, address, route, mentions)}
            routes.append(route)
        resources[address] = replace(table, values={**table.values, "route": routes})
    return Model(resources)


def _inline_target(model: Model, table: str, default: dict, mentions: list[str]) -> dict[str, str]:
    """{attribute: address} for one 0.0.0.0/0 route's gateway; empty when the
    route's values already say it uses none of the resources in the plan."""

    def known_id(address: str) -> str | None:
        resource = model.get(address)
        return resource.values.get("id") if resource else None

    for attr in _GATEWAY_ATTRS:
        if default.get(attr):
            return {attr: a for a in mentions if known_id(a) == default[attr]}
    unknown = [attr for attr in _GATEWAY_ATTRS if attr not in default]
    could_be = [a for a in mentions if not known_id(a)]
    if not unknown or not could_be:
        return {}
    if len(unknown) > 1 or len(could_be) > 1 or model.get(could_be[0]) is None:
        raise PlanRefused(
            f"The plan doesn't say which gateway the 0.0.0.0/0 route on {table} uses: its routes mention "
            f"{', '.join(could_be)}. Write each route as its own aws_route, naming the gateway directly.",
            table,
        )
    return {unknown[0]: could_be[0]}
