"""Turn a config into a scene: JSON the front end only draws.

The page shows it as a town: the VPC is the town, each subnet a neighbourhood,
an EC2 instance a building, its route table the road signs, a 0.0.0.0/0 route
the road out of town, the internet gateway the town gate, a NAT gateway an
exit booth, a security group a turnstile and a NACL a fence. Each trip is one connection attempt (a probe). The JSON keeps its
original field names (cities, districts, buildings, doors, cars). Every
verdict here comes from the engine (`reach.to_internet` / `reach.between`);
this module only arranges the results.
"""

from __future__ import annotations

from typing import Any

from . import describe, gates
from .gates import Gate, Verdict
from .hcl import HclResult
from .model import Model, Resource, address_parts
from .reach import between, to_internet
from .rules import find_nacl, sg_rules

INTERNET_PROBE_PORTS = (443, 80, 22)
MAX_CARS = 60

INTERNET = "internet"

# Placeholders for buildings and districts that have nowhere to sit, so the
# picture can still show them (their cars stop at the first gate anyway).
_NO_CITY = "(no VPC)"
_NO_DISTRICT = "(no subnet)"


# ---------------------------------------------------------------------------
# probes
# ---------------------------------------------------------------------------
def probes_for(model: Model) -> list[tuple[str, str, int]]:
    """The default connection attempts for a config.

    Each instance tries the internet on 443, 80 and 22. Each ordered pair
    (a, b) tries every distinct port b's security groups open to anyone
    (one probe per rule `from_port`; "all protocols" rules and port 0 are
    skipped). Sorted by source, then destination, then port -- with the
    internet's ports kept in 443, 80, 22 order.
    """
    instances = sorted(r.address for r in model.of_type("aws_instance"))
    probes: list[tuple[str, str, int]] = []
    for src in instances:
        for port in INTERNET_PROBE_PORTS:
            probes.append((src, INTERNET, port))
        for dst in instances:
            if dst == src:
                continue
            for port in _open_ports(model, model.get(dst)):
                probes.append((src, dst, port))
    order = {p: i for i, p in enumerate(INTERNET_PROBE_PORTS)}
    probes.sort(key=lambda p: (p[0], p[1], order.get(p[2], 0) if p[1] == INTERNET else p[2]))
    return probes


def _open_ports(model: Model, instance: Resource) -> list[int]:
    ports: set[int] = set()
    for sg_address in instance.refs.get("vpc_security_group_ids", []):
        sg = model.get(sg_address)
        if sg is None:
            continue
        for rule in sg_rules(model, sg, "ingress"):
            if rule["protocol"] != "all" and rule["from_port"] > 0:
                ports.add(rule["from_port"])
    return sorted(ports)


# ---------------------------------------------------------------------------
# plain-English explanations
# ---------------------------------------------------------------------------
_EXPLANATIONS: dict[str, tuple[str, str]] = {
    "Subnet": (
        "This server isn't in any subnet, so no traffic can start from it.",
        "A subnet is drawn as a neighbourhood because every building (server) has to "
        "stand in one before any trip can start. This server has no neighbourhood, "
        "so the trip never leaves.",
    ),
    "Destination subnet": (
        "The destination server isn't in any subnet, so no traffic can arrive there.",
        "A subnet is drawn as a neighbourhood because every building (server) has to "
        "stand in one to be reached. The destination has no neighbourhood, so the "
        "trip has nowhere to arrive.",
    ),
    "Route table": (
        "This subnet has no route table association, so it uses the VPC's main route "
        "table, which has no route to the internet.",
        "A route table is drawn as road signs because it tells traffic which way to "
        "go. This neighbourhood has no road signs of its own, and the town's shared "
        "signs point nowhere useful.",
    ),
    "Default route": (
        "The subnet's route table has no 0.0.0.0/0 route, so traffic heading for the "
        "internet has no next hop.",
        "A 0.0.0.0/0 route is drawn as the road out of town because it is the one "
        "that catches everything not found nearby. Without that route, a trip "
        "heading for the internet has no road to take.",
    ),
    "Gateway": (
        "The 0.0.0.0/0 route doesn't reach a working internet gateway or public NAT "
        "gateway: it points at neither, or at an internet gateway that isn't attached "
        "to this VPC.",
        "An internet gateway is drawn as the town gate because it is the one opening "
        "in the town's wall. The road out of town has to end at a working gate, and "
        "this one doesn't.",
    ),
    "Public IP address": (
        "This server has no public IPv4 address. An internet gateway only carries "
        "traffic for servers that have one, because replies from the internet need "
        "a public address to come back to.",
        "A public IPv4 address is like the return address on a letter. Without one, "
        "nobody outside town knows where to send the reply.",
    ),
    "NAT subnet route": (
        "The NAT gateway sits inside another subnet. That subnet needs its own "
        "0.0.0.0/0 route to an internet gateway, or the NAT gateway leads nowhere.",
        "A NAT gateway is drawn as an exit booth because private traffic goes "
        "through it to get out. The booth stands in another neighbourhood, and that "
        "neighbourhood needs its own road out of town, or the booth leads nowhere.",
    ),
    "NAT subnet NACL": (
        "The NAT gateway's subnet has a network ACL that must allow traffic in from "
        "your subnet and out to the internet, and the replies back both ways. Each "
        "of those needs its own rule.",
        "A network ACL is drawn as a fence because a fence has no memory: it checks "
        "every traveller each time they pass. So the booth's neighbourhood needs a "
        "rule for each direction, replies included.",
    ),
    "Same VPC": (
        "The two servers are in different VPCs, which have no route between them "
        "unless you link them (VPC peering or a transit gateway). CloudVane can't "
        "check those links yet.",
        "A VPC is drawn as a town because it is a separate place with its own "
        "roads. Two towns have no road between them unless you build one, and "
        "CloudVane can't see that road yet.",
    ),
    "Security group": (
        "The server's security group won't let this traffic out: no outbound rule "
        "allows this port to this destination. Security groups are stateful, so an "
        "allowed request's reply needs no rule of its own.",
        "A security group is drawn as a turnstile because a turnstile remembers "
        "you: once it let you out, it lets you back in. Security groups are "
        "stateful the same way.",
    ),
    "Security group (destination)": (
        "The destination's security group won't let this traffic in: no inbound rule "
        "allows this port from where it started. Security groups are stateful, so "
        "the reply would need no rule of its own.",
        "A security group is drawn as a turnstile because a turnstile remembers "
        "you: once it let you in, it lets you back out. Security groups are "
        "stateful the same way.",
    ),
    "NACL": (
        "The subnet's network ACL stopped this traffic. A network ACL is stateless, "
        "so the reply needs its own rule, on the reply ports 1024–65535.",
        "A network ACL is drawn as a fence because a fence has no memory: it checks "
        "you on the way out and again on the way back, so the reply needs its own "
        "rule. This is where the town picture bends: in real AWS the reply is a "
        "separate stream of packets, not the same traveller coming home.",
    ),
    "NACL (destination)": (
        "The destination subnet's network ACL stopped this traffic. A network ACL is "
        "stateless, so the reply needs its own rule, on the reply ports 1024–65535.",
        "A network ACL is drawn as a fence because a fence has no memory: it checks "
        "you on the way in and again on the way back out, so the reply needs its own "
        "rule. This is where the town picture bends: in real AWS the reply is a "
        "separate stream of packets, not the same traveller coming home.",
    ),
}


def explain(gate: Gate) -> str:
    """The AWS reason a gate stopped a trip, in AWS words only (fallback: the
    gate's own detail)."""
    pair = _EXPLANATIONS.get(gate.name)
    return pair[0] if pair else gate.detail


def analogy_for(gate: Gate) -> str | None:
    """Why the picture draws this gate the way it does, or None if unwritten."""
    pair = _EXPLANATIONS.get(gate.name)
    return pair[1] if pair else None


# ---------------------------------------------------------------------------
# the scene
# ---------------------------------------------------------------------------
def build_scene(
    result: HclResult, extra_probes: list[dict] | None = None, max_cars: int = MAX_CARS
) -> dict[str, Any]:
    model = result.model

    cities = [_city(model, vpc) for vpc in model.of_type("aws_vpc")]
    city_ids = {c["id"] for c in cities}

    districts = []
    for subnet in model.of_type("aws_subnet"):
        district = _district(model, subnet)
        if district["city"] not in city_ids:
            district["city"] = _NO_CITY
        districts.append(district)
    district_ids = {d["id"] for d in districts}

    buildings = []
    for instance in model.of_type("aws_instance"):
        building = _building(model, result, instance)
        if building["district"] not in district_ids:
            building["district"] = _NO_DISTRICT
        buildings.append(building)

    if any(b["district"] == _NO_DISTRICT for b in buildings):
        districts.append(
            {"id": _NO_DISTRICT, "city": _NO_CITY, "label": "No subnet", "cidr": None,
             "public": False, "guard": None,
             "exit": {"kind": None, "via": None, "route_table": None}}
        )
    if any(d["city"] == _NO_CITY for d in districts):
        cities.append({"id": _NO_CITY, "label": "No VPC", "cidr": None, "gate": None})

    probes: list[tuple[str, str, int]] = []
    for p in extra_probes or []:
        probe = (str(p["source"]), str(p["destination"]), int(p["port"]))
        # A server can be deleted after a connection to it was added.
        if probe not in probes and all(end == INTERNET or model.get(end) for end in probe[:2]):
            probes.append(probe)
    for probe in probes_for(model):
        if probe not in probes:
            probes.append(probe)

    total = len(probes)
    cars = [_car(model, result, *probe) for probe in probes[:max_cars]]

    return {
        "cities": cities,
        "districts": districts,
        "buildings": buildings,
        "gateways": _gateways(model, districts),
        "guard_rules": _guard_rules(model, result, districts),
        "cars": cars,
        "ignored": list(result.ignored),
        "truncated": {"shown": len(cars), "total": total} if total > max_cars else None,
    }


def _label(resource: Resource, clash: set[str] | None = None) -> str:
    tags = resource.values.get("tags")
    if isinstance(tags, dict) and isinstance(tags.get("Name"), str):
        label = tags["Name"]
    else:
        label = resource.name
    if clash and resource.address in clash:
        parts = address_parts(resource.address)
        last = parts[-1]
        if last.endswith("]") and "[" in last:
            index = last[last.index("["):]
            if not label.endswith(index):
                label = f"{label}{index}"
        modules = [parts[i + 1] for i in range(0, len(parts) - 2, 2) if parts[i] == "module"]
        if modules:
            return f"{modules[-1]} \u00b7 {label}"
    return label


def _city(model: Model, vpc: Resource) -> dict[str, Any]:
    igws = [g for g in model.of_type("aws_internet_gateway") if vpc.address in gates.attached_vpcs(model, g.address)]
    return {
        "id": vpc.address,
        "label": _label(vpc),
        "cidr": vpc.values.get("cidr_block"),
        "gate": igws[0].address if igws else None,
    }


def _district(model: Model, subnet: Resource) -> dict[str, Any]:
    nacl = find_nacl(model, subnet)
    exit_ = _exit(model, subnet)
    return {
        "id": subnet.address,
        "city": model.ref(subnet.address, "vpc_id"),
        "label": _label(subnet),
        "cidr": subnet.values.get("cidr_block"),
        "public": exit_["kind"] == "two-way",
        "guard": nacl.address if nacl else None,
        "exit": exit_,
    }


def _exit(model: Model, subnet: Resource) -> dict[str, Any]:
    """The road out of a subnet: which gateway its 0.0.0.0/0 route reaches.

    kind is "two-way" (internet gateway), "outbound-only" (public NAT gateway)
    or None when there is no road to draw.
    """
    none: dict[str, Any] = {"kind": None, "via": None, "route_table": None}
    gate, route_table = gates.gate_route_table(model, subnet)
    if not gate.passed or route_table is None:
        return none
    # None for the main table that has no block of its own: the card names it.
    shown = none["route_table"] = None if gates.has_no_block(route_table) else route_table.address
    gate, _ = gates.gate_default_route(model, route_table)
    if not gate.passed:
        return none
    gate, kind = gates.gate_gateway(model, route_table)
    via = gates.default_route_target(model, route_table)
    if not gate.passed or kind is None or not via:
        return none
    if kind == "outbound-only" and model.get(via) is None:
        return none  # a NAT gateway missing from the plan: no road to draw
    return {"kind": kind, "via": via, "route_table": shown}


def _gateways(model: Model, districts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    named = {d["exit"]["via"] for d in districts if d["exit"]["via"]}
    out = []
    for nat in model.of_type("aws_nat_gateway"):
        if nat.address in named:
            out.append({"id": nat.address, "kind": "nat", "district": model.ref(nat.address, "subnet_id")})
    return out


def _private_ip(instance: Resource) -> str | None:
    ip = instance.values.get("private_ip")
    return ip if isinstance(ip, str) else None


def _building(model: Model, result: HclResult, instance: Resource) -> dict[str, Any]:
    addresses = list(instance.refs.get("vpc_security_group_ids", []))
    sgs = [sg for sg in (model.get(a) for a in addresses) if sg is not None]
    groups = [
        {
            "id": sg.address,
            "label": sg.name,
            "rules_in": describe.sg_rule_lines(model, sg, "ingress"),
            "rules_out": describe.sg_rule_lines(model, sg, "egress"),
            "lines": _lines(result, sg.address),
        }
        for sg in sgs
    ]
    return {
        "id": instance.address,
        "district": model.ref(instance.address, "subnet_id"),
        "label": _label(instance, result.labels_clash),
        "private_ip": _private_ip(instance),
        "doors": addresses,
        "gate": {
            "inbound": describe.sg_light(model, sgs, "ingress"),
            "outbound": describe.sg_light(model, sgs, "egress"),
            "groups": groups,
        },
    }


def _guard_rules(model: Model, result: HclResult, districts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    seen: set[str] = set()
    for d in districts:
        nacl = model.get(d["guard"]) if d["guard"] else None
        if nacl is None or nacl.address in seen:
            continue
        seen.add(nacl.address)
        out.append(
            {
                "id": nacl.address,
                "allows_all": describe.nacl_allows_all(model, nacl),
                "rules_in": describe.nacl_rule_lines(model, nacl, "ingress"),
                "rules_out": describe.nacl_rule_lines(model, nacl, "egress"),
                "lines": _lines(result, nacl.address),
            }
        )
    return out


def _lines(result: HclResult, address: str) -> dict[str, Any] | None:
    span = result.spans.get(address)
    return {"file": span[0], "first": span[1], "last": span[2]} if span else None


def _car(model: Model, result: HclResult, source: str, destination: str, port: int) -> dict[str, Any]:
    verdict: Verdict
    if destination == INTERNET:
        verdict = to_internet(model, source, port)
    else:
        verdict = between(model, source, destination, port)

    blocked = None
    gate = verdict.blocked_at
    if gate is not None:
        blocked = {
            "gate": gate.name,
            "subject": gate.subject,
            "explanation": explain(gate),
            "analogy": analogy_for(gate),
            "detail": gate.detail,
            "fix": gate.fix,
            "lines": _lines(result, gate.subject) if gate.subject else None,
        }

    return {
        "id": f"{source}>{destination}:{port}",
        "source": source,
        "destination": destination,
        "port": port,
        "protocol": verdict.protocol,
        "reachable": verdict.reachable,
        "checks": [
            {"gate": g.name, "passed": g.passed, "detail": g.detail, "subject": g.subject, "rule": g.rule}
            for g in verdict.gates
        ],
        "blocked": blocked,
    }
