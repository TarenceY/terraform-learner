"""The gate chain: can this EC2 instance reach the internet?

AWS answers that question by checking a chain of gates, and every gate must
say yes. `reach.to_internet()` walks the gates in order and stops at the
first failure -- a Verdict holds only the gates actually reached. Each gate
function here returns a `Gate` (the pass/fail verdict for that one hop) plus
whatever downstream data the next gate needs, so `reach.py` can thread the
chain together without re-deriving anything.

One accepted simplification, recorded here rather than hidden:

* Gate 5 decides "this CIDR reaches the internet" with a size heuristic
  (`/1` or larger, i.e. at least half of all IPv4 addresses). Crude, but
  adequate for "does this reach outward at all". `between()` uses real
  CIDR containment against the other host's subnet instead, while
  `to_internet()` keeps the size heuristic.
"""

from __future__ import annotations

import ipaddress
from collections.abc import Collection
from dataclasses import dataclass, field
from typing import Any

from .describe import sg_rule_line
from .model import ROUTE_TABLES, Model, PlanRefused, Resource, is_type
from .rules import find_nacl, nacl_rules, normalize_protocol, sg_rules

INTERNET = "0.0.0.0/0"

# The port range a reply comes back on. The real reply port is picked by the
# client's operating system, so AWS recommends allowing all of 1024-65535.
EPHEMERAL: tuple[int, int] = (1024, 65535)

# /1 or larger (>= half of all IPv4 space) counts as "reaches the internet".
# See the gate 5 simplification note in the module docstring.
_INTERNET_SCALE_THRESHOLD = 2**31


@dataclass(frozen=True)
class Gate:
    name: str  # "Route table"
    passed: bool
    detail: str
    fix: str | None = None
    subject: str | None = None  # address of the resource that decided this gate
    # On a passing security group check: the line (as describe.sg_rule_lines
    # prints it) of the rule that let the trip through. None otherwise.
    rule: str | None = None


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


def _clause(detail: str) -> str:
    """A gate's detail carried on mid-sentence: first letter lower-cased,
    unless it starts an acronym ("VPC")."""
    if len(detail) > 1 and detail[0].isupper() and not detail[1].isupper():
        return detail[0].lower() + detail[1:]
    return detail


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
                "The instance has no subnet_id reference",
                fix=f"Set subnet_id on {instance.address} to attach it to a subnet.",
                subject=instance.address,
            ),
            None,
        )

    subnet = model.get(subnet_address)
    if subnet is None:
        return (
            Gate(
                "Subnet",
                False,
                f"subnet_id references {subnet_address}, which isn't in this plan",
                fix=f"Fix the subnet_id reference on {instance.address}, or add the missing subnet.",
                subject=instance.address,
            ),
            None,
        )

    az = subnet.values.get("availability_zone")
    where = f" ({az})" if isinstance(az, str) and az else ""
    return Gate("Subnet", True, f"Sits in {subnet.address}{where}", subject=instance.address), subnet


# ---------------------------------------------------------------------------
# GATE 2 -- which route table governs that subnet?
#
# A route table is attached to a subnet by a separate association resource,
# so this is the association pattern `referrers()` exists for. A subnet with no
# association uses its VPC's main route table.
# ---------------------------------------------------------------------------
def main_route_table(model: Model, vpc: str | None) -> Resource | None:
    """The VPC's main route table, or None when the code says nothing about it:
    then it only has the route inside the VPC that AWS gives every table."""
    if vpc is None:
        return None
    for link in model.referrers(vpc, of_type="aws_main_route_table_association", via="vpc_id"):
        return model.get(link.refs["route_table_id"][0])
    return default_route_table(model, vpc)


def default_route_table(model: Model, vpc: str) -> Resource | None:
    """The route table AWS made with the VPC, or None when the code says
    nothing about it."""
    return next(iter(model.referrers(vpc, of_type="aws_default_route_table", via="vpc_id")), None)


def has_no_block(table: Resource) -> bool:
    """Is it a VPC's own table that the code only names through the VPC?
    `routes.py` makes those up, with the aws_route behind each route."""
    return "written_by" in table.values


def table_name(table: Resource) -> str:
    if not has_no_block(table):
        return table.address
    kind = "main" if table.name.startswith("main") else "default"
    return f"{table.values['vpc_id']}'s {kind} route table"


def table_subject(table: Resource) -> str:
    """The resource whose lines show the table's 0.0.0.0/0 route, or where one
    is missing."""
    if not has_no_block(table):
        return table.address
    routes = zip(table.values["route"], table.values["written_by"])
    return next((by for route, by in routes if route.get("cidr_block") == INTERNET), table.values["vpc_id"])


def gate_route_table(model: Model, subnet: Resource) -> tuple[Gate, Resource | None]:
    associations = model.referrers(
        subnet.address, of_type="aws_route_table_association", via="subnet_id"
    )
    if not associations:
        table = main_route_table(model, _names(model, subnet, "vpc_id"))
        if table is not None:
            what = table_name(table) if has_no_block(table) else f"the VPC's main route table, {table.address}"
            detail = f"No route table associated, so it uses {what}"
            return Gate("Route table", True, detail, subject=table_subject(table)), table
        return (
            Gate(
                "Route table",
                False,
                "No route table associated, so it falls back to the VPC's main route "
                "table, which has no internet route by default",
                fix=(
                    f"Add an aws_route_table_association linking {subnet.address} "
                    f"to a route table that has a 0.0.0.0/0 route."
                ),
                subject=subnet.address,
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
                f"{associations[0].address} doesn't reference a route_table_id",
                fix=f"Set route_table_id on {associations[0].address}.",
                subject=associations[0].address,
            ),
            None,
        )

    return (
        Gate("Route table", True, f"Governed by {table_name(route_table)}", subject=table_subject(route_table)),
        route_table,
    )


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
        how = "a route {} block or an aws_route"
        if has_no_block(route_table):
            how = f"an aws_route with route_table_id = {route_table.address}"
        return (
            Gate(
                "Default route",
                False,
                "No 0.0.0.0/0 route",
                fix=(
                    f"Add a 0.0.0.0/0 route to {table_name(route_table)} ({how}) "
                    f"pointing at an internet gateway or NAT gateway."
                ),
                subject=table_subject(route_table),
            ),
            None,
        )

    return (
        Gate("Default route", True, f"{table_name(route_table)} routes {INTERNET}", subject=table_subject(route_table)),
        default_route,
    )


# ---------------------------------------------------------------------------
# GATE 4 -- what kind of door does that route lead to?
#
# The gateway's id is unknown pre-apply, so the route's own gateway_id /
# nat_gateway_id holds the gateway's address instead: the HCL reader puts it
# there, and for a plan, routes.py does.
# ---------------------------------------------------------------------------
def default_route_target(model: Model, route_table: Resource) -> str | None:
    """The gateway the 0.0.0.0/0 route names itself, or None. A gateway that
    another route in the table uses never counts, nor does an internet gateway
    in nat_gateway_id. A NAT gateway in gateway_id does: AWS accepts it."""
    default = _default_route_dict(route_table) or {}
    targets = [(k, v) for k, v in default.items() if k.endswith("_id") and isinstance(v, str) and v]
    if len(targets) != 1:
        return None  # a route has exactly one target
    attr, target = targets[0]
    if target not in route_table.refs.get("route", ()):
        return None  # an id or a name typed as text, not a reference
    fits = is_type(target, "aws_nat_gateway") and attr in ("gateway_id", "nat_gateway_id")
    fits = fits or (is_type(target, "aws_internet_gateway") and attr == "gateway_id")
    return target if fits else None


def _default_route_dict(route_table: Resource) -> dict[str, Any] | None:
    routes = route_table.values.get("route") or []
    return next((r for r in routes if isinstance(r, dict) and r.get("cidr_block") == INTERNET), None)


def _written_target(default: dict[str, Any]) -> str | None:
    """What a 0.0.0.0/0 route carries as its target, usable or not."""
    return next((v for k, v in default.items() if k.endswith("_id") and isinstance(v, str) and v), None)


def gate_gateway(model: Model, route_table: Resource) -> tuple[Gate, str | None]:
    target = default_route_target(model, route_table)
    default = _default_route_dict(route_table)
    shown = target or (_written_target(default) if default else None)

    if target and is_type(target, "aws_internet_gateway"):
        stopped = _gateway_vpc_gate(model, route_table, target)
        if stopped is not None:
            return stopped, None
        return (
            Gate("Gateway", True, f"Routes to {target}, an internet gateway (two-way)", subject=table_subject(route_table)),
            "two-way",
        )

    if target and is_type(target, "aws_nat_gateway"):
        nat = model.get(target)
        if nat is not None and nat.values.get("connectivity_type") == "private":
            return (
                Gate(
                    "Gateway",
                    False,
                    f'{target} has connectivity_type = "private", so it can reach other '
                    f"networks but not the internet",
                    fix=(
                        f'Use connectivity_type = "public" on {target}, or route '
                        f"through an internet gateway instead."
                    ),
                    subject=table_subject(route_table),
                ),
                None,
            )
        return (
            Gate("Gateway", True, f"Routes to {target}, a NAT gateway (outbound only)", subject=table_subject(route_table)),
            "outbound-only",
        )

    fix = f"Point the 0.0.0.0/0 route on {table_name(route_table)} at an aws_internet_gateway or aws_nat_gateway."
    if default and is_type(default.get("nat_gateway_id") or "", "aws_internet_gateway"):
        fix = (
            f"An internet gateway goes in gateway_id, not nat_gateway_id. Change it in "
            f"the 0.0.0.0/0 route on {table_name(route_table)}."
        )
    return (
        Gate(
            "Gateway",
            False,
            f"The 0.0.0.0/0 route doesn't point at a usable gateway ({shown or 'nothing'})",
            fix=fix,
            subject=table_subject(route_table),
        ),
        None,
    )


def _gateway_vpc_gate(model: Model, route_table: Resource, gateway: str) -> Gate | None:
    """AWS attaches an internet gateway to one VPC, and it only carries that
    VPC's traffic. None when that's the route table's VPC, otherwise the
    failing Gate."""
    vpc = _names(model, route_table, "vpc_id")
    if vpc is None:
        return Gate(
            "Gateway",
            False,
            f"Can't tell which VPC {table_name(route_table)} is in: its vpc_id doesn't name one",
            fix=f"Set vpc_id on {route_table.address} to its VPC, like aws_vpc.main.id.",
            subject=table_subject(route_table),
        )
    attached = attached_vpcs(model, gateway)
    if vpc in attached:
        return None
    where = f"{gateway} is attached to {attached[0]}" if attached else f"{gateway} isn't attached to any VPC"
    return Gate(
        "Gateway",
        False,
        f"{where}, but {table_name(route_table)} is in {vpc}. An internet gateway only works for its own VPC",
        fix=f"Attach {gateway} to {vpc} with its vpc_id, or route to an internet gateway that's already attached there.",
        subject=gateway,
    )


_ID_PREFIX = {"vpc_id": "vpc-", "internet_gateway_id": "igw-"}


def attached_vpcs(model: Model, gateway: str) -> list[str]:
    """The VPC an internet gateway is attached to, by its own vpc_id or by an
    aws_internet_gateway_attachment; empty when there's none. Never more than
    one once `check_gateway_vpcs` has passed the model."""
    resource = model.get(gateway)
    if resource is None:
        return []
    links = [a for a in model.of_type("aws_internet_gateway_attachment")
             if _names(model, a, "internet_gateway_id") == gateway]
    found = [_names(model, r, "vpc_id") for r in (resource, *links)]
    return list(dict.fromkeys(v for v in found if v is not None))


def _names(model: Model, resource: Resource, attr: str) -> str | None:
    """What a vpc_id or internet_gateway_id points at: a resource's address, or
    an id that belongs to nothing in the config. None when it's not set, or is
    text that can't be an id, like a reference in quotes. A plan gives the real
    id of a resource that already exists, so that id is turned back into its
    address."""
    value = resource.values.get(attr)
    if not isinstance(value, str) or not value:
        return model.ref(resource.address, attr)
    if model.get(value) is not None:
        return value if resource.refs.get(attr) else None
    if not value.startswith(_ID_PREFIX[attr]):
        return None
    return next((r.address for r in model.resources.values() if r.values.get("id") == value), value)


def check_gateway_vpcs(model: Model, unsettled: Collection[tuple[str, str]] | None = None) -> None:
    """Raise PlanRefused when the config doesn't settle which VPC an internet
    gateway works for.

    `unsettled` (plan path): each (address, attribute) whose value the plan
    leaves open. None (HCL path): the text is all there is, so a typed id might
    be the id of a resource in the config."""
    for gateway in model.of_type("aws_internet_gateway"):
        vpcs = attached_vpcs(model, gateway.address)
        if len(vpcs) > 1:
            raise PlanRefused(
                f"{gateway.address} is attached to both {vpcs[0]} and {vpcs[1]}, but an internet gateway "
                "can only be attached to one VPC at a time.",
                gateway.address,
            )

    links = model.of_type("aws_internet_gateway_attachment")
    for table in (t for type_ in ROUTE_TABLES for t in model.of_type(type_)):
        gateway = default_route_target(model, table)
        if gateway is None or not is_type(gateway, "aws_internet_gateway"):
            continue
        open_ = [(table.address, "vpc_id"), (gateway, "vpc_id")]
        for link in links:
            open_.append((link.address, "internet_gateway_id"))
            if _names(model, link, "internet_gateway_id") == gateway:
                open_.append((link.address, "vpc_id"))
        for address, attr in open_:
            if (address, attr) in (unsettled or ()):
                raise PlanRefused(
                    f'The plan doesn\'t say what "{attr}" on {address} is, so CloudVane can\'t tell which VPC '
                    f"{gateway} works for. Name the resource directly.",
                    address,
                )
        if unsettled is None:
            _refuse_typed_ids(model, table, gateway, links)


def _refuse_typed_ids(model: Model, table: Resource, gateway: str, links: list[Resource]) -> None:
    vpc = _names(model, table, "vpc_id")
    attached = attached_vpcs(model, gateway)
    if vpc and attached and (model.get(vpc) is None) != (model.get(attached[0]) is None):
        raise PlanRefused(
            f"CloudVane can't tell whether {gateway} and {table_name(table)} are in the same VPC: one says {attached[0]} "
            f"and the other says {vpc}. Write both the same way, like aws_vpc.main.id.",
            gateway,
        )
    for link in links:
        target = _names(model, link, "internet_gateway_id")
        if not attached and target and model.get(target) is None:
            raise PlanRefused(
                f"CloudVane can't tell whether {link.address} attaches {gateway}: its internet_gateway_id is "
                f"{target}. Write {gateway}.id if it does.",
                link.address,
            )


# ---------------------------------------------------------------------------
# PUBLIC IP ADDRESS gate -- only for a trip through an internet gateway.
#
# An internet gateway swaps the instance's private address for its public one
# on the way out. With no public IPv4 address there's nothing to swap in, so
# no reply can find its way back. A NAT gateway uses its own address instead,
# so its trips never meet this gate.
# ---------------------------------------------------------------------------
def gate_public_address(model: Model, instance: Resource, subnet: Resource) -> Gate:
    """Does the instance get a public IPv4 address? An Elastic IP gives it
    one. Otherwise its own associate_public_ip_address decides, and when that
    isn't set, the subnet's map_public_ip_on_launch."""
    name = "Public IP address"
    eip = elastic_ips(model).get(instance.address)
    if eip is not None:
        return Gate(name, True, f"{eip.address} gives it an Elastic IP", subject=eip.address)

    own = instance.values.get("associate_public_ip_address")
    if own is not None:
        setting = f"associate_public_ip_address = {str(own).lower()} on {instance.address}"
        if own:
            return Gate(name, True, setting, subject=instance.address)
        return Gate(
            name,
            False,
            f"No public IP address: {setting}",
            fix=f"Set associate_public_ip_address = true on {instance.address}, or give it an aws_eip.",
            subject=instance.address,
        )

    if subnet.values.get("map_public_ip_on_launch"):
        return Gate(name, True, f"{subnet.address} gives its servers a public IP address", subject=subnet.address)
    return Gate(
        name,
        False,
        f"No public IP address: {subnet.address} doesn't give one out, and {instance.address} doesn't ask for one",
        fix=(
            f"Set map_public_ip_on_launch = true on {subnet.address}, or "
            f"associate_public_ip_address = true on {instance.address}."
        ),
        subject=subnet.address,
    )


def elastic_ips(model: Model) -> dict[str, Resource]:
    """Instance address -> the aws_eip or aws_eip_association that gives it an
    Elastic IP. One address belongs to one thing at a time, so an address an
    instance shares with anything else raises PlanRefused: the text doesn't
    say which of them ends up with it."""
    claims: list[tuple[str | None, str, Resource]] = []  # (which address, who gets it, by what)
    for eip in model.of_type("aws_eip"):
        claims += [(eip.address, holder, eip) for holder in _one_instance(eip, "instance")]
    for link in model.of_type("aws_eip_association"):
        claims += [(_allocation(link), holder, link) for holder in _one_instance(link, "instance_id")]
    for nat in model.of_type("aws_nat_gateway"):
        claims.append((_allocation(nat), nat.address, nat))

    given: dict[str, Resource] = {}
    first: dict[str, str] = {}
    for allocation, holder, by in claims:
        if allocation is None:
            continue  # it names no Elastic IP, so there's no address to give
        other = first.setdefault(allocation, holder)
        if other != holder and (is_type(other, "aws_instance") or is_type(holder, "aws_instance")):
            raise PlanRefused(
                f"{allocation} goes to both {other} and {holder}, but an Elastic IP can only be in one "
                "place at a time. Give each its own aws_eip.",
                by.address,
            )
        if is_type(holder, "aws_instance"):
            given.setdefault(holder, by)
    return given


def _one_instance(resource: Resource, attr: str) -> list[str]:
    found = [a for a in resource.refs.get(attr, ()) if is_type(a, "aws_instance")]
    if len(found) > 1:  # a plan lists both sides of a conditional
        raise PlanRefused(
            f'"{attr}" on {resource.address} could be {" or ".join(found)}, and the plan doesn\'t say which. '
            "Name one directly.",
            resource.address,
        )
    return found


def _allocation(resource: Resource) -> str | None:
    """The Elastic IP a resource's allocation_id names: an aws_eip in the
    config, or the id of one that already exists."""
    for address in resource.refs.get("allocation_id", ()):
        if is_type(address, "aws_eip"):
            return address
    value = resource.values.get("allocation_id")
    return value if isinstance(value, str) and value.startswith("eipalloc-") else None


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
            "No security group attached",
            fix=f"Attach a security group to {instance.address} via vpc_security_group_ids.",
            subject=instance.address,
        )

    for sg_address in sg_addresses:
        sg = model.get(sg_address)
        if sg is None:
            continue
        for rule in sg_rules(model, sg, "egress"):
            cidr = _rule_allows(rule, port, protocol)
            if cidr is not None:
                return Gate(
                    "Security group",
                    True,
                    f"{sg_address} allows egress on port {port} to {INTERNET}",
                    subject=sg_address,
                    rule=sg_rule_line(model, rule, "egress", cidr),
                )

    return Gate(
        "Security group",
        False,
        f"No egress rule allows {protocol} port {port} to 0.0.0.0/0",
        fix=(
            f"Add an egress rule on {', '.join(sg_addresses)} allowing "
            f"{protocol} port {port} to 0.0.0.0/0."
        ),
        subject=sg_addresses[0],
    )


def _rule_allows(rule: dict[str, Any], port: int, protocol: str) -> str | None:
    """Does one normalised egress rule (see rules.sg_rules) permit
    `port`/`protocol` to somewhere that counts as "the public internet"
    under the gate-5 size heuristic? Returns the first such CIDR in the
    rule, or None."""
    # "all" means all protocols, all ports.
    if rule["protocol"] != "all":
        if rule["protocol"] != normalize_protocol(protocol):
            return None
        if not (rule["from_port"] <= port <= rule["to_port"]):
            return None

    return next((cidr for cidr in rule["cidr_blocks"] if _reaches_internet(cidr)), None)


def _reaches_internet(cidr: str) -> bool:
    try:
        network = ipaddress.ip_network(cidr, strict=False)
    except ValueError:
        return False
    return network.num_addresses >= _INTERNET_SCALE_THRESHOLD


# ---------------------------------------------------------------------------
# GATE 6 -- does the subnet's network ACL let the request out AND the reply
# back in?
#
# NACLs are stateless: unlike a security group, they don't remember the
# request, so the reply needs its own rule in the opposite direction, on the
# ephemeral port range. Rules are checked lowest rule_no first; the first
# rule that matches decides (allow or deny), and anything unmatched hits the
# implicit final deny.
# ---------------------------------------------------------------------------
def gate_nacl(
    model: Model,
    subnet: Resource,
    port: int,
    protocol: str = "tcp",
    peer: str | None = INTERNET,
    *,
    initiator: bool = True,
    name: str = "NACL",
) -> Gate:
    """Check the NACL on `subnet` for one connection with `peer`.

    `initiator=True`: this subnet sends the request -- egress must allow
    `port` to `peer`, ingress must allow the reply on EPHEMERAL from `peer`.
    `initiator=False`: this subnet receives it -- ingress must allow `port`
    from `peer`, egress must allow the reply on EPHEMERAL to `peer`.

    `peer` is INTERNET, a CIDR, or None when the other side's CIDR is
    unknown (then only rules covering every address can match it).
    """
    nacl = find_nacl(model, subnet)
    if nacl is None:
        return Gate(name, True, f"{subnet.address} uses the VPC's default network ACL, which allows all traffic")

    proto = normalize_protocol(protocol)
    if initiator:
        legs = [("egress", port, port, "request"), ("ingress", *EPHEMERAL, "reply")]
    else:
        legs = [("ingress", port, port, "request"), ("egress", *EPHEMERAL, "reply")]

    for direction, lo, hi, leg in legs:
        failed = _nacl_leg_gate(model, nacl, name, proto, direction, lo, hi, peer, leg)
        if failed is not None:
            return failed

    return Gate(
        name,
        True,
        f"{nacl.address} allows the request on port {port} and the reply on 1024–65535",
        subject=nacl.address,
    )


def _nacl_leg_gate(
    model: Model,
    nacl: Resource,
    name: str,
    proto: str,
    direction: str,
    lo: int,
    hi: int,
    peer: str | None,
    leg: str,
) -> Gate | None:
    """Check one NACL leg. None when it passes; otherwise the failing Gate,
    with the why and fix wording shared by every NACL gate."""
    allowed, rule = _first_match_allows(nacl_rules(model, nacl, direction), proto, lo, hi, peer)
    if allowed:
        return None
    peer_label = "the internet" if peer == INTERNET else (peer or "an unknown address")
    ports = f"port {lo}" if lo == hi else f"ports {lo}–{hi}"
    towards = "to" if direction == "egress" else "from"
    if rule is not None:
        why = f"{direction} rule {rule['rule_no']} denies {proto} {ports} {towards} {peer_label}"
    else:
        why = f"no {direction} rule allows {proto} {ports} {towards} {peer_label} (implicit deny)"
    if leg == "reply":
        fix = (
            f"Add an {direction} rule to {nacl.address} allowing {proto} ports 1024–65535 "
            f"{towards} {peer_label}, numbered below any deny that matches. Network ACLs are "
            f"stateless, so the reply needs its own rule; AWS recommends the whole "
            f"1024–65535 range because the reply port depends on the client's operating system."
        )
    else:
        fix = (
            f"Add an {direction} rule to {nacl.address} allowing {proto} {ports} "
            f"{towards} {peer_label}, numbered below any deny that matches."
        )
    return Gate(name, False, f"{leg.capitalize()} blocked: {why}", fix=fix, subject=nacl.address)


def _first_match_allows(
    rules: list[dict[str, Any]], protocol: str, lo: int, hi: int, peer: str | None
) -> tuple[bool, dict[str, Any] | None]:
    """First-match evaluation over a whole port range.

    Every port in [lo, hi] must be allowed. Walk the rules in ascending
    rule_no; a rule decides only the ports still undecided. Any deny that
    touches an undecided port fails the range; once allows cover all of it,
    the range passes.
    """
    undecided = [(lo, hi)]
    for rule in rules:  # already ascending rule_no
        if not (_protocol_matches(rule, protocol) and _peer_matches(rule, peer)):
            continue
        r_lo, r_hi = (0, 65535) if rule["protocol"] == "all" else (rule["from_port"], rule["to_port"])
        if not any(a <= r_hi and r_lo <= b for a, b in undecided):
            continue
        if rule["action"] == "deny":
            return False, rule
        undecided = _subtract(undecided, (r_lo, r_hi))
        if not undecided:
            return True, rule
    return False, None  # implicit final deny ("*")


def _protocol_matches(rule: dict[str, Any], protocol: str) -> bool:
    return rule["protocol"] == "all" or rule["protocol"] == protocol


def _peer_matches(rule: dict[str, Any], peer: str | None) -> bool:
    """Does the rule's cidr_block cover the peer?"""
    try:
        rule_net = ipaddress.ip_network(rule["cidr_block"], strict=False)
    except ValueError:
        return False
    if peer is None:
        # Unknown address: only a rule covering every address surely matches.
        return rule_net.prefixlen == 0
    if peer == INTERNET:
        return _reaches_internet(rule["cidr_block"])
    try:
        peer_net = ipaddress.ip_network(peer, strict=False)
    except ValueError:
        return False
    if peer_net.version != rule_net.version:
        return False
    return peer_net.subnet_of(rule_net)


def _subtract(ranges: list[tuple[int, int]], cut: tuple[int, int]) -> list[tuple[int, int]]:
    c_lo, c_hi = cut
    out = []
    for a, b in ranges:
        if b < c_lo or a > c_hi:
            out.append((a, b))
            continue
        if a < c_lo:
            out.append((a, c_lo - 1))
        if b > c_hi:
            out.append((c_hi + 1, b))
    return out


# ---------------------------------------------------------------------------
# NAT GATEWAY gates -- only for a trip whose default route leads to a NAT
# gateway ("outbound-only"). The NAT gateway is an exit booth standing inside
# another subnet, and that subnet needs its own road out and its own NACL
# check. A trip through an internet gateway never meets these.
# ---------------------------------------------------------------------------
def gate_nat_subnet_route(model: Model, nat: Resource) -> Gate:
    """Does the subnet holding the NAT gateway have its own road to an
    internet gateway?"""
    name = "NAT subnet route"
    subnet_address = model.ref(nat.address, "subnet_id")
    subnet = model.get(subnet_address) if subnet_address else None
    fix = (
        f"Put {nat.address} in a public subnet: one whose route table sends "
        f"0.0.0.0/0 to an aws_internet_gateway."
    )
    if subnet is None:
        detail = f"{nat.address} has no subnet" if not subnet_address else (
            f"{nat.address} has no subnet: subnet_id references {subnet_address}, "
            f"which isn't in this plan"
        )
        return Gate(name, False, detail, fix=fix, subject=nat.address)

    inner, route_table = gate_route_table(model, subnet)
    if inner.passed:
        inner, _route = gate_default_route(model, route_table)
    if inner.passed:
        inner, kind = gate_gateway(model, route_table)
        if inner.passed and kind != "two-way":
            target = default_route_target(model, route_table)
            inner = Gate("Gateway", False, f"its 0.0.0.0/0 route goes to {target}, a NAT gateway, not an internet gateway")
    if not inner.passed:
        subject = table_subject(route_table) if route_table is not None else subnet.address
        if inner.subject and is_type(inner.subject, "aws_internet_gateway"):
            subject, fix = inner.subject, inner.fix  # the route is right; its gateway isn't
        return Gate(
            name,
            False,
            f"{nat.address}'s subnet {subnet.address} has no route to an internet gateway: {_clause(inner.detail)}",
            fix=fix,
            subject=subject,
        )
    return Gate(
        name,
        True,
        f"{nat.address}'s subnet {subnet.address} routes 0.0.0.0/0 to an internet gateway",
        subject=table_subject(route_table),
    )


def gate_nat_subnet_nacl(
    model: Model, nat: Resource, source_cidr: str | None, port: int, protocol: str = "tcp"
) -> Gate:
    """Does the NAT gateway's subnet NACL let the trip in from the source
    subnet and out to the internet, and the reply back both ways?"""
    name = "NAT subnet NACL"
    subnet_address = model.ref(nat.address, "subnet_id")
    subnet = model.get(subnet_address) if subnet_address else None
    if subnet is None:
        return Gate(name, False, f"{nat.address} has no subnet", subject=nat.address)

    nacl = find_nacl(model, subnet)
    if nacl is None:
        return Gate(name, True, f"{subnet.address} uses the VPC's default network ACL, which allows all traffic")

    proto = normalize_protocol(protocol)
    legs = [
        ("ingress", port, port, source_cidr, "request"),
        ("egress", port, port, INTERNET, "request"),
        ("ingress", *EPHEMERAL, INTERNET, "reply"),
        ("egress", *EPHEMERAL, source_cidr, "reply"),
    ]
    for direction, lo, hi, peer, leg in legs:
        failed = _nacl_leg_gate(model, nacl, name, proto, direction, lo, hi, peer, leg)
        if failed is not None:
            return failed

    return Gate(
        name,
        True,
        f"{nacl.address} lets the traffic through {nat.address}'s subnet: request on port {port}, "
        f"reply on 1024–65535, both ways",
        subject=nacl.address,
    )


# ---------------------------------------------------------------------------
# Server-to-server gates, used by `reach.between()`.
#
# Traffic inside one VPC always has a route (the implicit "local" route), so
# there are no route-table gates here: only "same VPC?", both security
# groups and both NACLs.
# ---------------------------------------------------------------------------
def gate_same_vpc(model: Model, src_subnet: Resource, dst_subnet: Resource) -> Gate:
    src_vpc = model.ref(src_subnet.address, "vpc_id")
    dst_vpc = model.ref(dst_subnet.address, "vpc_id")
    if src_vpc and src_vpc == dst_vpc:
        return Gate(
            "Same VPC",
            True,
            f"Both subnets are in {src_vpc}, joined by the VPC's local route",
            subject=dst_subnet.address,
        )
    if not src_vpc or not dst_vpc:
        missing = src_subnet.address if not src_vpc else dst_subnet.address
        return Gate(
            "Same VPC",
            False,
            f"Can't tell which VPC {missing} is in (no vpc_id reference)",
            fix=f"Set vpc_id on {missing} to reference its aws_vpc.",
            subject=dst_subnet.address,
        )
    return Gate(
        "Same VPC",
        False,
        f"{src_subnet.address} is in {src_vpc} but {dst_subnet.address} is in {dst_vpc}",
        fix=(
            "Traffic between VPCs needs VPC peering or a transit gateway, "
            "which CloudVane doesn't support yet."
        ),
        subject=dst_subnet.address,
    )


def gate_sg_egress_to(
    model: Model, src: Resource, dst: Resource, dst_cidr: str | None, port: int, protocol: str
) -> Gate:
    """Does one of src's security groups let the request out towards dst?"""
    return _sg_gate(model, src, dst, dst_cidr, port, protocol, "egress", "Security group")


def gate_sg_ingress_from(
    model: Model, dst: Resource, src: Resource, src_cidr: str | None, port: int, protocol: str
) -> Gate:
    """Does one of dst's security groups let the request in from src?
    Security groups are stateful, so the reply needs no rule."""
    return _sg_gate(model, dst, src, src_cidr, port, protocol, "ingress", "Security group (destination)")


def _sg_gate(
    model: Model,
    owner: Resource,
    peer: Resource,
    peer_cidr: str | None,
    port: int,
    protocol: str,
    direction: str,
    name: str,
) -> Gate:
    owner_groups = owner.refs.get("vpc_security_group_ids", [])
    peer_groups = set(peer.refs.get("vpc_security_group_ids", []))
    towards = "to" if direction == "egress" else "from"
    if not owner_groups:
        return Gate(
            name,
            False,
            "No security group attached",
            fix=f"Attach a security group to {owner.address} via vpc_security_group_ids.",
            subject=owner.address,
        )

    proto = normalize_protocol(protocol)
    for sg_address in owner_groups:
        sg = model.get(sg_address)
        if sg is None:
            continue
        for rule in sg_rules(model, sg, direction):
            if not _rule_covers_port(rule, port, proto):
                continue
            match = _rule_matches_peer(rule, sg_address, peer_groups, peer_cidr)
            if match:
                how, token = match
                return Gate(
                    name,
                    True,
                    f"{sg_address} allows {direction} on {proto} port {port} {towards} {peer.address} ({how})",
                    subject=sg_address,
                    rule=sg_rule_line(model, rule, direction, token),
                )

    cidr_note = "" if peer_cidr else f" ({peer.address}'s subnet CIDR is unknown, so only group references can match)"
    return Gate(
        name,
        False,
        f"No {direction} rule on {', '.join(owner_groups)} allows {proto} port {port} "
        f"{towards} {peer.address}{cidr_note}",
        fix=(
            f"Add an {direction} rule on {owner_groups[0]} allowing {proto} port {port} "
            f"{towards} {peer.address}'s security group"
            + (f" or its subnet CIDR {peer_cidr}." if peer_cidr else ".")
        ),
        subject=owner_groups[0],
    )


def _rule_covers_port(rule: dict[str, Any], port: int, protocol: str) -> bool:
    if rule["protocol"] == "all":
        return True
    return rule["protocol"] == protocol and rule["from_port"] <= port <= rule["to_port"]


def _rule_matches_peer(
    rule: dict[str, Any], sg_address: str, peer_groups: set[str], peer_cidr: str | None
) -> tuple[str, str] | None:
    """How the rule reaches the peer, and the matched peer token (the CIDR,
    the group address, or "self"); None if it doesn't."""
    if peer_cidr is not None:
        for cidr in rule["cidr_blocks"]:
            if _cidr_contains(cidr, peer_cidr):
                return f"CIDR {cidr} contains {peer_cidr}", cidr
    shared = sorted(peer_groups.intersection(rule["security_groups"]))
    if shared:
        return f"by reference to {shared[0]}", shared[0]
    if rule["self"] and sg_address in peer_groups:
        return "self: both use this group", "self"
    return None


def _cidr_contains(outer: str, inner: str) -> bool:
    try:
        outer_net = ipaddress.ip_network(outer, strict=False)
        inner_net = ipaddress.ip_network(inner, strict=False)
    except ValueError:
        return False
    return outer_net.version == inner_net.version and inner_net.subnet_of(outer_net)
