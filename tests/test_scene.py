"""The scene model (tfsandbox/scene.py): a config as districts, buildings
and cars, in JSON the front end only draws."""

import re
from pathlib import Path

import pytest

from _build import TWO_VPCS_TF, example_tf, many_instances_tf
from tfsandbox.hcl import model_from_hcl
from tfsandbox.model import load_plan
from tfsandbox.reach import to_internet
from tfsandbox.scene import _EXPLANATIONS, build_scene, probes_for

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture(scope="module")
def text():
    return example_tf("three-tier")


@pytest.fixture(scope="module")
def s(text):
    return build_scene(model_from_hcl(text))


@pytest.fixture(scope="module")
def cars(s):
    return {c["id"]: c for c in s["cars"]}


def test_three_tier_counts(s):
    assert (len(s["cities"]), len(s["districts"]), len(s["buildings"])) == (1, 3, 3)


def test_district_public_flag(s):
    assert {d["id"]: d["public"] for d in s["districts"]} == {
        "aws_subnet.public": True, "aws_subnet.app": False, "aws_subnet.db": False}


def test_city_and_building_fields(s):
    assert s["cities"][0] == {"id": "aws_vpc.main", "label": "three-tier-vpc", "cidr": "10.0.0.0/16",
                              "gate": "aws_internet_gateway.igw"}
    web = next(b for b in s["buildings"] if b["id"] == "aws_instance.web")
    assert web == {"id": "aws_instance.web", "district": "aws_subnet.public", "label": "web",
                   "doors": ["aws_security_group.web_sg"]}


def test_internet_probes(s):
    assert {c["id"] for c in s["cars"]} >= {
        "aws_instance.web>internet:443", "aws_instance.web>internet:80", "aws_instance.web>internet:22"}


def test_pair_probes_use_destination_open_ports(text):
    assert [p for p in probes_for(model_from_hcl(text).model) if p[1] != "internet"] == [
        ("aws_instance.app", "aws_instance.db", 5432),
        ("aws_instance.db", "aws_instance.app", 8080),
        ("aws_instance.web", "aws_instance.app", 8080),
        ("aws_instance.web", "aws_instance.db", 5432),
    ]


def test_blocked_pair_car(cars):
    car = cars["aws_instance.web>aws_instance.db:5432"]
    assert car["reachable"] is False
    assert car["blocked"]["gate"] == "Security group (destination)"
    assert car["blocked"]["subject"] == "aws_security_group.db_sg" and car["blocked"]["lines"] == [118, 127]


def test_reachable_car_not_blocked(cars):
    car = cars["aws_instance.web>internet:443"]
    assert car["reachable"] is True and car["blocked"] is None
    assert all(c["passed"] for c in car["checks"])


def test_car_ids_unique_and_deterministic(s, text):
    ids = [c["id"] for c in s["cars"]]
    assert len(ids) == len(set(ids)) and ids == [c["id"] for c in build_scene(model_from_hcl(text))["cars"]]


def test_nacl_explanation_mentions_reply():
    s = build_scene(model_from_hcl(example_tf("nacl-trap")))
    car = next(c for c in s["cars"] if c["id"] == "aws_instance.trapped>internet:443")
    assert car["blocked"]["gate"] == "NACL"
    assert "reply" in car["blocked"]["explanation"].lower()
    assert car["blocked"]["subject"] == "aws_network_acl.trapped"
    assert isinstance(car["blocked"]["lines"], list)


def test_extra_probe_first(text):
    r = model_from_hcl(text)
    s = build_scene(r, [{"source": "aws_instance.db", "destination": "internet", "port": 8443}])
    assert s["cars"][0]["id"] == "aws_instance.db>internet:8443"


def test_max_cars_cap():
    s = build_scene(model_from_hcl(many_instances_tf(12)))
    assert len(s["cars"]) == 60 and s["truncated"]["shown"] == 60 and s["truncated"]["total"] > 60


def test_not_truncated_when_under_cap(s):
    assert s["truncated"] is None


def test_scene_two_vpcs():
    assert len(build_scene(model_from_hcl(TWO_VPCS_TF))["cities"]) == 2


def test_internet_gate_subjects():
    m = load_plan(FIXTURES / "broken-net.plan.json")
    assert to_internet(m, "aws_instance.app", 443).blocked_at.subject == "aws_route_table.private"
    assert to_internet(m, "aws_instance.batch", 443).blocked_at.subject == "aws_security_group.locked_down"
    v = to_internet(m, "aws_instance.web", 443)
    assert [g.subject for g in v.gates[:5]] == [
        "aws_instance.web", "aws_route_table.public", "aws_route_table.public",
        "aws_route_table.public", "aws_security_group.open_egress"]


GATES = {"Subnet", "Destination subnet", "Route table", "Default route", "Gateway",
         "Same VPC", "Security group", "Security group (destination)", "NACL",
         "NACL (destination)", "NAT subnet route", "NAT subnet NACL"}
CITY_WORDS = re.compile(r"\b(doors?|guards?|roads?|cars?|districts?|city|cities|"
                        r"buildings?|streets?|bridges?)\b", re.I)


def test_every_gate_has_an_explanation():
    assert set(_EXPLANATIONS) == GATES


def test_explanations_use_metro_words_only():
    for gate, text in _EXPLANATIONS.items():
        found = CITY_WORDS.search(text)
        assert not found, (gate, found and found.group())


def test_explanations_name_the_aws_term():
    assert "ticket gate" in _EXPLANATIONS["Security group"].lower()
    assert "security group" in _EXPLANATIONS["Security group"].lower()
    for gate in ("NACL", "NACL (destination)"):
        text = _EXPLANATIONS[gate]
        assert "zone barrier" in text.lower() and "network ACL" in text
        assert "1024-65535" in text and "picture bends" in text
