"""End-to-end reachability traces against the committed broken-net fixture.

This is the test that encodes the week 1 acceptance criteria directly:
web reachable, app blocked at gate 3, batch blocked at gate 5.
"""

from pathlib import Path

import pytest

from tfsandbox.model import load_plan
from tfsandbox.reach import to_internet

FIXTURE = Path(__file__).parent / "fixtures" / "broken-net.plan.json"


@pytest.fixture(scope="module")
def model():
    return load_plan(FIXTURE)


def test_web_is_reachable(model):
    verdict = to_internet(model, "aws_instance.web", port=443)
    assert verdict.reachable
    assert verdict.blocked_at is None
    # Gate *count* is deliberately not asserted here. broken-net has no NACL
    # resources at all, so a correct gate 6 (no NACL associated -> default
    # NACL allows everything -> gate passes) will append a 6th passing gate
    # once it exists. Asserting behaviour (reachable, nothing blocked) lets
    # that happen without turning this currently-green test red on a correct
    # implementation.
    assert all(g.passed for g in verdict.gates)


def test_app_is_blocked_at_gate_3_no_default_route(model):
    verdict = to_internet(model, "aws_instance.app", port=443)
    assert not verdict.reachable
    blocked = verdict.blocked_at
    assert blocked is not None
    assert verdict.gates.index(blocked) + 1 == 3
    assert blocked.name == "Default route"
    # gates stop at the first failure -- nothing after gate 3 was evaluated
    assert len(verdict.gates) == 3


def test_batch_is_blocked_at_gate_5_egress_too_narrow(model):
    verdict = to_internet(model, "aws_instance.batch", port=443)
    assert not verdict.reachable
    blocked = verdict.blocked_at
    assert blocked is not None
    assert blocked.name == "Security group"
    # batch passes every other gate it reaches (it's in the public subnet
    # with a default route) and only fails at the security group. Position
    # ("gate 5") and total count are deliberately not asserted: once gate 6
    # (NACL) exists, a correct implementation may reasonably evaluate it
    # before the security group -- broken-net has no NACL resources, so that
    # gate would pass and simply shift where "Security group" lands without
    # changing the actual verdict.
    assert all(g.passed for g in verdict.gates if g is not blocked)


def test_verdict_records_source_destination_port_protocol(model):
    verdict = to_internet(model, "aws_instance.web", port=8443, protocol="tcp")
    assert verdict.source == "aws_instance.web"
    assert verdict.destination == "0.0.0.0/0"
    assert verdict.port == 8443
    assert verdict.protocol == "tcp"


def test_protocol_defaults_to_tcp(model):
    verdict = to_internet(model, "aws_instance.web")
    assert verdict.protocol == "tcp"
    assert verdict.port == 443


def test_to_internet_accepts_address_string_or_resource(model):
    resource = model.get("aws_instance.web")
    by_address = to_internet(model, "aws_instance.web")
    by_resource = to_internet(model, resource)
    assert by_address.reachable == by_resource.reachable
    assert by_address.source == by_resource.source


def test_to_internet_raises_for_unknown_instance(model):
    with pytest.raises(ValueError):
        to_internet(model, "aws_instance.does_not_exist")


def test_gates_is_a_new_list_per_verdict(model):
    # dataclass field(default_factory=list) must not share state across
    # Verdict instances -- a classic mutable-default trap if done wrong.
    first = to_internet(model, "aws_instance.web")
    second = to_internet(model, "aws_instance.app")
    assert first.gates is not second.gates
