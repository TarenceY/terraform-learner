"""An internet gateway only carries traffic for the VPC it's attached to."""

import pytest
from tfsandbox.challenge import check_goals
from tfsandbox.hcl import HclError, model_from_hcl
from tfsandbox.model import PlanRefused, from_plan_dict
from tfsandbox.reach import to_internet
from tfsandbox.scene import build_scene

A, B = "aws_vpc.a.id", "aws_vpc.b.id"
PUBLIC, PRIVATE = "aws_instance.public", "aws_instance.private"
GATEWAY = "aws_internet_gateway.g"


def subnet(name, target):
    return f'''
resource "aws_subnet" "{name}" {{
  vpc_id                  = aws_vpc.a.id
  cidr_block              = "10.0.{len(name)}.0/24"
  map_public_ip_on_launch = {"true" if name == "public" else "false"}
}}
resource "aws_route_table_association" "{name}" {{
  subnet_id      = aws_subnet.{name}.id
  route_table_id = aws_route_table.{name}.id
}}
resource "aws_route" "{name}" {{
  route_table_id         = aws_route_table.{name}.id
  destination_cidr_block = "0.0.0.0/0"
  {target}
}}
resource "aws_instance" "{name}" {{
  subnet_id              = aws_subnet.{name}.id
  vpc_security_group_ids = [aws_security_group.all.id]
}}
'''


def net(gateway_vpc=None, *attachments, table_vpc=A):
    """Two VPCs. In the first: a public server, and a private one behind a NAT
    gateway in the public subnet. `gateway_vpc` is the gateway's vpc_id."""
    text = '''
resource "aws_vpc" "a" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_vpc" "b" {
  cidr_block = "10.1.0.0/16"
}
resource "aws_security_group" "all" {
  vpc_id = aws_vpc.a.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_nat_gateway" "n" {
  subnet_id = aws_subnet.public.id
}
'''
    text += subnet("public", "gateway_id = aws_internet_gateway.g.id")
    text += subnet("private", "nat_gateway_id = aws_nat_gateway.n.id")
    text += f'resource "aws_route_table" "public" {{\n  {f"vpc_id = {table_vpc}" if table_vpc else ""}\n}}\n'
    text += 'resource "aws_route_table" "private" {\n  vpc_id = aws_vpc.a.id\n}\n'
    text += f'resource "aws_internet_gateway" "g" {{\n  {f"vpc_id = {gateway_vpc}" if gateway_vpc else ""}\n}}\n'
    for i, (vpc, gateway) in enumerate(attachments):
        text += (f'resource "aws_internet_gateway_attachment" "t{i}" {{\n'
                 f"  vpc_id              = {vpc}\n  internet_gateway_id = {gateway}\n}}\n")
    return text


G = f"{GATEWAY}.id"
WORKS = {
    "vpc_id": net(A),
    "vpc_id read from another resource": net("aws_security_group.all.vpc_id"),
    "attachment": net(None, (A, G)),
    "both, same VPC": net(A, (A, G)),
    "the same typed id": net('"vpc-1"', table_vpc='"vpc-1"'),
}
BLOCKED = {
    "vpc_id of another VPC": net(B),
    "no VPC": net(),
    "null": net("null"),
    "attachment to another VPC": net(None, (B, G)),
    "different typed ids": net('"vpc-2"', table_vpc='"vpc-1"'),
    "table with no VPC": net(A, table_vpc=None),
    "reference in quotes": net(f'"{A}"'),
    "references in quotes on both": net(f'"{A}"', table_vpc=f'"{A}"'),
    "name in quotes": net('"aws_vpc.a"'),
    "attachment with its gateway in quotes": net(None, (A, f'"{G}"')),
}


def stops(model):
    return [v.blocked_at and v.blocked_at.name for v in (to_internet(model, s) for s in (PUBLIC, PRIVATE))]


@pytest.mark.parametrize("text", WORKS.values(), ids=WORKS)
def test_a_gateway_in_the_same_vpc_works(text):
    assert stops(model_from_hcl(text).model) == [None, None]


@pytest.mark.parametrize("text", BLOCKED.values(), ids=BLOCKED)
def test_any_other_gateway_blocks_the_trip(text):
    assert stops(model_from_hcl(text).model) == ["Gateway", "NAT subnet route"]


@pytest.mark.parametrize("server", [PUBLIC, PRIVATE])
def test_the_stop_points_at_the_gateway(server):
    gate = to_internet(model_from_hcl(net(B)).model, server).blocked_at
    assert gate.subject == GATEWAY
    assert "aws_vpc.a" in gate.fix


@pytest.mark.parametrize("text, address", [
    (net(A, (B, G)), GATEWAY),
    (net(None, (A, G), (B, G)), GATEWAY),
    (net('"vpc-1"'), GATEWAY),
    (net(A, table_vpc='"vpc-1"'), GATEWAY),
    (net(None, (A, '"igw-1"')), "aws_internet_gateway_attachment.t0"),
])
def test_text_that_doesnt_settle_the_vpc_is_refused(text, address):
    with pytest.raises(HclError) as e:
        model_from_hcl(text)
    assert (e.value.kind, e.value.address) == ("unsupported", address)
    assert e.value.line


def test_a_typed_id_that_no_route_depends_on_isnt_refused():
    model_from_hcl('resource "aws_vpc" "a" {}\nresource "aws_internet_gateway" "g" {\n  vpc_id = "vpc-1"\n}\n')


# ---- lessons and the map follow the same rule ----


@pytest.mark.parametrize("text, vpc", [(net(A), "a"), (net(B), "b"), (net(None, (A, G)), "a"), (net(None, (B, G)), "b"), (net(), None)])
def test_goals_and_the_town_gate_follow_the_attachment(text, vpc):
    result = model_from_hcl(text)
    goal = lambda kind, name: check_goals(result.model, [{"kind": kind, "vpc": f"aws_vpc.{name}"}])[0]["met"]
    assert [goal("has_gateway", n) for n in "ab"] == [vpc == "a", vpc == "b"]
    assert goal("has_route", "a") == (vpc == "a")
    scene = build_scene(result)
    assert {c["id"]: c["gate"] for c in scene["cities"]} == {
        f"aws_vpc.{n}": GATEWAY if vpc == n else None for n in "ab"}
    public = next(d for d in scene["districts"] if d["id"] == "aws_subnet.public")
    assert public["public"] == (vpc == "a")


# ---- the command line ----


def refs(*names):
    return {"references": [x for n in names for x in ((f"{n}.id", n) if n.startswith("aws_") else (n,))]}


VA, VB = refs("aws_vpc.a"), refs("aws_vpc.b")


def plan(gateway=None, table=VA, attachment=None, values=None):
    """`gateway` and `table` are vpc_id expressions, `attachment` a (vpc_id,
    internet_gateway_id) pair, `values` the planned values by address."""
    rows = {
        "aws_vpc.a": {}, "aws_vpc.b": {},
        "aws_subnet.public": {"vpc_id": VA},
        GATEWAY: {"vpc_id": gateway} if gateway else {},
        "aws_route_table.t": {"vpc_id": table},
        "aws_route.r": {"route_table_id": refs("aws_route_table.t"), "gateway_id": refs(GATEWAY)},
        "aws_route_table_association.x": {
            "subnet_id": refs("aws_subnet.public"), "route_table_id": refs("aws_route_table.t")},
        "aws_security_group.all": {},
        PUBLIC: {"subnet_id": refs("aws_subnet.public"), "vpc_security_group_ids": refs("aws_security_group.all")},
    }
    if attachment:
        rows["aws_internet_gateway_attachment.x"] = dict(zip(("vpc_id", "internet_gateway_id"), attachment))
    known = {
        "aws_subnet.public": {"map_public_ip_on_launch": True},
        "aws_route.r": {"destination_cidr_block": "0.0.0.0/0"},
        "aws_security_group.all": {"egress": [{
            "from_port": 0, "to_port": 0, "protocol": "-1", "cidr_blocks": ["0.0.0.0/0"], "security_groups": []}]},
        **(values or {}),
    }
    part = lambda key, of: {"root_module": {"resources": [
        dict(zip(("address", "type", "name"), (a, *a.split("."))), **{key: of(a)}) for a in rows]}}
    return {"planned_values": part("values", lambda a: known.get(a, {})),
            "configuration": part("expressions", rows.get)}


LOCAL = refs("local.x")
EXISTS = {"aws_vpc.a": {"id": "vpc-a"}, "aws_vpc.b": {"id": "vpc-b"}}


@pytest.mark.parametrize("args, stop", [
    ({"gateway": VA}, None),
    ({"gateway": VB}, "Gateway"),
    ({}, "Gateway"),
    ({"attachment": (VA, refs(GATEWAY))}, None),
    ({"attachment": (VB, refs(GATEWAY))}, "Gateway"),
    # ids read back from state, or typed
    ({"gateway": LOCAL, "values": {**EXISTS, GATEWAY: {"vpc_id": "vpc-a"}}}, None),
    ({"gateway": LOCAL, "values": {**EXISTS, GATEWAY: {"vpc_id": "vpc-b"}}}, "Gateway"),
    ({"gateway": {"constant_value": "vpc-9"}, "values": {GATEWAY: {"vpc_id": "vpc-9"}}}, "Gateway"),
    ({"attachment": (VA, LOCAL), "values": {
        GATEWAY: {"id": "igw-1"}, "aws_internet_gateway_attachment.x": {"internet_gateway_id": "igw-1"}}}, None),
])
def test_plan_path_checks_the_vpc_too(args, stop):
    blocked = to_internet(from_plan_dict(plan(**args)), PUBLIC).blocked_at
    assert (blocked and blocked.name) == stop


@pytest.mark.parametrize("args, address", [
    ({"gateway": LOCAL}, GATEWAY),
    ({"gateway": refs("var.x", "aws_vpc.a", "aws_vpc.b")}, GATEWAY),
    ({"gateway": VA, "table": LOCAL}, "aws_route_table.t"),
    ({"attachment": (LOCAL, refs(GATEWAY))}, "aws_internet_gateway_attachment.x"),
    ({"attachment": (VA, LOCAL)}, "aws_internet_gateway_attachment.x"),
    ({"gateway": VA, "attachment": (VB, refs(GATEWAY))}, GATEWAY),
])
def test_plan_that_doesnt_settle_the_vpc_is_refused(args, address):
    with pytest.raises(PlanRefused) as e:
        from_plan_dict(plan(**args))
    assert e.value.address == address
