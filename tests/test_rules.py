"""Normalised security group and NACL rule readers (tfsandbox/rules.py)."""

from pathlib import Path

import pytest

from _build import model_of
from tfsandbox.model import load_plan
from tfsandbox.rules import find_nacl, nacl_rules, normalize_protocol, sg_rules

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture(scope="module")
def three_tier():
    return load_plan(FIXTURES / "three-tier.plan.json")


@pytest.fixture(scope="module")
def nacl_trap():
    return load_plan(FIXTURES / "nacl-trap.plan.json")


def test_normalize_protocol():
    assert [normalize_protocol(p) for p in ("6", 6, "TCP", "17", "1", "-1", -1, "all", None)] == \
        ["tcp", "tcp", "tcp", "udp", "icmp", "all", "all", "all", "all"]


def test_plan_json_sg_rule_falls_back_to_attribute_refs(three_tier):
    m = three_tier
    rules = sg_rules(m, m.get("aws_security_group.app_sg"), "ingress")
    assert rules[0]["security_groups"] == ["aws_security_group.web_sg"]
    assert (rules[0]["protocol"], rules[0]["from_port"], rules[0]["to_port"]) == ("tcp", 8080, 8080)


def test_inline_rule_level_security_groups_win():
    m = model_of({
        "aws_security_group.g": (
            {"ingress": [{"protocol": "tcp", "from_port": 80, "to_port": 80,
                          "security_groups": ["aws_security_group.a"]}]},
            {"ingress": ["aws_security_group.b"]},
        ),
    })
    sg = m.get("aws_security_group.g")
    assert sg_rules(m, sg, "ingress")[0]["security_groups"] == ["aws_security_group.a"]


def test_security_group_rule_resource_is_merged():
    m = model_of({
        "aws_security_group.g": ({}, {}),
        "aws_security_group_rule.out": (
            {"type": "egress", "protocol": "tcp", "from_port": 443, "to_port": 443,
             "cidr_blocks": ["0.0.0.0/0"]},
            {"security_group_id": ["aws_security_group.g"]},
        ),
        "aws_security_group_rule.other": (
            {"type": "ingress", "protocol": "tcp", "from_port": 22, "to_port": 22,
             "cidr_blocks": ["0.0.0.0/0"]},
            {"security_group_id": ["aws_security_group.g"]},
        ),
    })
    sg = m.get("aws_security_group.g")
    egress = sg_rules(m, sg, "egress")
    assert {"protocol": "tcp", "from_port": 443, "to_port": 443, "cidr_blocks": ["0.0.0.0/0"],
            "security_groups": [], "self": False} in egress
    assert len(egress) == 1


def test_vpc_security_group_rule_resource_is_merged():
    m = model_of({
        "aws_security_group.g": ({}, {}),
        "aws_vpc_security_group_egress_rule.all": (
            {"ip_protocol": "-1", "cidr_ipv4": "0.0.0.0/0"},
            {"security_group_id": ["aws_security_group.g"]},
        ),
    })
    sg = m.get("aws_security_group.g")
    assert sg_rules(m, sg, "egress")[0]["protocol"] == "all"
    assert sg_rules(m, sg, "egress")[0]["cidr_blocks"] == ["0.0.0.0/0"]
    assert sg_rules(m, sg, "ingress") == []


def test_nacl_rules_sorted_by_rule_no(nacl_trap):
    m = nacl_trap
    assert [r["rule_no"] for r in nacl_rules(m, m.get("aws_network_acl.shadowed"), "ingress")] == [80, 90, 100]


def test_network_acl_rule_resource_is_merged():
    m = model_of({
        "aws_network_acl.n": (
            {"ingress": [{"rule_no": 100, "action": "allow", "protocol": "tcp", "from_port": 1024,
                          "to_port": 65535, "cidr_block": "0.0.0.0/0"}]},
            {},
        ),
        "aws_network_acl_rule.deny": (
            {"rule_number": 50, "egress": False, "rule_action": "deny", "protocol": "6",
             "from_port": 1024, "to_port": 65535, "cidr_block": "0.0.0.0/0"},
            {"network_acl_id": ["aws_network_acl.n"]},
        ),
        "aws_network_acl_rule.out": (
            {"rule_number": 10, "egress": True, "rule_action": "allow", "protocol": "-1",
             "cidr_block": "0.0.0.0/0"},
            {"network_acl_id": ["aws_network_acl.n"]},
        ),
    })
    nacl = m.get("aws_network_acl.n")
    rules = nacl_rules(m, nacl, "ingress")
    assert [(r["rule_no"], r["action"]) for r in rules] == [(50, "deny"), (100, "allow")]
    assert rules[0]["protocol"] == "tcp"
    assert [(r["rule_no"], r["protocol"]) for r in nacl_rules(m, nacl, "egress")] == [(10, "all")]


def test_find_nacl_via_association(nacl_trap):
    m = nacl_trap
    assert find_nacl(m, m.get("aws_subnet.trapped")).address == "aws_network_acl.trapped"


def test_find_nacl_via_subnet_ids():
    m = model_of({
        "aws_subnet.s": ({}, {}),
        "aws_network_acl.n": ({}, {"subnet_ids": ["aws_subnet.s"]}),
    })
    assert find_nacl(m, m.get("aws_subnet.s")).address == "aws_network_acl.n"


def test_find_nacl_none_means_default(three_tier):
    m = three_tier
    assert find_nacl(m, m.get("aws_subnet.public")) is None


def test_sg_rule_group_refs_kept_under_a_module_name():
    m = model_of({
        "module.web.aws_security_group.app": (
            {"ingress": [{"protocol": "tcp", "from_port": 80, "to_port": 80}]},
            {"ingress": ["module.web.aws_security_group.lb"]},
        ),
    })
    sg = m.get("module.web.aws_security_group.app")
    assert sg_rules(m, sg, "ingress")[0]["security_groups"] == ["module.web.aws_security_group.lb"]
