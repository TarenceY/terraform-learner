"""Checks a lesson's or challenge's goals against a model.

A goal is met only by what the engine works out, never by how the text looks:

    {"kind": "trip", "source", "destination", "port", "want": "arrives" | "blocked"}
    {"kind": "has_gateway", "vpc"}   -- the VPC has an internet gateway
    {"kind": "has_route", "vpc"}     -- a route table there sends 0.0.0.0/0 to it
"""

from __future__ import annotations

from typing import Any, Callable

from . import gates, reach
from .model import ROUTE_TABLES, Model, split_address
from .scene import INTERNET


def goal_probes(goals: list[dict]) -> list[dict]:
    """The connections the goals ask about, so the page always lists them."""
    return [{k: g[k] for k in ("source", "destination", "port")} for g in goals if g["kind"] == "trip"]


def check_goals(model: Model, goals: list[dict]) -> list[dict[str, Any]]:
    return [_check(model, goal) for goal in goals]


def _check(model: Model, goal: dict) -> dict[str, Any]:
    kind = goal["kind"]
    if kind == "trip":
        return _trip(model, goal)
    if kind == "has_gateway":
        return _in_vpc(
            model, goal["vpc"], ("aws_internet_gateway",), "an internet gateway",
            lambda gateways: bool(gateways or _gateways(model, goal["vpc"])),
        )
    if kind == "has_route":
        gateways = _gateways(model, goal["vpc"])
        return _in_vpc(
            model, goal["vpc"], ROUTE_TABLES, "a route table",
            lambda tables: any(_leads_out(model, t, gateways) for t in tables),
            "There's a route table, but none of its routes sends 0.0.0.0/0 to this VPC's internet gateway.",
        )
    raise ValueError(f"unknown goal kind: {kind!r}")


def _result(met: bool, note: str | None = None) -> dict[str, Any]:
    return {"met": met, "note": note}


def _in_vpc(model: Model, vpc: str, types: tuple[str, ...], name: str, met: Callable[[list], bool], unmet: str | None = None) -> dict[str, Any]:
    """Is there such a resource in the VPC? A near miss says what's wrong."""
    if model.get(vpc) is None:
        return _result(False, f"There's no VPC called {split_address(vpc)[2]} any more.")
    found = [r for t in types for r in model.referrers(vpc, of_type=t, via="vpc_id")]
    if met(found):
        return _result(True)
    if found:
        return _result(False, unmet)
    elsewhere = any(model.of_type(t) for t in types)
    return _result(False, f"There's {name}, but its vpc_id doesn't point to this VPC." if elsewhere else None)


def _trip(model: Model, goal: dict) -> dict[str, Any]:
    source, destination = goal["source"], goal["destination"]
    for address in (source, destination):
        # A deleted server is blocked from everything; that mustn't count as "stays blocked".
        if address != INTERNET and model.get(address) is None:
            return _result(False, f"There's no server called {split_address(address)[2]} any more.")
    if destination == INTERNET:
        verdict = reach.to_internet(model, source, goal["port"])
    else:
        verdict = reach.between(model, source, destination, goal["port"])
    return _result(verdict.reachable == (goal["want"] == "arrives"))


def _gateways(model: Model, vpc: str) -> set[str]:
    return {g.address for g in model.of_type("aws_internet_gateway") if vpc in gates.attached_vpcs(model, g.address)}


def _leads_out(model: Model, table, gateways: set[str]) -> bool:
    return gates.default_route_target(model, table) in gateways
