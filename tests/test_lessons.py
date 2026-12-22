"""Every lesson's content, checked by the engine, so it can't rot: the code a
step starts from misses its goals, and its solution meets them."""

import json
import re

import pytest
from _build import ROOT
from tfsandbox.challenge import check_goals
from tfsandbox.unfold import model_from_files
from tfsandbox.web import run

LESSONS = sorted(p.parent for p in (ROOT / "lessons").glob("*/lesson.json"))
FIRST = ROOT / "lessons" / "first-lesson"


def read(path):
    return path.read_text(encoding="utf-8")


def steps_with_goals():
    """(name, step, code before it, solution) for each step that has goals."""
    for folder in LESSONS:
        before = None
        for step in json.loads(read(folder / "lesson.json"))["steps"]:
            if "start" in step:
                before = read(folder / step["start"])
            if step["goals"]:
                solution = read(folder / step["solution"])
                yield pytest.param(step, before, solution, id=f"{folder.name}-{step['id']}")
                before = solution


def met(text, goals):
    return [g["met"] for g in check_goals(model_from_files({"main.tf": text}).model, goals)]


def test_there_are_lessons():
    assert FIRST in LESSONS


@pytest.mark.parametrize("step, before, solution", list(steps_with_goals()))
def test_starter_fails_and_solution_passes(step, before, solution):
    assert not all(met(before, step["goals"]))
    assert all(met(solution, step["goals"]))


@pytest.mark.parametrize("step, before, solution", list(steps_with_goals()))
def test_steps_with_goals_can_be_unstuck(step, before, solution):
    assert step["hint"].strip() and all(g["text"].strip() for g in step["goals"])


@pytest.mark.parametrize("path", sorted((ROOT / "lessons").glob("*/*.tf")), ids=lambda p: p.name)
def test_code_is_clean(path):
    for word in ("provider", "access_key", "between(", " -- ", "TODO"):
        assert word not in read(path)


@pytest.mark.parametrize("path", sorted(FIRST.glob("*.tf")), ids=lambda p: p.name)
def test_the_public_subnet_gives_out_public_addresses(path):
    # Without one, the engine stops the finished lesson's trip at "Public IP address".
    model = model_from_files({"main.tf": read(path)}).model
    assert model.get("aws_subnet.public").values.get("map_public_ip_on_launch") is True


@pytest.mark.parametrize("step", [s for s in json.loads(read(FIRST / "lesson.json"))["steps"] if s["goals"]], ids=lambda s: s["id"])
def test_hints_say_where_the_code_goes(step):
    assert "`}`" in step["hint"]


def challenge_goals():
    steps = json.loads(read(FIRST / "lesson.json"))["steps"]
    return next(s for s in steps if s["id"] == "challenge")["goals"]


def with_ingress(source, port):
    text = read(FIRST / "challenge.tf")
    rule = f'  ingress {{\n    from_port = {port}\n    to_port = {port}\n    protocol = "tcp"\n    {source}\n  }}\n'
    head = 'resource "aws_security_group" "db_sg" {\n'
    assert text.count(head) == 1
    return text.replace(head, head + rule)


@pytest.mark.parametrize("source, port, expected", [
    ("security_groups = [aws_security_group.app_sg.id]", 5432, [True, True]),
    ('cidr_blocks = ["10.0.2.0/24"]', 5432, [True, True]),
    ('cidr_blocks = ["10.0.0.0/16"]', 5432, [True, False]),
    ('cidr_blocks = ["0.0.0.0/0"]', 5432, [True, False]),
    ("security_groups = [aws_security_group.web_sg.id]", 5432, [False, False]),
    ("security_groups = [aws_security_group.app_sg.id]", 3306, [False, True]),
])
def test_challenge_answers(source, port, expected):
    assert met(with_ingress(source, port), challenge_goals()) == expected


def test_challenge_starts_with_the_app_out_and_the_web_out():
    assert met(read(FIRST / "challenge.tf"), challenge_goals()) == [False, True]


def test_challenge_accepts_a_separate_rule_resource():
    rule = '''
resource "aws_vpc_security_group_ingress_rule" "app" {
  security_group_id            = aws_security_group.db_sg.id
  referenced_security_group_id = aws_security_group.app_sg.id
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
}
'''
    assert met(read(FIRST / "challenge.tf") + rule, challenge_goals()) == [True, True]


@pytest.mark.parametrize("server", ["web", "app", "db"])
def test_deleting_a_server_never_solves_it(server):
    text, n = re.subn(rf'resource "aws_instance" "{server}" \{{.*?\n\}}\n', "", read(FIRST / "challenge-solved.tf"), flags=re.S)
    assert n == 1
    out = json.loads(run(json.dumps({"main.tf": text}), "[]", json.dumps(challenge_goals())))
    assert out["ok"], out
    assert not all(g["met"] for g in out["goals"])
