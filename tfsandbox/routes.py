"""Fold each `aws_route` into the route table it points at.

A separate `aws_route` is one more entry in its table's `route` list, so the
gates only ever read one shape. Both the HCL path and the plan path call
`fold_routes` on the finished Model.
"""

from __future__ import annotations

from dataclasses import replace

from .model import Model, Resource, is_type


class RouteError(ValueError):
    """An aws_route that can't be folded. `address` is the aws_route to point at."""

    def __init__(self, message: str, address: str) -> None:
        super().__init__(message)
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
