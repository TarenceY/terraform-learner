"""Plain summaries of security group and NACL rules, for the scene.

Everything here reads rules through `rules.sg_rules` / `rules.nacl_rules`,
the same functions the verdicts use, so a drawing can't disagree with the
engine. Security-group "anything" is IPv4 only: a rule counts only when its
protocol is all and `0.0.0.0/0` is among its CIDR blocks.
"""

from __future__ import annotations

from typing import Any, Literal

from .model import Model, Resource, split_address
from .rules import Direction, nacl_rules, sg_rules

Light = Literal["anything", "some", "nothing"]

ANYWHERE = "0.0.0.0/0"


def sg_light(model: Model, sgs: list[Resource], direction: Direction) -> Light:
    """How much a server's groups let through, groups combined as AWS does."""
    any_rule = False
    for sg in sgs:
        for rule in sg_rules(model, sg, direction):
            any_rule = True
            if rule["protocol"] == "all" and ANYWHERE in rule["cidr_blocks"]:
                return "anything"
    return "some" if any_rule else "nothing"


def _what(protocol: str, from_port: int, to_port: int) -> str:
    if protocol == "all":
        return "all traffic"
    if protocol == "icmp":
        return "icmp"
    if from_port == to_port:
        return f"{protocol} {from_port}"
    return f"{protocol} {from_port}-{to_port}"


def sg_rule_lines(model: Model, sg: Resource, direction: Direction) -> list[str]:
    lines: list[str] = []
    for rule in sg_rules(model, sg, direction):
        peers = list(rule["cidr_blocks"]) + list(rule["security_groups"])
        if rule["self"]:
            peers.append("self")
        lines += [sg_rule_line(model, rule, direction, peer) for peer in peers]
    return lines


def sg_rule_line(model: Model, rule: dict[str, Any], direction: Direction, peer: str) -> str:
    """One rule line for one peer, as `sg_rule_lines` prints it. `peer` is a
    CIDR from the rule, a group address from it, or "self"."""
    joiner = " from " if direction == "ingress" else " to "
    what = _what(rule["protocol"], rule["from_port"], rule["to_port"])
    if peer == "self":
        label = "itself"
    elif peer in rule["security_groups"]:
        label = _name(model, peer)
    else:
        label = peer
    return what + joiner + label


def _name(model: Model, address: str) -> str:
    resource = model.get(address)
    return resource.name if resource is not None else split_address(address)[2]


def nacl_allows_all(model: Model, nacl: Resource) -> bool:
    """True when, both ways, an allow-everything rule has no deny ahead of it."""
    for direction in ("ingress", "egress"):
        rules = nacl_rules(model, nacl, direction)
        catch_all = next(
            (r for r in rules
             if r["action"] == "allow" and r["protocol"] == "all" and r["cidr_block"] == ANYWHERE),
            None,
        )
        if catch_all is None:
            return False
        if any(r["action"] == "deny" and r["rule_no"] < catch_all["rule_no"] for r in rules):
            return False
    return True


def nacl_rule_lines(model: Model, nacl: Resource, direction: Direction) -> list[str]:
    joiner = "from" if direction == "ingress" else "to"
    lines = [
        f"{r['rule_no']} {r['action']} "
        f"{_what(r['protocol'], r['from_port'], r['to_port'])} {joiner} {r['cidr_block']}"
        for r in nacl_rules(model, nacl, direction)
    ]
    lines.append("* deny all traffic")
    return lines
