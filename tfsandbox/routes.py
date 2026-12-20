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


def fold_routes(model: Model) -> Model:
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
        inline = table.values.get("route")
        if isinstance(inline, list) and inline:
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
            values = {**resource.values, "route": list(resource.values.get("route") or []) + added[address]}
            table_refs = list(resource.refs.get("route", []))
            table_refs += [a for a in added_refs[address] if a not in table_refs]
            resource = replace(resource, values=values, refs={**resource.refs, "route": table_refs})
        resources[address] = resource
    return Model(resources)
