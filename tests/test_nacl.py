"""Tests for gate 6 (NACLs), mostly against the committed nacl-trap
fixture. See examples/nacl-trap/main.tf for what each of the five
instances is built to exercise; the later tests build small models by hand
for the edge cases the fixture doesn't cover.

These assert only the outcome and which gate blocks it -- never why, and
never the gate's position in the chain.
"""

from pathlib import Path

import pytest

from _build import model_of
from tfsandbox.model import load_plan
from tfsandbox.reach import to_internet

FIXTURE = Path(__file__).parent / "fixtures" / "nacl-trap.plan.json"
BROKEN_NET = Path(__file__).parent / "fixtures" / "broken-net.plan.json"


@pytest.fixture(scope="module")
def model():
    return load_plan(FIXTURE)


def test_trapped_instance_blocked_by_nacl(model):
    v = to_internet(model, "aws_instance.trapped", 443)
    assert not v.reachable
    assert v.blocked_at.name == "NACL"


def test_correct_instance_is_reachable(model):
    v = to_internet(model, "aws_instance.correct", 443)
    assert v.reachable
    # any(), not gates[-1]: pins that a NACL gate ran and passed, not that
    # it ran *last*. A reasonable implementation may evaluate NACL before
    # the security group, which would break a fixed-position check without
    # making the verdict wrong.
    assert any(g.name == "NACL" for g in v.gates)


# NACL ingress rules must be evaluated in ascending rule_no order, first
# match wins -- but nothing in this fixture's `planned_values` currently
# proves that on its own. `terraform show -json` renders repeated blocks
# like `ingress { ... }` into `planned_values` in hash order, not source
# order: aws_network_acl.shadowed's ingress list there comes out
# [100 allow, 80 allow, 90 deny], which happens to already defeat a naive
# "iterate the list, first match wins" implementation even without sorting
# by rule_no. That's accidental, not by design -- a future fixture
# regeneration could reshuffle it into an order that no longer catches that
# bug. `configuration` (unlike `planned_values`) preserves HCL source order,
# so reading rules from `configuration` instead gives ascending rule_no
# order for free, independent of this accident.
def test_shadowed_instance_is_blocked_by_nacl(model):
    v = to_internet(model, "aws_instance.shadowed", 443)
    assert not v.reachable
    assert v.blocked_at.name == "NACL"


def test_precedence_instance_is_reachable(model):
    # Ingress carries a rule_no 100 allow *and* a rule_no 200 deny for the
    # same ephemeral range. Rule number, not list position or "any deny
    # blocks", decides: 100 is lower, so the allow matches first and this
    # must be reachable despite the deny sitting right below it.
    v = to_internet(model, "aws_instance.precedence", 443)
    assert v.reachable
    assert any(g.name == "NACL" for g in v.gates)


def test_egress_blocked_instance_is_blocked_by_nacl(model):
    # Ingress here is fully correct (443 in, ephemeral range in) -- every
    # other NACL in this fixture has an identical, always-passing egress,
    # so a gate 6 that only reads ingress would call this reachable too.
    # Egress only allows port 80, though, so the outbound 443 request never
    # leaves the subnet.
    v = to_internet(model, "aws_instance.egress_blocked", 443)
    assert not v.reachable
    assert v.blocked_at.name == "NACL"


# ---- edge cases on hand-built models ----


def _public_net(ingress, egress, extra=None):
    """A public subnet that passes gates 1-5, guarded by NACL `aws_network_acl.n`
    with the given inline rules. `extra` adds more resources."""
    spec = {
        "aws_vpc.v": ({"cidr_block": "10.0.0.0/16"}, {}),
        "aws_internet_gateway.igw": ({}, {"vpc_id": ["aws_vpc.v"]}),
        "aws_subnet.s": ({"cidr_block": "10.0.1.0/24", "map_public_ip_on_launch": True}, {"vpc_id": ["aws_vpc.v"]}),
        "aws_route_table.rt": (
            {"route": [{"cidr_block": "0.0.0.0/0", "gateway_id": "aws_internet_gateway.igw"}]},
            {"vpc_id": ["aws_vpc.v"], "route": ["aws_internet_gateway.igw"]},
        ),
        "aws_route_table_association.a": (
            {}, {"subnet_id": ["aws_subnet.s"], "route_table_id": ["aws_route_table.rt"]},
        ),
        "aws_security_group.g": (
            {"egress": [{"protocol": "-1", "from_port": 0, "to_port": 0,
                         "cidr_blocks": ["0.0.0.0/0"], "security_groups": []}]},
            {"vpc_id": ["aws_vpc.v"]},
        ),
        "aws_instance.i": (
            {}, {"subnet_id": ["aws_subnet.s"], "vpc_security_group_ids": ["aws_security_group.g"]},
        ),
        "aws_network_acl.n": ({"ingress": ingress, "egress": egress}, {"vpc_id": ["aws_vpc.v"]}),
        "aws_network_acl_association.n": (
            {}, {"network_acl_id": ["aws_network_acl.n"], "subnet_id": ["aws_subnet.s"]},
        ),
    }
    spec.update(extra or {})
    return model_of(spec)


def _rule(rule_no, action, protocol, lo, hi, cidr="0.0.0.0/0"):
    return {"rule_no": rule_no, "action": action, "protocol": protocol,
            "from_port": lo, "to_port": hi, "cidr_block": cidr}


def test_no_nacl_uses_default_and_passes():
    v = to_internet(load_plan(BROKEN_NET), "aws_instance.web", 443)
    assert any(g.name == "NACL" and g.passed for g in v.gates)


def test_all_protocol_rules_allow():
    m = _public_net([_rule(100, "allow", "-1", 0, 0)], [_rule(100, "allow", "-1", 0, 0)])
    assert to_internet(m, "aws_instance.i", 443).reachable


def test_network_acl_rule_resource_deny_shadows_inline_allow():
    m = _public_net(
        [_rule(100, "allow", "tcp", 1024, 65535)],
        [_rule(100, "allow", "-1", 0, 0)],
        extra={
            "aws_network_acl_rule.deny": (
                {"rule_number": 50, "egress": False, "rule_action": "deny", "protocol": "tcp",
                 "from_port": 1024, "to_port": 65535, "cidr_block": "0.0.0.0/0"},
                {"network_acl_id": ["aws_network_acl.n"]},
            ),
        },
    )
    v = to_internet(m, "aws_instance.i", 443)
    assert v.blocked_at.name == "NACL"


def test_partial_ephemeral_range_is_blocked():
    m = _public_net([_rule(100, "allow", "tcp", 32768, 65535)], [_rule(100, "allow", "-1", 0, 0)])
    assert to_internet(m, "aws_instance.i", 443).blocked_at.name == "NACL"


def test_ephemeral_range_split_across_two_allows_passes():
    m = _public_net(
        [_rule(100, "allow", "tcp", 1024, 32767), _rule(110, "allow", "tcp", 32768, 65535)],
        [_rule(100, "allow", "tcp", 443, 443)],
    )
    assert to_internet(m, "aws_instance.i", 443).reachable


def test_nacl_gate_subject_is_the_nacl(model):
    v = to_internet(model, "aws_instance.trapped", 443)
    assert v.blocked_at.subject == "aws_network_acl.trapped"
