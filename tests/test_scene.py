"""The scene model (tfsandbox/scene.py): a config as districts, buildings
and cars, in JSON the front end only draws."""

import json
import re
from pathlib import Path

import pytest

from _build import TWO_VPCS_TF, example_tf, many_instances_tf
from tfsandbox.hcl import model_from_hcl
from tfsandbox.model import load_plan
from tfsandbox.reach import to_internet
from tfsandbox.scene import _EXPLANATIONS, build_scene, probes_for
from tfsandbox.web import run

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
    assert {k: web[k] for k in ("id", "district", "label", "doors")} == {
        "id": "aws_instance.web", "district": "aws_subnet.public", "label": "web",
        "doors": ["aws_security_group.web_sg"]}
    assert set(web) == {"id", "district", "label", "private_ip", "doors", "gate"}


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
    assert car["blocked"]["subject"] == "aws_security_group.db_sg" and car["blocked"]["lines"] == {"file": "main.tf", "first": 121, "last": 130}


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
    assert isinstance(car["blocked"]["lines"], dict)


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
    assert [g.subject for g in v.gates[:6]] == [
        "aws_instance.web", "aws_route_table.public", "aws_route_table.public",
        "aws_route_table.public", "aws_subnet.public", "aws_security_group.open_egress"]


GATES = {"Subnet", "Destination subnet", "Route table", "Default route", "Gateway", "Public IP address",
         "Same VPC", "Security group", "Security group (destination)", "NACL",
         "NACL (destination)", "NAT subnet route", "NAT subnet NACL"}
STALE = re.compile(r"\b(metros?|ticket gates?|zone barriers?|line map|mainline interchange|"
                   r"home station|station zone|guard posts?|line out of town|destination station)\b",
                   re.I)

AWS_THEN_ANALOGY = {
    "Route table": ("route table", "road signs"),
    "Default route": ("0.0.0.0/0 route", "road out of town"),
    "Gateway": ("internet gateway", "town gate"),
    "Public IP address": ("public IPv4 address", "return address"),
    "NAT subnet route": ("NAT gateway", "exit booth"),
    "NAT subnet NACL": ("network ACL", "fence"),
    "Same VPC": ("VPC", "town"),
    "Security group": ("security group", "turnstile"),
    "Security group (destination)": ("security group", "turnstile"),
    "NACL": ("network ACL", "fence"),
    "NACL (destination)": ("network ACL", "fence"),
}


def test_every_gate_has_an_explanation():
    assert set(_EXPLANATIONS) == GATES


def test_explanations_use_no_stale_words():
    for gate, texts in _EXPLANATIONS.items():
        for text in texts:
            found = STALE.search(text)
            assert not found, (gate, found and found.group())


ANALOGY_WORDS = re.compile(r"\b(towns?|neighbourhoods?|turnstiles?|fences?|roads?|booths?|buildings?|trips?|travellers?)\b", re.I)

def test_reasons_use_aws_words_only():
    for gate, (aws, _analogy) in AWS_THEN_ANALOGY.items():
        reason = _EXPLANATIONS[gate][0]
        assert aws.lower() in reason.lower(), gate
        assert not ANALOGY_WORDS.search(reason), (gate, ANALOGY_WORDS.search(reason).group())
        assert len(re.findall(r"[.!?](\s|$)", reason)) <= 2, gate

def test_analogies_name_the_shape_and_the_aws_term():
    for gate, (aws, analogy) in AWS_THEN_ANALOGY.items():
        text = _EXPLANATIONS[gate][1].lower()
        assert analogy in text and aws.lower() in text, gate

def test_security_group_analogies_remember_and_nacl_analogies_dont():
    for gate in ("Security group", "Security group (destination)"):
        assert "remembers" in _EXPLANATIONS[gate][1]
    for gate in ("NACL", "NACL (destination)", "NAT subnet NACL"):
        assert "no memory" in _EXPLANATIONS[gate][1]

def test_nacl_reasons_keep_the_reply_ports_and_analogies_bend():
    for gate in ("NACL", "NACL (destination)"):
        assert "1024–65535" in _EXPLANATIONS[gate][0]
        assert "picture bends" in _EXPLANATIONS[gate][1]

def test_blocked_car_carries_reason_and_analogy():
    s = build_scene(model_from_hcl(example_tf("nacl-trap")))
    car = next(c for c in s["cars"] if c["id"] == "aws_instance.trapped>internet:443")
    assert car["blocked"]["explanation"] == _EXPLANATIONS["NACL"][0]
    assert car["blocked"]["analogy"] == _EXPLANATIONS["NACL"][1]


@pytest.mark.parametrize("name", ["three-tier", "guarded-db", "broken-net", "nacl-trap"])
def test_scene_output_has_no_stale_words(name):
    out = json.dumps(json.loads(run(example_tf(name))))
    found = STALE.search(out)
    assert not found, found and found.group()


PRIVATE_IP_TF = """
resource "aws_vpc" "v" { cidr_block = "10.0.0.0/16" }
resource "aws_subnet" "s" {
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.3.0/24"
}
resource "aws_instance" "fixed" {
  ami           = "ami-1"
  instance_type = "t3.micro"
  subnet_id     = aws_subnet.s.id
  private_ip    = "10.0.3.10"
}
resource "aws_instance" "any" {
  ami           = "ami-1"
  instance_type = "t3.micro"
  subnet_id     = aws_subnet.s.id
}
"""


def test_building_private_ip():
    by = {b["id"]: b for b in build_scene(model_from_hcl(PRIVATE_IP_TF))["buildings"]}
    assert by["aws_instance.fixed"]["private_ip"] == "10.0.3.10"
    assert by["aws_instance.any"]["private_ip"] is None


# ---------------------------------------------------------------------------
# roads out, NAT gateways, gate summaries, NACL rules
# ---------------------------------------------------------------------------
def _scene_of(name):
    return build_scene(model_from_hcl(example_tf(name)))


def test_three_tier_exits(s):
    by = {d["id"]: d["exit"] for d in s["districts"]}
    assert by["aws_subnet.public"] == {
        "kind": "two-way", "via": "aws_internet_gateway.igw", "route_table": "aws_route_table.public"}
    assert by["aws_subnet.db"]["kind"] is None
    assert s["gateways"] == []
    assert s["guard_rules"] == []


def test_guarded_db_nat_and_guard_rules():
    sc = _scene_of("guarded-db")
    app = next(d for d in sc["districts"] if d["id"] == "aws_subnet.app")
    assert app["exit"]["kind"] == "outbound-only" and app["exit"]["via"] == "aws_nat_gateway.nat"
    assert app["public"] is False
    assert sc["gateways"] == [{"id": "aws_nat_gateway.nat", "kind": "nat", "district": "aws_subnet.public"}]
    assert [(r["id"], r["allows_all"]) for r in sc["guard_rules"]] == [("aws_network_acl.db", False)]
    assert sc["guard_rules"][0]["lines"] is not None


@pytest.mark.parametrize("name", ["three-tier", "guarded-db", "nacl-trap", "broken-net"])
def test_every_building_has_gate_and_district_exit(name):
    sc = _scene_of(name)
    for d in sc["districts"]:
        assert set(d["exit"]) == {"kind", "via", "route_table"}
    for b in sc["buildings"]:
        assert b["gate"]["inbound"] in ("anything", "some", "nothing")
        assert b["gate"]["outbound"] in ("anything", "some", "nothing")
        for grp in b["gate"]["groups"]:
            assert grp["label"] and isinstance(grp["rules_in"], list)


def test_building_gate_groups_three_tier(s):
    db = next(b for b in s["buildings"] if b["id"] == "aws_instance.db")
    assert db["gate"]["inbound"] == "some" and db["gate"]["outbound"] == "nothing"
    grp = db["gate"]["groups"][0]
    assert grp["label"] == "db_sg" and grp["rules_in"] == ["tcp 5432 from app_sg"]
    assert grp["lines"]["file"] == "main.tf" and grp["lines"]["first"] < grp["lines"]["last"]


def test_private_nat_has_no_exit():
    text = example_tf("guarded-db").replace(
        'resource "aws_nat_gateway" "nat" {', 'resource "aws_nat_gateway" "nat" {\n  connectivity_type = "private"')
    sc = build_scene(model_from_hcl(text))
    app = next(d for d in sc["districts"] if d["id"] == "aws_subnet.app")
    assert app["exit"]["kind"] is None
    assert sc["gateways"] == []


def test_placeholder_district_has_null_exit():
    sc = build_scene(model_from_hcl(
        'resource "aws_instance" "a" {\n ami = "x"\n instance_type = "t3.micro"\n}\n'))
    ph = next(d for d in sc["districts"] if d["id"] == "(no subnet)")
    assert ph["exit"] == {"kind": None, "via": None, "route_table": None}
