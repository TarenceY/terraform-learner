"""Fold each `aws_route` into the route table it points at.

A separate `aws_route` is one more entry in its table's `route` list, so the
gates only ever read one shape. Both the HCL path and the plan path call
`fold_routes` on the finished Model.

`name_inline_targets` is for the plan path only: it puts each table's gateway
back on the 0.0.0.0/0 route that uses it.
"""

from __future__ import annotations

from dataclasses import replace

from .model import Model, PlanRefused, Resource, is_type


class RouteError(ValueError):
    """An aws_route that can't be folded. `address` is the aws_route to point at."""

    def __init__(self, message: str, address: str) -> None:
        super().__init__(message)
        self.message = message
        self.address = address


_RENAMED = {"destination_cidr_block": "cidr_block", "destination_ipv6_cidr_block": "ipv6_cidr_block"}


def fold_routes(model: Model, inline_tables: set[str] | None = None) -> Model:
    """`inline_tables` (plan path): the route tables whose configuration has a
    `route` expression. Planned values can hold routes read back from state,
    so they say nothing about what was written. None (HCL path): judge by the
    table's own values."""
    routes = sorted(model.of_type("aws_route"), key=lambda r: r.address)
    if not routes:
        return model

    added: dict[str, list[dict]] = {}  # table address -> folded route dicts
    added_refs: dict[str, list[str]] = {}
    for route in routes:
        targets = route.refs.get("route_table_id")
        table = model.get(targets[0]) if targets else None
        if table is None or not is_type(table.address, "aws_route_table"):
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
            table_refs = list(resource.refs.get("route", []))
            table_refs += [a for a in added_refs[address] if a not in table_refs]
            resource = replace(resource, values=values, refs={**resource.refs, "route": table_refs})
        resources[address] = resource
    return Model(resources)


_GATEWAY_ATTRS = ("gateway_id", "nat_gateway_id")


def name_inline_targets(model: Model, inline_tables: set[str]) -> Model:
    """Write the gateway's address into each inline table's 0.0.0.0/0 route.

    A plan lists the resources a table's `route` blocks mention, but not which
    route mentions which. The routes' values narrow it down: an id read back
    from state matches one resource, and an id that isn't known yet is left out
    of the values. Raises PlanRefused when that still leaves a choice."""
    resources = dict(model.resources)
    for address in inline_tables:
        table = model.get(address)
        routes = [r for r in table.values.get("route") or [] if isinstance(r, dict)]
        named = {
            i: found for i, r in enumerate(routes)
            if r.get("cidr_block") == "0.0.0.0/0" and (found := _inline_target(model, table, r, routes))
        }
        if named:
            routes = [{**r, named[i][0]: named[i][1]} if i in named else r for i, r in enumerate(routes)]
            resources[address] = replace(table, values={**table.values, "route": routes})
    return Model(resources)


def _inline_target(model: Model, table: Resource, default: dict, routes: list[dict]) -> tuple[str, str] | None:
    """(attribute, gateway address) for one 0.0.0.0/0 route, or None when it
    uses none of the table's gateways."""
    refs = table.refs.get("route", [])
    for attr in _GATEWAY_ATTRS:
        value = default.get(attr)
        if value:
            match = [a for a in refs if (r := model.get(a)) and r.values.get("id") == value]
            return (attr, match[0]) if match else None
    unknown = [attr for attr in _GATEWAY_ATTRS if attr not in default]
    if len(unknown) != 1:
        return None
    attr = unknown[0]
    if len(refs) == 1:
        return attr, refs[0]

    # Each kind of gateway belongs in its own attribute. If no route could
    # hold it there, it was written in the other one, maybe on this route.
    other = _GATEWAY_ATTRS[attr == "gateway_id"]
    own, stray = ("aws_internet_gateway", "aws_nat_gateway") if attr == "gateway_id" else ("aws_nat_gateway", "aws_internet_gateway")
    could_be = [a for a in refs if is_type(a, own)]
    if all(other in r for r in routes):
        could_be += [a for a in refs if is_type(a, stray)]
    if len(could_be) > 1:
        raise PlanRefused(
            f"{table.address} mentions {' and '.join(could_be)}, and the plan doesn't say which one its "
            "0.0.0.0/0 route uses. Write each route as its own aws_route.",
            table.address,
        )
    return (attr, could_be[0]) if could_be else None
