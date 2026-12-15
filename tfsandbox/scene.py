"""Turn a config into a "city" scene: JSON the front end only draws.

The city metaphor: a VPC is a city, a subnet a district, an instance a
building whose doors are its security groups, an internet gateway the city
gate, a NACL the border guard at a district's edge, and route tables the
roads. Each car is one connection attempt (a probe). Every verdict here
comes from the engine (`reach.to_internet` / `reach.between`); this module
only arranges the results.
"""

from __future__ import annotations

from typing import Any

from . import gates
from .gates import Gate, Verdict
from .hcl import HclResult
from .model import Model, Resource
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
_EXPLANATIONS = {
    "Subnet": (
        "This building isn't standing in any district: the instance has no subnet, "
        "so it has no streets to drive on."
    ),
    "Destination subnet": (
        "The destination building isn't standing in any district: that instance has "
        "no subnet, so nothing can drive to it."
    ),
    "Route table": (
        "This district has no road map of its own (no route table association), so "
        "it uses the city's main map, which has no road out to the internet."
    ),
    "Default route": (
        "The district's road map has no road leading out of the city (no 0.0.0.0/0 "
        "route), so a car heading for the internet has nowhere to go."
    ),
    "Gateway": (
        "The road out of the city doesn't end at a working city gate: the 0.0.0.0/0 "
        "route doesn't point at an internet gateway or a public NAT gateway."
    ),
    "Same VPC": (
        "The two buildings are in different cities (VPCs). Cities aren't joined by any "
        "road unless you build a bridge (VPC peering or a transit gateway), and "
        "tfsandbox can't check bridges yet."
    ),
    "Security group": (
        "The building's own door (its security group) won't let this car out: no "
        "outbound rule allows this port to this destination. Doors remember who left, "
        "so once a car is let out its reply is let back in without a rule."
    ),
    "Security group (destination)": (
        "The destination building's door (its security group) won't let this car in: "
        "no inbound rule allows this port from where the car came from. Doors remember "
        "who came in, so the reply would need no rule of its own."
    ),
    "NACL": (
        "The district's border guard (its network ACL) stopped this car. The guard has "
        "no memory: letting the request out does not mean it will let the reply back "
        "in. The reply trip needs its own rule, on the reply ports 1024-65535. This is "
        "where the city picture bends: in real AWS the reply is a separate stream of "
        "packets, not the same car driving home."
    ),
    "NACL (destination)": (
        "The destination district's border guard (its network ACL) stopped this car. "
        "The guard has no memory: letting the request in does not mean it will let the "
        "reply back out. The reply trip needs its own rule, on the reply ports "
        "1024-65535. This is where the city picture bends: in real AWS the reply is a "
        "separate stream of packets, not the same car driving home."
    ),
}


def explain(gate: Gate) -> str:
    """The plain-English, city-metaphor reason a gate stopped a car."""
    return _EXPLANATIONS.get(gate.name, gate.detail)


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
        building = _building(model, instance)
        if building["district"] not in district_ids:
            building["district"] = _NO_DISTRICT
        buildings.append(building)

    if any(b["district"] == _NO_DISTRICT for b in buildings):
        districts.append(
            {"id": _NO_DISTRICT, "city": _NO_CITY, "label": "no subnet", "cidr": None,
             "public": False, "guard": None}
        )
    if any(d["city"] == _NO_CITY for d in districts):
        cities.append({"id": _NO_CITY, "label": "no VPC", "cidr": None, "gate": None})

    probes: list[tuple[str, str, int]] = []
    for p in extra_probes or []:
        probe = (str(p["source"]), str(p["destination"]), int(p["port"]))
        if probe not in probes:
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
        "cars": cars,
        "ignored": list(result.ignored),
        "truncated": {"shown": len(cars), "total": total} if total > max_cars else None,
    }


def _label(resource: Resource) -> str:
    tags = resource.values.get("tags")
    if isinstance(tags, dict) and isinstance(tags.get("Name"), str):
        return tags["Name"]
    return resource.name


def _city(model: Model, vpc: Resource) -> dict[str, Any]:
    igws = model.referrers(vpc.address, of_type="aws_internet_gateway", via="vpc_id")
    return {
        "id": vpc.address,
        "label": _label(vpc),
        "cidr": vpc.values.get("cidr_block"),
        "gate": igws[0].address if igws else None,
    }


def _district(model: Model, subnet: Resource) -> dict[str, Any]:
    nacl = find_nacl(model, subnet)
    return {
        "id": subnet.address,
        "city": model.ref(subnet.address, "vpc_id"),
        "label": _label(subnet),
        "cidr": subnet.values.get("cidr_block"),
        "public": _is_public(model, subnet),
        "guard": nacl.address if nacl else None,
    }


def _is_public(model: Model, subnet: Resource) -> bool:
    """Public = its route table sends 0.0.0.0/0 to an internet gateway."""
    gate, route_table = gates.gate_route_table(model, subnet)
    if not gate.passed:
        return False
    gate, _ = gates.gate_default_route(model, route_table)
    if not gate.passed:
        return False
    gate, kind = gates.gate_gateway(model, route_table)
    return gate.passed and kind == "two-way"


def _building(model: Model, instance: Resource) -> dict[str, Any]:
    return {
        "id": instance.address,
        "district": model.ref(instance.address, "subnet_id"),
        "label": _label(instance),
        "doors": list(instance.refs.get("vpc_security_group_ids", [])),
    }


def _car(model: Model, result: HclResult, source: str, destination: str, port: int) -> dict[str, Any]:
    verdict: Verdict
    if destination == INTERNET:
        verdict = to_internet(model, source, port)
    else:
        verdict = between(model, source, destination, port)

    blocked = None
    gate = verdict.blocked_at
    if gate is not None:
        span = result.spans.get(gate.subject) if gate.subject else None
        blocked = {
            "gate": gate.name,
            "subject": gate.subject,
            "explanation": explain(gate),
            "detail": gate.detail,
            "fix": gate.fix,
            "lines": list(span) if span else None,
        }

    return {
        "id": f"{source}>{destination}:{port}",
        "source": source,
        "destination": destination,
        "port": port,
        "protocol": verdict.protocol,
        "reachable": verdict.reachable,
        "checks": [{"gate": g.name, "passed": g.passed, "detail": g.detail} for g in verdict.gates],
        "blocked": blocked,
    }
