"""A passing security group check names the group and the rule that let
the trip through, as the exact line `describe.sg_rule_lines` prints."""

import json
from pathlib import Path

import pytest

from _build import example_tf
from tfsandbox.describe import sg_rule_lines
from tfsandbox.hcl import model_from_hcl
from tfsandbox.scene import build_scene

FIXTURE = Path(__file__).resolve().parent.parent / "web" / "test" / "guarded-db.scene.json"


def _scene(text):
    model = model_from_hcl(text).model
    return model, build_scene(model_from_hcl(text))


def _check(scene, car_id, gate):
    car = next(c for c in scene["cars"] if c["id"] == car_id)
    return next(ch for ch in car["checks"] if ch["gate"] == gate)


@pytest.fixture(scope="module")
def guarded():
    return _scene(example_tf("guarded-db"))


def test_pass_names_matching_group_and_rule(guarded):
    _model, scene = guarded
    check = _check(scene, "aws_instance.app>aws_instance.db:5432", "Security group (destination)")
    assert check["passed"] is True
    assert check["subject"] == "aws_security_group.db_sg"
    assert check["rule"] == "tcp 5432 from app_sg"


def test_pass_names_second_group_when_only_it_matches():
    text = example_tf("guarded-db").replace(
        "vpc_security_group_ids = [aws_security_group.db_sg.id]",
        "vpc_security_group_ids = [aws_security_group.web_sg.id, aws_security_group.db_sg.id]",
    )
    assert "web_sg.id, aws_security_group.db_sg.id" in text
    _model, scene = _scene(text)
    check = _check(scene, "aws_instance.app>aws_instance.db:5432", "Security group (destination)")
    assert check["passed"] is True
    assert check["subject"] == "aws_security_group.db_sg"
    assert check["subject"] != "aws_security_group.web_sg"
    assert check["rule"] == "tcp 5432 from app_sg"


def test_internet_pass_names_cidr_rule(guarded):
    model, scene = guarded
    check = _check(scene, "aws_instance.app>internet:443", "Security group")
    assert check["passed"] is True
    assert check["subject"] == "aws_security_group.app_sg"
    assert check["rule"].endswith(" to 0.0.0.0/0")
    app_sg = model.get("aws_security_group.app_sg")
    assert check["rule"] in sg_rule_lines(model, app_sg, "egress")


def test_server_egress_pass_names_rule(guarded):
    model, scene = guarded
    check = _check(scene, "aws_instance.app>aws_instance.db:5432", "Security group")
    assert check["passed"] is True
    assert check["subject"] == "aws_security_group.app_sg"
    app_sg = model.get("aws_security_group.app_sg")
    assert check["rule"] in sg_rule_lines(model, app_sg, "egress")


def test_failed_check_has_no_rule(guarded):
    _model, scene = guarded
    car = next(c for c in scene["cars"] if c["id"] == "aws_instance.db>aws_instance.app:8080")
    assert car["blocked"]["gate"] == "Security group"
    check = _check(scene, car["id"], "Security group")
    assert check["passed"] is False
    assert check["rule"] is None
    assert check["subject"] == "aws_security_group.db_sg"


def test_rule_lines_unchanged(guarded):
    model, _scene_ = guarded
    committed = json.loads(FIXTURE.read_text(encoding="utf-8"))
    groups = [g for b in committed["buildings"] for g in b["gate"]["groups"]]
    assert groups
    for group in groups:
        sg = model.get(group["id"])
        assert sg_rule_lines(model, sg, "ingress") == group["rules_in"]
        assert sg_rule_lines(model, sg, "egress") == group["rules_out"]


def test_every_check_has_subject_and_rule_keys(guarded):
    _model, scene = guarded
    for car in scene["cars"]:
        for check in car["checks"]:
            assert set(check) == {"gate", "passed", "detail", "subject", "rule"}
            if not check["gate"].startswith("Security group"):
                assert check["rule"] is None
