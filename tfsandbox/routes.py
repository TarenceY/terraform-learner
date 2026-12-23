"""Fold each `aws_route` into the route table it points at.

A separate `aws_route` is one more entry in its table's `route` list, so the
gates only ever read one shape. Both the HCL path and the plan path call
`fold_routes` on the finished Model.

`name_inline_targets` is for the plan path only: it puts each table's gateway
back on the 0.0.0.0/0 route that uses it.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import replace

from .model import Model, PlanRefused, Resource, is_type


class RouteError(ValueError):
    """An aws_route that can't be folded. `address` is the aws_route to point at."""

    def __init__(self, message: str, address: str) -> None:
        super().__init__(message)
        self.message = message
        self.address = address


_GATEWAY_ATTRS = ("gateway_id", "nat_gateway_id")
_RENAMED = {"destination_cidr_block": "cidr_block", "destination_ipv6_cidr_block": "ipv6_cidr_block"}


def fold_routes(model: Model, inline_tables: Collection[str] | None = None) -> Model:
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
