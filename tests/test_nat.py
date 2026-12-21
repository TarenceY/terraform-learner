"""The road out through a NAT gateway: the NAT's own subnet needs a way out
(route table, default route, internet gateway) and a NACL that lets the
trip through. Built on examples/guarded-db."""

import json
from pathlib import Path

import pytest

from _build import example_tf
from tfsandbox.hcl import HclError, model_from_hcl
from tfsandbox.model import Model
from tfsandbox.reach import to_internet
from tfsandbox.scene import build_scene

ROOT = Path(__file__).resolve().parent.parent
TEXT = example_tf("guarded-db")


def _result(text):
    return model_from_hcl(text)


def _model(text):
    return model_from_hcl(text).model


def _swap(old, new):
    assert old in TEXT, old
    return _model(TEXT.replace(old, new, 1))


NAT_SUBNET = "  subnet_id     = aws_subnet.public.id\n}\n\nresource \"aws_network_acl\" \"db\""

model = _model(TEXT)
# the NAT sits in the db subnet, whose route table has no 0.0.0.0/0 route
moved = _swap(NAT_SUBNET, NAT_SUBNET.replace("aws_subnet.public.id", "aws_subnet.db.id"))
no_subnet = _swap(NAT_SUBNET, NAT_SUBNET.replace("  subnet_id     = aws_subnet.public.id\n", ""))
# the NAT's own subnet routes 0.0.0.0/0 to the NAT itself
loop = _swap(
    "    gateway_id = aws_internet_gateway.igw.id\n",
    "    nat_gateway_id = aws_nat_gateway.nat.id\n",
)
guarded_public = _model(
    TEXT
    + '''
resource "aws_network_acl" "public" {
  vpc_id     = aws_vpc.main.id
  subnet_ids = [aws_subnet.public.id]
  ingress {
    rule_no    = 100
    protocol   = "tcp"
    action     = "allow"
    cidr_block = "10.0.2.0/24"
    from_port  = 443
    to_port    = 443
  }
  egress {
    rule_no    = 100
    protocol   = "-1"
    action     = "allow"
    cidr_block = "0.0.0.0/0"
    from_port  = 0
    to_port    = 0
  }
}
'''
)


def scene_of(name):
    return build_scene(_result(example_tf(name)))


def gate_of(car):
    return car["blocked"]["gate"] if car["blocked"] else None


# car id -> (reachable, blocked gate), from the fixture generated before this change
fixture = {
    c["id"]: (c["reachable"], (c["blocked"] or {}).get("gate"))
    for c in json.loads((ROOT / "web" / "test" / "three-tier.scene.json").read_text())["cars"]
}


def test_nat_full_road_arrives():
    v = to_internet(model, "aws_instance.app", 443)
    assert v.reachable
    names = [g.name for g in v.gates]
    assert names.index("Gateway") + 1 == names.index("NAT subnet route")
    assert names.index("NAT subnet route") + 1 == names.index("NAT subnet NACL")
    assert names.index("NAT subnet NACL") < names.index("Security group")


def test_igw_trip_has_no_nat_gates():
    names = [g.name for g in to_internet(model, "aws_instance.web", 443).gates]
    assert "NAT subnet route" not in names and "NAT subnet NACL" not in names


def test_nat_in_private_subnet_stops():
    v = to_internet(moved, "aws_instance.app", 443)
    assert not v.reachable
    assert v.blocked_at.name == "NAT subnet route"
    assert v.blocked_at.subject == "aws_route_table.private"


def test_nat_with_no_subnet_stops():
    v = to_internet(no_subnet, "aws_instance.app", 443)
    assert v.blocked_at.name == "NAT subnet route"
    assert "no subnet" in v.blocked_at.detail


def test_nat_in_subnet_routing_to_a_nat_stops():
    v = to_internet(loop, "aws_instance.app", 443)
    assert v.blocked_at.name == "NAT subnet route"


def test_nat_subnet_nacl_blocks_reply():
    v = to_internet(guarded_public, "aws_instance.app", 443)
    assert v.blocked_at.name == "NAT subnet NACL"
    assert v.blocked_at.detail.startswith("Reply blocked")
    assert v.blocked_at.subject == "aws_network_acl.public"


@pytest.mark.parametrize("name", ["nacl-trap", "broken-net"])
def test_examples_without_nat_have_no_nat_gates(name):
    for car in scene_of(name)["cars"]:
        gates = [c["gate"] for c in car["checks"]]
        assert "NAT subnet route" not in gates and "NAT subnet NACL" not in gates


def test_examples_without_nat_unchanged():
    cars = scene_of("three-tier")["cars"]
    assert {c["id"] for c in cars} == set(fixture)
    for car in cars:
        assert (car["reachable"], gate_of(car)) == fixture[car["id"]]


def test_dangling_nat_reference_stops_instead_of_crashing():
    # a plan can name a NAT gateway that isn't in it
    dangling = Model({a: r for a, r in model.resources.items() if r.type != "aws_nat_gateway"})
    v = to_internet(dangling, "aws_instance.app", 443)
    assert not v.reachable
    assert v.blocked_at.name == "NAT subnet route"
    assert "aws_nat_gateway.nat" in v.blocked_at.detail
    assert "isn't in this plan" in v.blocked_at.detail
    assert v.blocked_at.subject == "aws_route_table.app_nat"


def test_typo_in_nat_reference_is_refused():
    typo = TEXT.replace("nat_gateway_id = aws_nat_gateway.nat.id", "nat_gateway_id = aws_nat_gateway.natt.id", 1)
    with pytest.raises(HclError) as e:
        model_from_hcl(typo)
    assert e.value.message == ('"route" on aws_route_table.app_nat uses aws_nat_gateway.natt, '
                               "which isn't declared in the root module.")
