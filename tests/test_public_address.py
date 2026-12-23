"""A server that goes out through an internet gateway needs a public IPv4
address: its own associate_public_ip_address first, then the subnet's
map_public_ip_on_launch, or an Elastic IP."""

import pytest

from _build import public_net_tf
from tfsandbox.hcl import HclError, model_from_hcl
from tfsandbox.model import PlanRefused, from_plan_dict
from tfsandbox.reach import to_internet

OPEN = '  egress {\n    from_port = 0\n    to_port = 0\n    protocol = "-1"\n    cidr_blocks = ["0.0.0.0/0"]\n  }'
SUBNET = 'resource "aws_subnet" "s" {\n'
SERVER = 'resource "aws_instance" "i" {\n'


def net(subnet="", server="", extra=""):
    text = public_net_tf(OPEN, extra).replace("  map_public_ip_on_launch = true\n", "")
    return text.replace(SUBNET, f"{SUBNET}  {subnet}\n").replace(SERVER, f"{SERVER}  {server}\n")


ON, OFF = "map_public_ip_on_launch = true", "map_public_ip_on_launch = false"
OWN_ON, OWN_OFF = "associate_public_ip_address = true", "associate_public_ip_address = false"


def eip(attr, value):
    return f'resource "aws_eip" "e" {{\n  {attr} = {value}\n}}\n'


ASSOCIATION = '''resource "aws_eip" "e" {}
resource "aws_eip_association" "a" {
  instance_id   = aws_instance.i.id
  allocation_id = aws_eip.e.id
}
'''


# ---- reading the settings ----


@pytest.mark.parametrize("text, place", [
    (net('map_public_ip_on_launch = "yes"'), SUBNET),
    (net("map_public_ip_on_launch = 1"), SUBNET),
    (net('map_public_ip_on_launch = data.aws_x.y.z', extra='data "aws_x" "y" {}'), SUBNET),
    (net(server="associate_public_ip_address = [true]"), "associate_public_ip_address = [true]"),
    (net(server='launch_template {\n    id = "lt-1"\n  }'), SERVER),
    (net(ON, 'launch_template {\n    id = "lt-1"\n  }'), SERVER),
])
def test_a_setting_that_cant_be_read_is_refused_where_it_is(text, place):
    with pytest.raises(HclError) as e:
        model_from_hcl(text)
    assert e.value.kind == "unsupported"
    assert (e.value.file, e.value.line) == ("main.tf", [line.strip() for line in text.splitlines()].index(place.strip()) + 1)


def test_a_launch_template_is_fine_when_the_server_sets_its_own_address():
    model_from_hcl(net(server=OWN_ON + '\n  launch_template {\n    id = "lt-1"\n  }'))


# ---- the check ----


@pytest.mark.parametrize("text, arrives", [
    (net(), False),
    (net(ON), True),
    (net(OFF), False),
    (net("map_public_ip_on_launch = null"), False),
    (net('map_public_ip_on_launch = "true"'), True),
    (net(server=OWN_ON), True),
    (net(ON, OWN_OFF), False),  # the server's own setting wins, both ways
    (net(OFF, OWN_ON), True),
    (net(ON, "associate_public_ip_address = null"), True),
    (net("map_public_ip_on_launch = var.on", extra='variable "on" {\n  type = bool\n  default = true\n}'), True),
    (net(extra=eip("instance", "aws_instance.i.id")), True),
    (net(ON, OWN_OFF, eip("instance", "aws_instance.i.id")), True),
    (net(extra=ASSOCIATION), True),
    (net(extra=eip("domain", '"vpc"')), False),  # an address nobody uses
    (net(extra=eip("instance", '"aws_instance.i.id"')), False),  # text, not a reference
    (net(extra=eip("network_interface", "aws_instance.i.id")), False),  # a server isn't an interface
    (net(extra=ASSOCIATION.replace("instance_id  ", "network_interface_id")), False),
    (net(extra=ASSOCIATION.replace("  allocation_id = aws_eip.e.id\n", "")), False),  # no address to give
    (net(extra=ASSOCIATION.replace("aws_eip.e.id", "aws_security_group.g.id")), False),
    (net(extra=ASSOCIATION.replace("aws_eip.e.id", '"eipalloc-1"')), True),
])
def test_an_internet_gateway_needs_a_public_address(text, arrives):
    verdict = to_internet(model_from_hcl(text).model, "aws_instance.i")
    assert verdict.reachable == arrives
    assert (verdict.blocked_at and verdict.blocked_at.name) == (None if arrives else "Public IP address")


def test_the_check_comes_right_after_the_gateway():
    names = [g.name for g in to_internet(model_from_hcl(net(ON)).model, "aws_instance.i").gates]
    assert names == ["Subnet", "Route table", "Default route", "Gateway", "Public IP address", "Security group", "NACL"]


@pytest.mark.parametrize("text, subject", [(net(), "aws_subnet.s"), (net(ON, OWN_OFF), "aws_instance.i")])
def test_a_stop_points_at_the_setting_to_change(text, subject):
    gate = to_internet(model_from_hcl(text).model, "aws_instance.i").blocked_at
    assert gate.subject == subject and gate.fix


def test_one_copys_elastic_ip_doesnt_help_the_others():
    text = net(server="count = 2", extra=eip("instance", "aws_instance.i[0].id"))
    model = model_from_hcl(text).model
    assert [to_internet(model, f"aws_instance.i[{n}]").reachable for n in (0, 1)] == [True, False]


SECOND = 'resource "aws_instance" "j" {\n  subnet_id = aws_subnet.s.id\n}\n'


@pytest.mark.parametrize("extra, address", [
    (SECOND + ASSOCIATION + ASSOCIATION.split("\n", 1)[1].replace('"a"', '"b"').replace("instance.i.", "instance.j."),
     "aws_eip_association.b"),
    ('resource "aws_eip" "e" {\n  instance = aws_instance.i.id\n}\n'
     'resource "aws_nat_gateway" "n" {\n  allocation_id = aws_eip.e.id\n  subnet_id = aws_subnet.s.id\n}\n', "aws_nat_gateway.n"),
])
def test_one_elastic_ip_given_out_twice_is_refused(extra, address):
    with pytest.raises(HclError) as e:
        model_from_hcl(net(extra=extra))
    assert (e.value.kind, e.value.address) == ("unsupported", address)
    assert e.value.line


# ---- the command line ----


def plan(server_values=None, server_config=None, subnet_values=None, extra=()):
    refs = lambda a: {"references": [f"{a}.id", a]}
    rows = [
        ("aws_vpc.v", {}, {}),
        ("aws_internet_gateway.g", {}, {"vpc_id": refs("aws_vpc.v")}),
        ("aws_subnet.s", {"map_public_ip_on_launch": False} if subnet_values is None else subnet_values, {"vpc_id": refs("aws_vpc.v")}),
        ("aws_route_table.t", {"route": [{"cidr_block": "0.0.0.0/0", "nat_gateway_id": ""}]},
         {"vpc_id": refs("aws_vpc.v"), "route": refs("aws_internet_gateway.g")}),
        ("aws_route_table_association.a", {}, {"subnet_id": refs("aws_subnet.s"), "route_table_id": refs("aws_route_table.t")}),
        ("aws_security_group.g", {"egress": [{"from_port": 0, "to_port": 0, "protocol": "-1", "cidr_blocks": ["0.0.0.0/0"], "security_groups": []}]}, {}),
        ("aws_instance.i", server_values or {}, {"subnet_id": refs("aws_subnet.s"), "vpc_security_group_ids": refs("aws_security_group.g"), **(server_config or {})}),
        *extra,
    ]
    split = [(a, *a.split("."), v, e) for a, v, e in rows]
    return {
        "planned_values": {"root_module": {"resources": [{"address": a, "type": t, "name": n, "values": v} for a, t, n, v, _ in split]}},
        "configuration": {"root_module": {"resources": [{"address": a, "type": t, "name": n, "expressions": e} for a, t, n, _, e in split]}},
    }


OWN = "associate_public_ip_address"
MAPS = {"map_public_ip_on_launch": True}
INSTANCE = {"references": ["aws_instance.i.id", "aws_instance.i"]}
EIP = {"references": ["aws_eip.e.id", "aws_eip.e"]}
ENI = {"references": ["aws_instance.i.primary_network_interface_id", "aws_instance.i"]}


@pytest.mark.parametrize("args, arrives", [
    ({}, False),
    ({"subnet_values": MAPS}, True),
    ({"server_values": {OWN: True}, "server_config": {OWN: {"constant_value": True}}}, True),
    ({"server_values": {OWN: False}, "server_config": {OWN: {"constant_value": False}}, "subnet_values": MAPS}, False),
    # read back from state, never written: only the subnet's setting counts
    ({"server_values": {OWN: True}}, False),
    ({"server_values": {OWN: False}, "subnet_values": MAPS}, True),
    ({"server_config": {OWN: {"constant_value": None}}, "subnet_values": MAPS}, True),
    ({"extra": [("aws_eip.e", {}, {"instance": INSTANCE})]}, True),
    ({"extra": [("aws_eip.e", {}, {"network_interface": ENI})]}, True),
    ({"extra": [("aws_eip.e", {}, {"network_interface": INSTANCE})]}, False),
    ({"extra": [("aws_eip.e", {}, {}), ("aws_eip_association.x", {}, {"instance_id": INSTANCE, "allocation_id": EIP})]}, True),
    ({"extra": [("aws_eip.e", {}, {}), ("aws_eip_association.x", {}, {"network_interface_id": ENI, "allocation_id": EIP})]}, True),
    ({"extra": [("aws_eip_association.x", {}, {"instance_id": INSTANCE})]}, False),
    # null is "not set", whatever state says
    ({"server_values": {OWN: True}, "server_config": {OWN: {"constant_value": None}}}, False),
    ({"server_values": {OWN: False}, "server_config": {OWN: {}}, "subnet_values": MAPS}, True),
])
def test_plan_path_checks_the_address_too(args, arrives):
    verdict = to_internet(from_plan_dict(plan(**args)), "aws_instance.i")
    assert verdict.reachable == arrives
    assert (verdict.blocked_at and verdict.blocked_at.name) == (None if arrives else "Public IP address")


@pytest.mark.parametrize("args, address", [
    ({"server_config": {OWN: {"references": ["var.on"]}}}, "aws_instance.i"),
    ({"server_config": {"launch_template": [{"id": {"constant_value": "lt-1"}}]}}, "aws_instance.i"),
    ({"subnet_values": {}}, "aws_subnet.s"),
    # an existing server: the value may be the variable's, or read back from state
    ({"server_values": {"id": "i-1", OWN: True}, "server_config": {OWN: {"references": ["var.on"]}}}, "aws_instance.i"),
    ({"server_values": {OWN: True}, "server_config": {OWN: {"constant_value": None}, "launch_template": [{}]}}, "aws_instance.i"),
    ({"extra": [("aws_instance.j", {}, {}), ("aws_eip.e", {}, {"instance": {
        "references": ["var.x", "aws_instance.j.id", "aws_instance.j", "aws_instance.i.id", "aws_instance.i"]}})]}, "aws_eip.e"),
])
def test_plan_path_refuses_what_it_cant_know(args, address):
    if address == "aws_subnet.s":
        spec = plan(**args)
        next(r for r in spec["configuration"]["root_module"]["resources"] if r["type"] == "aws_subnet")["expressions"][
            "map_public_ip_on_launch"] = {"references": ["terraform_data.x.output"]}
    else:
        spec = plan(**args)
    with pytest.raises(PlanRefused) as e:
        from_plan_dict(spec)
    assert e.value.address == address
