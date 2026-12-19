"""The browser entry point (tfsandbox/web.py): text in, JSON out, never raises."""

import json
import re

from _build import COUNT_TF, example_tf
from tfsandbox.web import run

three_tier_text = example_tf("three-tier")


def test_run_ok():
    assert json.loads(run(three_tier_text))["ok"] is True


def test_run_parse_error():
    e = json.loads(run(three_tier_text[:-3]))["error"]
    assert e["kind"] == "parse" and isinstance(e["line"], int)


def test_run_unsupported():
    e = json.loads(run(COUNT_TF))["error"]
    assert e["kind"] == "unsupported" and e["address"] == "aws_instance.y"


def test_run_empty():
    assert json.loads(run('resource "aws_vpc" "v" { cidr_block = "10.0.0.0/16" }'))["error"]["kind"] == "empty"


def test_run_never_raises():
    assert json.loads(run(three_tier_text, "not json"))["error"]["kind"] == "internal"


def test_run_extra_probes():
    probes = json.dumps([{"source": "aws_instance.web", "destination": "aws_instance.app", "port": 8080}])
    scene = json.loads(run(three_tier_text, probes))["scene"]
    assert scene["cars"][0]["id"] == "aws_instance.web>aws_instance.app:8080"


def test_run_messages_use_no_city_words():
    out = json.loads(run('resource "aws_vpc" "main" {\n  cidr_block = "10.0.0.0/16"\n}\n'))
    assert out["error"]["kind"] == "empty"
    city = re.compile(r"\b(doors?|guards?|roads?|cars?|districts?|city|cities|buildings?|streets?|bridges?)\b", re.I)
    assert not city.search(out["error"]["message"]), out["error"]["message"]


def test_three_tier_fixture_matches_engine():
    # The web tests and the home page's picture draw this saved scene; it must
    # stay what the engine makes of examples/three-tier/main.tf.
    from pathlib import Path

    fixture = Path(__file__).parent.parent / "web" / "test" / "three-tier.scene.json"
    assert json.loads(run(three_tier_text))["scene"] == json.loads(fixture.read_text())
