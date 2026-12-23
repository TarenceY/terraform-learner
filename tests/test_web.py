"""The browser entry point (tfsandbox/web.py): text in, JSON out, never raises."""

import json
import re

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


def test_run_empty():
    assert json.loads(run_text('resource "aws_vpc" "v" { cidr_block = "10.0.0.0/16" }'))["error"]["kind"] == "empty"


def test_run_never_raises():
    assert json.loads(run(json.dumps({"main.tf": three_tier_text}), "not json"))["error"]["kind"] == "internal"


def test_run_extra_probes():
    probes = json.dumps([{"source": "aws_instance.web", "destination": "aws_instance.app", "port": 8080}])
    scene = json.loads(run_text(three_tier_text, probes))["scene"]
    assert scene["cars"][0]["id"] == "aws_instance.web>aws_instance.app:8080"


def test_run_messages_use_no_city_words():
    out = json.loads(run_text('resource "aws_vpc" "main" {\n  cidr_block = "10.0.0.0/16"\n}\n'))
    assert out["error"]["kind"] == "empty"
    city = re.compile(r"\b(doors?|guards?|roads?|cars?|districts?|city|cities|buildings?|streets?|bridges?)\b", re.I)
    assert not city.search(out["error"]["message"]), out["error"]["message"]


def test_three_tier_fixture_matches_engine():
    # The web tests and the home page's picture draw this saved scene; it must
    # stay what the engine makes of examples/three-tier/main.tf.
    from pathlib import Path

    fixture = Path(__file__).parent.parent / "web" / "test" / "three-tier.scene.json"
    assert json.loads(run_text(three_tier_text))["scene"] == json.loads(fixture.read_text())


def test_error_carries_file():
    files = {"main.tf": 'module "m" {\n  source = "./m"\n}\n', "m/main.tf": 'resource "aws_vpc" "v" {\n'}
    e = json.loads(run(json.dumps(files)))["error"]
    assert e["kind"] == "parse" and e["file"] == "m/main.tf" and isinstance(e["line"], int)


def test_error_file_is_null_for_empty():
    assert json.loads(run_text('resource "aws_vpc" "v" { cidr_block = "10.0.0.0/16" }'))["error"]["file"] is None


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
