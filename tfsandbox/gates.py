"""The gate chain: can this EC2 instance reach the internet?

AWS answers that question by checking a chain of gates, and every gate must
say yes. `reach.to_internet()` walks gates 1-5 in order and stops at the
first failure -- a Verdict holds only the gates actually reached. Each gate
function here returns a `Gate` (the pass/fail verdict for that one hop) plus
whatever downstream data the next gate needs, so `reach.py` can thread the
chain together without re-deriving anything.

Two accepted week-1 simplifications, recorded here rather than hidden:

* Gate 2 treats "no explicit route table association" as a hard failure.
  Strictly, the subnet would fall back to the VPC's main route table, which
  *could* carry an internet route via `aws_default_route_table` /
  `aws_main_route_table_association`. That's rare in practice; this is
  intentionally the conservative call for week 1 and can be tightened later.
* Gate 5 decides "this CIDR reaches the internet" with a size heuristic
  (`/1` or larger, i.e. at least half of all IPv4 addresses). Crude, but
  adequate for now -- week 2's `between()` should replace it with a real
  containment check once destination matching against a specific host
  matters, rather than just "does this reach outward at all".
"""

from __future__ import annotations

import ipaddress
from dataclasses import dataclass, field
from typing import Any

from .model import Model, Resource

INTERNET = "0.0.0.0/0"

# /1 or larger (>= half of all IPv4 space) counts as "reaches the internet".
# See the gate 5 simplification note in the module docstring.
_INTERNET_SCALE_THRESHOLD = 2**31


@dataclass(frozen=True)
class Gate:
    name: str  # "Route table"
    passed: bool
    detail: str
    fix: str | None = None


@dataclass
class Verdict:
    source: str
    destination: str  # "0.0.0.0/0" or a resource address
    port: int
    protocol: str = "tcp"
    gates: list[Gate] = field(default_factory=list)

    @property
    def reachable(self) -> bool:
        return bool(self.gates) and all(g.passed for g in self.gates)

    @property
    def blocked_at(self) -> Gate | None:
        for gate in self.gates:
            if not gate.passed:
                return gate
        return None


# ---------------------------------------------------------------------------
# GATE 1 -- which subnet does this instance sit in?
# ---------------------------------------------------------------------------
def gate_subnet(model: Model, instance: Resource) -> tuple[Gate, Resource | None]:
    subnet_address = model.ref(instance.address, "subnet_id")
    if not subnet_address:
        return (
            Gate(
                "Subnet",
                False,
                "instance has no subnet_id reference",
                fix=f"Set subnet_id on {instance.address} to attach it to a subnet.",
            ),
            None,
        )

    subnet = model.get(subnet_address)
    if subnet is None:
        return (
            Gate(
                "Subnet",
                False,
                f"subnet_id references {subnet_address}, which is not in this plan",
                fix=f"Fix the subnet_id reference on {instance.address}, or add the missing subnet.",
            ),
            None,
        )

    az = subnet.values.get("availability_zone", "?")
    return Gate("Subnet", True, f"sits in {subnet.address} ({az})"), subnet


# ---------------------------------------------------------------------------
# GATE 2 -- which route table governs that subnet?
#
# A route table is attached to a subnet by a separate association resource,
# so this is the association pattern `referrers()` exists for.
# ---------------------------------------------------------------------------
def gate_route_table(model: Model, subnet: Resource) -> tuple[Gate, Resource | None]:
    associations = model.referrers(
        subnet.address, of_type="aws_route_table_association", via="subnet_id"
    )
    if not associations:
        return (
            Gate(
                "Route table",
                False,
                "no route table associated -- falls back to the VPC main route "
                "table, which has no internet route by default",
                fix=(
                    f"Add an aws_route_table_association linking {subnet.address} "
                    f"to a route table that has a 0.0.0.0/0 route."
                ),
            ),
            None,
        )

    rt_address = model.ref(associations[0].address, "route_table_id")
    route_table = model.get(rt_address) if rt_address else None
    if route_table is None:
        return (
            Gate(
                "Route table",
                False,
                f"{associations[0].address} does not reference a route_table_id",
                fix=f"Set route_table_id on {associations[0].address}.",
            ),
            None,
        )

    return Gate("Route table", True, f"governed by {route_table.address}"), route_table


# ---------------------------------------------------------------------------
# GATE 3 -- does that route table send 0.0.0.0/0 anywhere?
#
# The route's cidr_block is a literal you typed, so it's read straight out
# of planned_values.
# ---------------------------------------------------------------------------
def gate_default_route(model: Model, route_table: Resource) -> tuple[Gate, dict[str, Any] | None]:
    routes = route_table.values.get("route") or []
    default_route = next((r for r in routes if r.get("cidr_block") == INTERNET), None)

    if default_route is None:
        return (
            Gate(
                "Default route",
                False,
                "no 0.0.0.0/0 route",
                fix=(
                    f'Add a route in {route_table.address} with cidr_block = "0.0.0.0/0" '
                    f"pointing at an internet gateway or NAT gateway."
                ),
            ),
            None,
        )

    return Gate("Default route", True, f"{route_table.address} routes {INTERNET}"), default_route


# ---------------------------------------------------------------------------
# GATE 4 -- what kind of door does that route lead to?
#
# The gateway's id is unknown pre-apply, so this reads the *reference* on
# the route table's `route` attribute rather than any value.
# ---------------------------------------------------------------------------
def gate_gateway(model: Model, route_table: Resource) -> tuple[Gate, str | None]:
    target = model.ref(route_table.address, "route")

    if target and target.startswith("aws_internet_gateway."):
        return Gate("Gateway", True, f"{target} -- internet gateway (two-way)"), "two-way"

    if target and target.startswith("aws_nat_gateway."):
        nat = model.get(target)
        if nat is not None and nat.values.get("connectivity_type") == "private":
            return (
                Gate(
                    "Gateway",
                    False,
                    f'{target} is a NAT gateway with connectivity_type = "private" -- '
                    f"it can reach other VPC traffic but not the internet",
                    fix=(
                        f'Use connectivity_type = "public" on {target}, or route '
                        f"through an internet gateway instead."
                    ),
                ),
                None,
            )
        return Gate("Gateway", True, f"{target} -- NAT gateway (outbound only)"), "outbound-only"

    return (
        Gate(
            "Gateway",
            False,
            f"default route does not point at a usable gateway ({target or 'nothing'})",
            fix=f"Point the 0.0.0.0/0 route on {route_table.address} at an aws_internet_gateway or aws_nat_gateway.",
        ),
        None,
    )


# ---------------------------------------------------------------------------
# GATE 5 -- does the instance's firewall let the traffic out?
#
# Security groups are stateful: allow it out, and the reply comes back free,
# so there is no return-path check here.
# ---------------------------------------------------------------------------
def gate_security_group(model: Model, instance: Resource, port: int, protocol: str = "tcp") -> Gate:
    sg_addresses = instance.refs.get("vpc_security_group_ids", [])
    if not sg_addresses:
        return Gate(
            "Security group",
            False,
            "no security group attached",
            fix=f"Attach a security group to {instance.address} via vpc_security_group_ids.",
        )

    for sg_address in sg_addresses:
        sg = model.get(sg_address)
        if sg is None:
            continue
        for rule in sg.values.get("egress") or []:
            if _rule_allows(rule, port, protocol):
                return Gate(
                    "Security group",
                    True,
                    f"{sg_address} allows egress on port {port} to {INTERNET}",
                )

    return Gate(
        "Security group",
        False,
        "egress too narrow",
        fix=(
            f"Add an egress rule on {', '.join(sg_addresses)} allowing "
            f"{protocol} port {port} to 0.0.0.0/0."
        ),
    )


def _rule_allows(rule: dict[str, Any], port: int, protocol: str) -> bool:
    """Does one egress rule permit `port`/`protocol` to somewhere that
    counts as "the public internet" under the gate-5 size heuristic?"""
    rule_protocol = rule.get("protocol")

    # "-1" means all protocols, all ports.
    if rule_protocol != "-1":
        if rule_protocol != protocol:
            return False
        lo, hi = rule.get("from_port", 0), rule.get("to_port", 0)
        if not (lo <= port <= hi):
            return False

    for cidr in rule.get("cidr_blocks") or []:
        if _reaches_internet(cidr):
            return True
    return False


def _reaches_internet(cidr: str) -> bool:
    try:
        network = ipaddress.ip_network(cidr, strict=False)
    except ValueError:
        return False
    return network.num_addresses >= _INTERNET_SCALE_THRESHOLD
