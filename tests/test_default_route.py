"""The 0.0.0.0/0 route counts only the gateway it names itself: never one that
another route in the table uses, and never an internet gateway written where a
NAT gateway goes."""

import pytest

from tfsandbox import gates
from tfsandbox.challenge import check_goals
from tfsandbox.hcl import model_from_hcl
from tfsandbox.model import PlanRefused, from_plan_dict
from tfsandbox.reach import to_internet
from test_challenge import GATE, LINK, START

HAS_ROUTE = {"kind": "has_route", "vpc": "aws_vpc.town"}
ENI = "network_interface_id"
IGW = "aws_internet_gateway.gate"
NAT = "aws_nat_gateway.nat"


def table(*routes):
    """A route table written with route blocks: (cidr, attribute, value)."""
    blocks = "".join(f"  route {{\n    cidr_block = \"{c}\"\n    {a} = {v}\n  }}\n" for c, a, v in routes)
    return f'resource "aws_route_table" "public" {{\n  vpc_id = aws_vpc.town.id\n{blocks}}}\n'


def separate(*routes):
    """The same table written with aws_route resources."""
    return 'resource "aws_route_table" "public" {\n  vpc_id = aws_vpc.town.id\n}\n' + "".join(
        f'resource "aws_route" "r{i}" {{\n  route_table_id = aws_route_table.public.id\n'
        f'  destination_cidr_block = "{c}"\n  {a} = {v}\n}}\n'
        for i, (c, a, v) in enumerate(routes)
    )


WRONG = {
    "another route's gateway": [("0.0.0.0/0", ENI, '"eni-1"'), ("8.8.8.0/24", "gateway_id", f"{IGW}.id")],
    "no target of its own": [("0.0.0.0/0", ENI, "null"), ("8.8.8.0/24", "gateway_id", f"{IGW}.id")],
    "internet gateway in nat_gateway_id": [("0.0.0.0/0", "nat_gateway_id", f"{IGW}.id")],
    "gateway name in quotes": [("0.0.0.0/0", "gateway_id", f'"{IGW}.id"')],
}


@pytest.mark.parametrize("write", [table, separate])
@pytest.mark.parametrize("routes", WRONG.values(), ids=WRONG)
def test_a_gateway_the_default_route_doesnt_use_never_counts(write, routes):
    model = model_from_hcl(START + GATE + write(*routes) + LINK).model
    verdict = to_internet(model, "aws_instance.web")
    assert not verdict.reachable
    assert verdict.blocked_at.name == "Gateway"
    assert not check_goals(model, [HAS_ROUTE])[0]["met"]


def test_an_internet_gateway_in_nat_gateway_id_is_named_in_the_fix():
    model = model_from_hcl(START + GATE + table(*WRONG["internet gateway in nat_gateway_id"]) + LINK).model
    assert "gateway_id" in to_internet(model, "aws_instance.web").blocked_at.fix


# ---- the command line: a plan lists a table's gateways without saying which route uses which ----


VPC = {"vpc_id": {"references": ["aws_vpc.v.id", "aws_vpc.v"]}}


def plan(routes, refs, ids=None):
    """`routes` as planned values: a key left out is a value not known yet."""
    ids = ids or {}
    rows = [("aws_route_table.rt", {"route": routes}, {**VPC, "route": {"references": [x for r in refs for x in (f"{r}.id", r)]}})]
    rows += [(a, {"id": ids[a]} if a in ids else {}, VPC if a == IGW else {}) for a in (IGW, NAT, "aws_nat_gateway.other")]
    split = [(a, *a.split("."), v, e) for a, v, e in rows]
    return {
        "planned_values": {"root_module": {"resources": [
            {"address": a, "type": t, "name": n, "values": v} for a, t, n, v, _ in split]}},
        "configuration": {"root_module": {"resources": [
            {"address": a, "type": t, "name": n, "expressions": e} for a, t, n, _, e in split]}},
    }


def route(cidr, unknown=None, **known):
    values = {"cidr_block": cidr, "gateway_id": "", "nat_gateway_id": "", ENI: "", **known}
    values.pop(unknown, None)
    return values


@pytest.mark.parametrize("routes, refs, ids, kind", [
    ([route("0.0.0.0/0", "gateway_id")], [IGW], {}, "two-way"),
    ([route("0.0.0.0/0", "nat_gateway_id")], [NAT], {}, "outbound-only"),
    ([route("0.0.0.0/0", "gateway_id")], [NAT], {}, "outbound-only"),
    # the NAT gateway already exists, so the id not known yet is the other one
    ([route("10.1.0.0/16", nat_gateway_id="nat-1"), route("0.0.0.0/0", "gateway_id")], [NAT, IGW], {NAT: "nat-1"}, "two-way"),
    ([route("0.0.0.0/0", "gateway_id")], ["var.cidr", IGW], {}, "two-way"),
    ([route("0.0.0.0/0", gateway_id="igw-1")], [IGW], {IGW: "igw-1"}, "two-way"),
    ([route("0.0.0.0/0", "nat_gateway_id")], [IGW], {}, None),
    ([route("0.0.0.0/0", nat_gateway_id="igw-1")], [IGW], {IGW: "igw-1"}, None),
    ([route("0.0.0.0/0", gateway_id="igw-9"), route("8.8.8.0/24", "gateway_id")], [IGW], {}, None),
    ([route("0.0.0.0/0", network_interface_id="eni-1"), route("8.8.8.0/24", "gateway_id")], [IGW], {}, None),
])
def test_plan_reads_the_default_routes_own_target(routes, refs, ids, kind):
    model = from_plan_dict(plan(routes, refs, ids))
    assert gates.gate_gateway(model, model.get("aws_route_table.rt"))[1] == kind


@pytest.mark.parametrize("routes, refs", [
    ([route("0.0.0.0/0", "nat_gateway_id"), route("10.1.0.0/16", "nat_gateway_id")], [NAT, "aws_nat_gateway.other"]),
    ([route("0.0.0.0/0", "nat_gateway_id"), route("10.1.0.0/16", "nat_gateway_id")], [NAT, IGW]),
    ([route("0.0.0.0/0", "gateway_id"), route("10.1.0.0/16", "nat_gateway_id")], [NAT, IGW]),
    ([route("0.0.0.0/0", "gateway_id"), route("8.8.8.0/24", "gateway_id")], ["aws_vpn_gateway.v", IGW]),
    ([route("0.0.0.0/0", "gateway_id"), route("8.8.8.0/24", "gateway_id")], ["module.x", IGW]),
    ([route("0.0.0.0/0", "gateway_id")], ["local.gateway"]),
])
def test_plan_that_cant_say_which_gateway_is_refused(routes, refs):
    with pytest.raises(PlanRefused) as e:
        from_plan_dict(plan(routes, refs))
    assert e.value.address == "aws_route_table.rt"


def test_plan_aws_route_that_could_use_either_gateway_is_refused():
    spec = plan([], [])
    spec["planned_values"]["root_module"]["resources"].append(
        {"address": "aws_route.r", "type": "aws_route", "name": "r", "values": {"destination_cidr_block": "0.0.0.0/0"}})
    rows = spec["configuration"]["root_module"]["resources"]
    rows[0]["expressions"] = {}
    rows.append({"address": "aws_route.r", "type": "aws_route", "name": "r", "expressions": {
        "route_table_id": {"references": ["aws_route_table.rt.id", "aws_route_table.rt"]},
        "gateway_id": {"references": ["var.x", f"{IGW}.id", IGW, f"{NAT}.id", NAT]}}})
    with pytest.raises(PlanRefused) as e:
        from_plan_dict(spec)
    assert e.value.address == "aws_route.r"
