"""Unit tests for each gate in isolation, against the committed fixture.
end-to-end trace behaviour (which gate a whole instance is blocked at)
lives in test_reach.py -- this file is about each gate's own logic.
"""

from pathlib import Path

import pytest

from tfsandbox import gates
from tfsandbox.model import load_plan

FIXTURE = Path(__file__).parent / "fixtures" / "broken-net.plan.json"


@pytest.fixture
def model():
    # Function-scoped (not module-scoped): a couple of tests below insert
    # synthetic resources straight into model.resources to exercise the NAT
    # gateway branch, and must not leak that state into other tests.
    return load_plan(FIXTURE)


# ---- Gate 1: Subnet ----


def test_gate_subnet_passes_when_instance_has_a_subnet(model):
    instance = model.get("aws_instance.web")
    gate, subnet = gates.gate_subnet(model, instance)
    assert gate.passed
    assert gate.name == "Subnet"
    assert subnet.address == "aws_subnet.public"


def test_gate_subnet_fails_with_no_subnet_id_ref(model):
    from tfsandbox.model import Resource

    orphan = Resource(address="aws_instance.orphan", type="aws_instance", name="orphan", values={}, refs={})
    gate, subnet = gates.gate_subnet(model, orphan)
    assert not gate.passed
    assert subnet is None
    assert gate.fix is not None


# ---- Gate 2: Route table ----


def test_gate_route_table_finds_the_association(model):
    subnet = model.get("aws_subnet.private")
    gate, route_table = gates.gate_route_table(model, subnet)
    assert gate.passed
    assert route_table.address == "aws_route_table.private"


def test_gate_route_table_fails_with_no_association(model):
    from tfsandbox.model import Resource

    unassociated = Resource(address="aws_subnet.orphan", type="aws_subnet", name="orphan", values={}, refs={})
    gate, route_table = gates.gate_route_table(model, unassociated)
    assert not gate.passed
    assert route_table is None
    assert "main route table" in gate.detail


# ---- Gate 3: Default route ----


def test_gate_default_route_fails_when_route_table_has_no_internet_route(model):
    route_table = model.get("aws_route_table.private")
    gate, route = gates.gate_default_route(model, route_table)
    assert not gate.passed
    assert route is None
    assert gate.detail == "No 0.0.0.0/0 route"


def test_gate_default_route_passes_when_route_table_has_it(model):
    route_table = model.get("aws_route_table.public")
    gate, route = gates.gate_default_route(model, route_table)
    assert gate.passed
    assert route["cidr_block"] == "0.0.0.0/0"


# ---- Gate 4: Gateway ----


def test_gate_gateway_accepts_internet_gateway(model):
    route_table = model.get("aws_route_table.public")
    gate, kind = gates.gate_gateway(model, route_table)
    assert gate.passed
    assert kind == "two-way"
    assert "internet gateway" in gate.detail


def test_gate_gateway_fails_private_nat(model):
    from tfsandbox.model import Resource

    model.resources["aws_nat_gateway.private_only"] = Resource(
        address="aws_nat_gateway.private_only",
        type="aws_nat_gateway",
        name="private_only",
        values={"connectivity_type": "private"},
        refs={},
    )
    route_table_with_private_nat = Resource(
        address="aws_route_table.via_private_nat",
        type="aws_route_table",
        name="via_private_nat",
        values={"route": [{"cidr_block": "0.0.0.0/0", "nat_gateway_id": "aws_nat_gateway.private_only"}]},
        refs={"route": ["aws_nat_gateway.private_only"]},
    )
    model.resources[route_table_with_private_nat.address] = route_table_with_private_nat

    gate, kind = gates.gate_gateway(model, route_table_with_private_nat)
    assert not gate.passed
    assert kind is None
    assert "private" in gate.detail


def test_gate_gateway_accepts_public_nat(model):
    from tfsandbox.model import Resource

    model.resources["aws_nat_gateway.public_one"] = Resource(
        address="aws_nat_gateway.public_one",
        type="aws_nat_gateway",
        name="public_one",
        values={"connectivity_type": "public"},
        refs={},
    )
    route_table = Resource(
        address="aws_route_table.via_public_nat",
        type="aws_route_table",
        name="via_public_nat",
        values={"route": [{"cidr_block": "0.0.0.0/0", "nat_gateway_id": "aws_nat_gateway.public_one"}]},
        refs={"route": ["aws_nat_gateway.public_one"]},
    )
    model.resources[route_table.address] = route_table

    gate, kind = gates.gate_gateway(model, route_table)
    assert gate.passed
    assert kind == "outbound-only"


# ---- Gate 5: Security group ----


def test_gate_security_group_passes_open_egress(model):
    instance = model.get("aws_instance.web")
    gate = gates.gate_security_group(model, instance, port=443, protocol="tcp")
    assert gate.passed


def test_gate_security_group_fails_narrow_cidr(model):
    instance = model.get("aws_instance.batch")
    gate = gates.gate_security_group(model, instance, port=443, protocol="tcp")
    assert not gate.passed
    assert gate.detail == "No egress rule allows tcp port 443 to 0.0.0.0/0"


def test_gate_security_group_fails_with_no_sg_attached(model):
    from tfsandbox.model import Resource

    bare = Resource(address="aws_instance.bare", type="aws_instance", name="bare", values={}, refs={})
    gate = gates.gate_security_group(model, bare, port=443, protocol="tcp")
    assert not gate.passed
    assert "No security group" in gate.detail


def test_protocol_minus_one_matches_any_requested_protocol(model):
    # open_egress's rule is protocol "-1", from/to 0 -- must match any port.
    instance = model.get("aws_instance.web")
    gate = gates.gate_security_group(model, instance, port=9999, protocol="udp")
    assert gate.passed


# ---- Every failing gate must set `fix` ----


@pytest.mark.parametrize(
    "route_table_address,expect_fail",
    [("aws_route_table.private", True), ("aws_route_table.public", False)],
)
def test_failing_gates_always_carry_a_fix(model, route_table_address, expect_fail):
    route_table = model.get(route_table_address)
    gate, _ = gates.gate_default_route(model, route_table)
    assert gate.passed != expect_fail
    if not gate.passed:
        assert gate.fix


def test_engine_wording_uses_contractions_and_never_the_internal_name():
    import inspect
    from tfsandbox import gates, reach, scene

    for mod in (gates, reach):
        src = inspect.getsource(mod)
        for bad in ("is not in this plan", "does not reference", "does not support"):
            assert bad not in src, (mod.__name__, bad)
    assert "doesn't reference a route_table_id" in inspect.getsource(gates)
    assert "CloudVane doesn't support yet" in inspect.getsource(gates)
    for gate, texts in scene._EXPLANATIONS.items():
        for t in texts:
            assert "tfsandbox" not in t.lower(), gate
    assert "CloudVane can't" in scene._EXPLANATIONS["Same VPC"][0]
    assert "CloudVane can't" in scene._EXPLANATIONS["Same VPC"][1]


def test_gateway_seen_through_a_module_name():
    from _build import model_of

    m = model_of(
        {
            "module.net.aws_route_table.rt": (
                {"route": [{"cidr_block": "0.0.0.0/0", "gateway_id": "module.net.aws_internet_gateway.igw"}]},
                {"vpc_id": ["aws_vpc.v"], "route": ["module.net.aws_internet_gateway.igw"]},
            ),
            "module.net.aws_internet_gateway.igw": ({}, {"vpc_id": ["aws_vpc.v"]}),
        }
    )
    gate, kind = gates.gate_gateway(m, m.get("module.net.aws_route_table.rt"))
    assert gate.passed and kind == "two-way"


def test_gateway_gate_reads_default_routes_own_target():
    from _build import model_of

    model = model_of({
        "aws_internet_gateway.igw": ({}, {"vpc_id": ["aws_vpc.v"]}),
        "aws_nat_gateway.nat": ({}, {}),
        "aws_route_table.rt": (
            {"route": [
                {"cidr_block": "10.1.0.0/16", "nat_gateway_id": "aws_nat_gateway.nat"},
                {"cidr_block": "0.0.0.0/0", "gateway_id": "aws_internet_gateway.igw"},
            ]},
            {"vpc_id": ["aws_vpc.v"], "route": ["aws_nat_gateway.nat", "aws_internet_gateway.igw"]},
        ),
    })
    gate, kind = gates.gate_gateway(model, model.get("aws_route_table.rt"))
    assert gate.passed and kind == "two-way"
    assert gates.default_route_target(model, model.get("aws_route_table.rt")) == "aws_internet_gateway.igw"


def test_gate_subnet_leaves_out_an_unknown_availability_zone(model):
    subnet = model.get("aws_subnet.public")
    subnet.values["availability_zone"] = None
    gate, _ = gates.gate_subnet(model, model.get("aws_instance.web"))
    assert gate.detail == "Sits in aws_subnet.public"
    subnet.values.pop("availability_zone")
    gate, _ = gates.gate_subnet(model, model.get("aws_instance.web"))
    assert gate.detail == "Sits in aws_subnet.public"
    subnet.values["availability_zone"] = "eu-west-2a"
    gate, _ = gates.gate_subnet(model, model.get("aws_instance.web"))
    assert gate.detail == "Sits in aws_subnet.public (eu-west-2a)"
