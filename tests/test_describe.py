"""Plain summaries of security groups and NACLs (tfsandbox/describe.py)."""

import pytest

from _build import example_tf
from tfsandbox.describe import nacl_allows_all, nacl_rule_lines, sg_light, sg_rule_lines
from tfsandbox.hcl import model_from_hcl


@pytest.fixture(scope="module")
def m():
    return model_from_hcl(example_tf("three-tier")).model


@pytest.fixture(scope="module")
def g():
    return model_from_hcl(example_tf("guarded-db")).model


def sg(model, name):
    return model.get(f"aws_security_group.{name}")


def test_sg_light_three_tier(m):
    assert sg_light(m, [sg(m, "web_sg")], "ingress") == "nothing"
    assert sg_light(m, [sg(m, "web_sg")], "egress") == "anything"
    assert sg_light(m, [sg(m, "app_sg")], "ingress") == "some"
    assert sg_light(m, [sg(m, "app_sg")], "egress") == "anything"
    assert sg_light(m, [sg(m, "db_sg")], "ingress") == "some"
    assert sg_light(m, [sg(m, "db_sg")], "egress") == "nothing"


def test_building_gate_combines_groups(m):
    groups = [sg(m, "web_sg"), sg(m, "db_sg")]
    assert sg_light(m, groups, "ingress") == "some"
    assert sg_light(m, groups, "egress") == "anything"


def test_sg_light_ignores_ipv6():
    from _build import model_of

    m6 = model_of({"aws_security_group.v6": (
        {"egress": [{"protocol": "-1", "from_port": 0, "to_port": 0, "ipv6_cidr_blocks": ["::/0"]}]}, {})})
    assert sg_light(m6, [m6.get("aws_security_group.v6")], "egress") != "anything"


def test_sg_rule_lines(m):
    assert sg_rule_lines(m, sg(m, "db_sg"), "ingress") == ["tcp 5432 from app_sg"]
    assert sg_rule_lines(m, sg(m, "web_sg"), "egress") == ["all traffic to 0.0.0.0/0"]


def test_sg_rule_lines_range_and_self():
    from _build import model_of

    mm = model_of({"aws_security_group.x": ({"ingress": [
        {"protocol": "tcp", "from_port": 1024, "to_port": 65535, "cidr_blocks": ["10.0.0.0/16"],
         "security_groups": [], "self": True}]}, {})})
    assert sg_rule_lines(mm, mm.get("aws_security_group.x"), "ingress") == [
        "tcp 1024-65535 from 10.0.0.0/16", "tcp 1024-65535 from itself"]


def test_nacl_rule_lines_guarded_db(g):
    lines = nacl_rule_lines(g, g.get("aws_network_acl.db"), "ingress")
    assert lines[:2] == ["100 allow tcp 5432 from 10.0.2.0/24", "105 deny tcp 5432 from 10.0.0.0/16"]
    assert lines[-1] == "* deny all traffic"


def _nacl(rules_in, rules_out):
    from _build import model_of

    mm = model_of({"aws_network_acl.n": ({"ingress": rules_in, "egress": rules_out}, {})})
    return mm, mm.get("aws_network_acl.n")


ALLOW_ALL = {"rule_no": 100, "action": "allow", "protocol": "-1", "cidr_block": "0.0.0.0/0"}
DENY_SSH = {"rule_no": 50, "action": "deny", "protocol": "tcp", "from_port": 22, "to_port": 22,
            "cidr_block": "10.0.0.0/16"}


def test_guard_rules_allows_all_false_with_earlier_deny():
    mm, n = _nacl([DENY_SSH, ALLOW_ALL], [DENY_SSH, ALLOW_ALL])
    assert nacl_allows_all(mm, n) is False


def test_guard_rules_allows_all_true_for_allow_everything():
    mm, n = _nacl([ALLOW_ALL], [ALLOW_ALL])
    assert nacl_allows_all(mm, n) is True
