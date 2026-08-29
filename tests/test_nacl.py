"""Failing tests for gate 6 (NACLs), against the committed nacl-trap
fixture. See examples/nacl-trap/main.tf and the "Week 2" section of the
project plan for what each of the five instances is built to exercise.

These assert only the outcome and which gate blocks it -- never why. That
is deliberate: gate 6 is the user's to implement, and the AWS semantics
behind each verdict are the thing to work out, not read off a test.
"""

from pathlib import Path

import pytest

from tfsandbox.model import load_plan
from tfsandbox.reach import to_internet

FIXTURE = Path(__file__).parent / "fixtures" / "nacl-trap.plan.json"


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
