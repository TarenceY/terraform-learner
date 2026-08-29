"""Failing tests for between() (server-to-server reachability), against
the committed three-tier fixture. See examples/three-tier/main.tf and the
"Week 2" section of the project plan for what web/app/db are built to
exercise.

between() is currently a stub that always raises NotImplementedError --
these tests describe its intended contract on the three-tier fixture and
start passing once it's implemented. As in test_nacl.py, only the outcome
and the blocking gate are asserted, never why.
"""

from pathlib import Path

import pytest

from tfsandbox.model import load_plan
from tfsandbox.reach import between

FIXTURE = Path(__file__).parent / "fixtures" / "three-tier.plan.json"


@pytest.fixture(scope="module")
def model():
    return load_plan(FIXTURE)


def test_web_can_reach_app_on_8080(model):
    v = between(model, "aws_instance.web", "aws_instance.app", 8080)
    assert v.reachable
    assert v.blocked_at is None


def test_app_can_reach_db_on_5432(model):
    v = between(model, "aws_instance.app", "aws_instance.db", 5432)
    assert v.reachable
    assert v.blocked_at is None


def test_web_cannot_reach_db_blocked_at_security_group(model):
    v = between(model, "aws_instance.web", "aws_instance.db", 5432)
    assert not v.reachable
    # startswith, not ==: a natural implementation may split this into two
    # gates -- e.g. "Security group (egress)" and "Destination security
    # group" -- rather than one. Pin the family, not the exact label.
    assert v.blocked_at.name.startswith("Security group")


def test_web_cannot_reach_app_on_an_unopened_port(model):
    v = between(model, "aws_instance.web", "aws_instance.app", 22)
    assert not v.reachable
