"""The browser entry point (tfsandbox/web.py): text in, JSON out, never raises."""

import json
import re
from pathlib import Path

import pytest
from _build import FOR_EACH_TF, NET_AND_WEB, TWO_WEBS, example_files, example_tf
from tfsandbox.web import run


def run_text(text, probes="[]"):
    return run(json.dumps({"main.tf": text}), probes)

three_tier_text = example_tf("three-tier")


def test_run_ok():
    assert json.loads(run_text(three_tier_text))["ok"] is True


def test_run_parse_error():
    e = json.loads(run_text(three_tier_text[:-3]))["error"]
    assert e["kind"] == "parse" and isinstance(e["line"], int)


def test_run_unsupported():
    e = json.loads(run_text(FOR_EACH_TF))["error"]
    assert e["kind"] == "unsupported" and e["address"] == "aws_instance.y"


NOTHING_TO_DRAW = 'resource "aws_security_group" "s" {\n  name = "s"\n}\n'
ONLY_A_VPC = 'resource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n}\n'


@pytest.mark.parametrize("text", [NOTHING_TO_DRAW, 'resource "aws_s3_bucket" "b" {\n  bucket = "b"\n}\n', ""])
def test_run_empty(text):
    assert json.loads(run_text(text))["error"]["kind"] == "empty"


def test_a_network_with_no_servers_is_drawn():
    # The web tests draw this saved scene; it must stay what the engine makes of the snippet.
    root = Path(__file__).parent.parent
    out = json.loads(run_text((root / "tests" / "corpus" / "ai-two-az" / "main.tf").read_text()))
    assert out["ok"]
    scene = out["scene"]
    assert [c["gate"] for c in scene["cities"]] == ["aws_internet_gateway.igw"]
    assert [(d["id"], d["public"]) for d in scene["districts"]] == [("aws_subnet.public[0]", True), ("aws_subnet.public[1]", True)]
    assert scene["buildings"] == scene["cars"] == []
    assert scene == json.loads((root / "web" / "test" / "two-az.scene.json").read_text())


def test_a_vpc_on_its_own_is_drawn():
    scene = json.loads(run_text(ONLY_A_VPC))["scene"]
    assert [c["id"] for c in scene["cities"]] == ["aws_vpc.v"] and scene["districts"] == []


def test_a_subnet_on_its_own_is_drawn_under_no_vpc():
    text = 'resource "aws_subnet" "s" {\n  vpc_id     = "vpc-123"\n  cidr_block = "10.0.1.0/24"\n}\n'
    scene = json.loads(run_text(text))["scene"]
    assert [(d["id"], d["city"]) for d in scene["districts"]] == [("aws_subnet.s", "(no VPC)")]
    assert [c["id"] for c in scene["cities"]] == ["(no VPC)"]


def test_a_probe_for_the_last_deleted_server_is_skipped():
    probe = json.dumps([{"source": "aws_instance.gone", "destination": "internet", "port": 443}])
    out = json.loads(run_text(ONLY_A_VPC, probe))
    assert out["ok"] and out["scene"]["cars"] == []


@pytest.mark.parametrize("want", ["arrives", "blocked"])
def test_a_goal_for_the_last_deleted_server_is_unmet_and_says_so(want):
    goal = {"kind": "trip", "source": "aws_instance.gone", "destination": "internet", "port": 443, "want": want}
    out = json.loads(run(json.dumps({"main.tf": ONLY_A_VPC}), "[]", json.dumps([goal])))
    assert [g["met"] for g in out["goals"]] == [False] and out["goals"][0]["note"]


def test_run_never_raises():
    assert json.loads(run(json.dumps({"main.tf": three_tier_text}), "not json"))["error"]["kind"] == "internal"


def test_run_extra_probes():
    probes = json.dumps([{"source": "aws_instance.web", "destination": "aws_instance.app", "port": 8080}])
    scene = json.loads(run_text(three_tier_text, probes))["scene"]
    assert scene["cars"][0]["id"] == "aws_instance.web>aws_instance.app:8080"


def test_run_messages_use_no_city_words():
    out = json.loads(run_text(NOTHING_TO_DRAW))
    assert out["error"]["kind"] == "empty"
    city = re.compile(r"\b(doors?|guards?|roads?|cars?|districts?|city|cities|buildings?|streets?|bridges?)\b", re.I)
    assert not city.search(out["error"]["message"]), out["error"]["message"]


def test_three_tier_fixture_matches_engine():
    # The web tests and the home page's picture draw this saved scene; it must
    # stay what the engine makes of examples/three-tier/main.tf.
    fixture = Path(__file__).parent.parent / "web" / "test" / "three-tier.scene.json"
    assert json.loads(run_text(three_tier_text))["scene"] == json.loads(fixture.read_text())


def test_error_carries_file():
    files = {"main.tf": 'module "m" {\n  source = "./m"\n}\n', "m/main.tf": 'resource "aws_vpc" "v" {\n'}
    e = json.loads(run(json.dumps(files)))["error"]
    assert e["kind"] == "parse" and e["file"] == "m/main.tf" and isinstance(e["line"], int)


def test_error_file_is_null_for_empty():
    assert json.loads(run_text(NOTHING_TO_DRAW))["error"]["file"] is None


def test_run_rejects_non_object_files():
    assert json.loads(run("[1]"))["error"]["kind"] == "internal"


def test_clashing_labels_get_the_module_name():
    files = dict(TWO_WEBS)
    files["main.tf"] = files["main.tf"].replace('env       = "prod"', 'env       = "dev"')
    labels = {b["id"]: b["label"] for b in json.loads(run(json.dumps(files)))["scene"]["buildings"]}
    assert labels == {
        "module.web.aws_instance.app": "web \u00b7 dev-app",
        "module.web_b.aws_instance.app": "web_b \u00b7 dev-app",
    }


def test_unclashing_labels_stay_plain():
    scene = json.loads(run(json.dumps(NET_AND_WEB)))["scene"]
    assert [b["label"] for b in scene["buildings"]] == ["dev-app"]


def test_lines_carry_file_first_last():
    cars = {c["id"]: c for c in json.loads(run_text(three_tier_text))["scene"]["cars"]}
    car = cars["aws_instance.web>aws_instance.db:5432"]
    assert car["blocked"]["lines"] == {"file": "main.tf", "first": 121, "last": 130}


def test_stop_lines_name_the_file():
    out = json.loads(run(json.dumps(example_files("three-tier-modules"))))
    car = next(c for c in out["scene"]["cars"] if c["blocked"])
    assert car["blocked"]["lines"]["file"] == "modules/web/main.tf"


def test_run_checks_goals():
    goal = {"kind": "trip", "source": "aws_instance.web", "destination": "aws_instance.db", "port": 5432, "want": "blocked"}
    out = json.loads(run(json.dumps({"main.tf": three_tier_text}), "[]", json.dumps([goal])))
    assert out["goals"] == [{"met": True, "note": None}]
    assert out["scene"]["cars"][0]["id"] == "aws_instance.web>aws_instance.db:5432"


def test_run_without_goals_has_no_goals_key():
    assert "goals" not in json.loads(run_text(three_tier_text))


def test_a_probe_for_a_deleted_server_is_skipped():
    probe = json.dumps([{"source": "aws_instance.gone", "destination": "internet", "port": 443}])
    out = json.loads(run_text(three_tier_text, probe))
    assert out["ok"] and all(c["source"] != "aws_instance.gone" for c in out["scene"]["cars"])
