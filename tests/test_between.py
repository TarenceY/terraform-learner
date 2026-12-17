"""Tests for between() (server-to-server reachability): first against the
committed three-tier fixture (see examples/three-tier/main.tf for what
web/app/db are built to exercise), then small inline Terraform configs for
the edge cases. As in test_nacl.py, only the outcome and the blocking gate
are asserted, never why.
"""

from pathlib import Path

import pytest

from tfsandbox.hcl import model_from_hcl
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


# ---- edge cases, as inline Terraform ----

_SG_80 = """
resource "aws_security_group" "g" {
  vpc_id = aws_vpc.v.id
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["10.0.0.0/16"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
"""


def _two_hosts(b_subnet="s1", nacls="", sg=_SG_80):
    """aws_instance.a in subnet s1, aws_instance.b in `b_subnet`, both in
    one VPC with security group g. `nacls` is appended verbatim."""
    return f"""
resource "aws_vpc" "v" {{
  cidr_block = "10.0.0.0/16"
}}
resource "aws_subnet" "s1" {{
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.1.0/24"
}}
resource "aws_subnet" "s2" {{
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.2.0/24"
}}
{sg}
resource "aws_instance" "a" {{
  subnet_id              = aws_subnet.s1.id
  vpc_security_group_ids = [aws_security_group.g.id]
}}
resource "aws_instance" "b" {{
  subnet_id              = aws_subnet.{b_subnet}.id
  vpc_security_group_ids = [aws_security_group.g.id]
}}
{nacls}
"""


_DENY_ALL_ON_S1 = """
resource "aws_network_acl" "closed" {
  vpc_id     = aws_vpc.v.id
  subnet_ids = [aws_subnet.s1.id]
}
"""


def test_same_subnet_ignores_nacl():
    m = model_from_hcl(_two_hosts("s1", _DENY_ALL_ON_S1)).model
    v = between(m, "aws_instance.a", "aws_instance.b", 80)
    assert v.reachable and [g.passed for g in v.gates if g.name.startswith("NACL")] == [True, True]


def test_different_subnets_respect_nacl():
    m = model_from_hcl(_two_hosts("s2", _DENY_ALL_ON_S1)).model
    assert between(m, "aws_instance.a", "aws_instance.b", 80).blocked_at.name == "NACL"


def test_destination_nacl_return_path():
    nacl = """
resource "aws_network_acl" "db" {
  vpc_id     = aws_vpc.v.id
  subnet_ids = [aws_subnet.s2.id]
  ingress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "10.0.1.0/24"
    from_port  = 5432
    to_port    = 5432
  }
}
"""
    sg = _SG_80.replace("from_port   = 80", "from_port   = 5432").replace("to_port     = 80", "to_port     = 5432")
    m = model_from_hcl(_two_hosts("s2", nacl, sg)).model
    assert between(m, "aws_instance.a", "aws_instance.b", 5432).blocked_at.name == "NACL (destination)"


def test_self_referencing_sg():
    sg = """
resource "aws_security_group" "g" {
  vpc_id = aws_vpc.v.id
  ingress {
    from_port = 80
    to_port   = 80
    protocol  = "tcp"
    self      = true
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
"""
    m = model_from_hcl(_two_hosts("s2", "", sg)).model
    assert between(m, "aws_instance.a", "aws_instance.b", 80).reachable


def test_cross_vpc_blocked_at_same_vpc():
    src = _two_hosts("s2") + """
resource "aws_vpc" "w" {
  cidr_block = "10.1.0.0/16"
}
resource "aws_subnet" "far" {
  vpc_id     = aws_vpc.w.id
  cidr_block = "10.1.1.0/24"
}
resource "aws_instance" "c" {
  subnet_id              = aws_subnet.far.id
  vpc_security_group_ids = [aws_security_group.g.id]
}
"""
    m = model_from_hcl(src).model
    assert between(m, "aws_instance.a", "aws_instance.c", 80).blocked_at.name == "Same VPC"


def test_between_raises_for_unknown(model):
    with pytest.raises(ValueError):
        between(model, "aws_instance.nope", "aws_instance.db", 5432)
