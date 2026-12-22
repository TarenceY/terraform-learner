"""Lesson goals (tfsandbox/challenge.py): each is met or not, by the engine's own checks."""

import pytest
from tfsandbox.challenge import check_goals
from tfsandbox.unfold import model_from_files

START = '''
resource "aws_vpc" "town" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_subnet" "public" {
  vpc_id     = aws_vpc.town.id
  cidr_block = "10.0.1.0/24"
  map_public_ip_on_launch = true
}
resource "aws_security_group" "web" {
  vpc_id = aws_vpc.town.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_instance" "web" {
  ami                    = "ami-1"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.web.id]
}
'''
GATE = 'resource "aws_internet_gateway" "gate" {\n  vpc_id = aws_vpc.town.id\n}\n'
GATE_WITHOUT_VPC_ID = 'resource "aws_internet_gateway" "gate" {\n}\n'
TABLE = '''resource "aws_route_table" "public" {
  vpc_id = aws_vpc.town.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.gate.id
  }
}
'''
TABLE_WITHOUT_ROUTE = 'resource "aws_route_table" "public" {\n  vpc_id = aws_vpc.town.id\n}\n'
TABLE_VIA_AWS_ROUTE = TABLE_WITHOUT_ROUTE + '''resource "aws_route" "out" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.gate.id
}
'''
LINK = '''resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}
'''
GOALS = [
    {"kind": "has_gateway", "vpc": "aws_vpc.town"},
    {"kind": "has_route", "vpc": "aws_vpc.town"},
    {"kind": "trip", "source": "aws_instance.web", "destination": "internet", "port": 443, "want": "arrives"},
]


def model(text):
    return model_from_files({"main.tf": text}).model


@pytest.mark.parametrize("text, met", [
    (START, [False, False, False]),
    (START + GATE, [True, False, False]),
    (START + GATE_WITHOUT_VPC_ID, [False, False, False]),
    (START + GATE + TABLE, [True, True, False]),
    (START + GATE + TABLE_VIA_AWS_ROUTE, [True, True, False]),
    (START + GATE + TABLE_WITHOUT_ROUTE, [True, False, False]),
    (START + GATE + TABLE.replace("0.0.0.0/0", "8.8.8.0/24"), [True, False, False]),
    (START + GATE + TABLE + LINK, [True, True, True]),
])
def test_goals(text, met):
    assert [g["met"] for g in check_goals(model(text), GOALS)] == met


@pytest.mark.parametrize("want", ["arrives", "blocked"])
def test_a_missing_server_is_never_met(want):
    goal = {"kind": "trip", "source": "aws_instance.gone", "destination": "internet", "port": 443, "want": want}
    assert check_goals(model(START), [goal]) == [{"met": False, "note": "There's no server called gone any more."}]


@pytest.mark.parametrize("text, goal, has_note", [
    (START, 0, False),
    (START + GATE_WITHOUT_VPC_ID, 0, True),
    (START + GATE.replace("aws_vpc.town.id", '"aws_vpc.town.id"'), 0, True),
    (START.replace("town", "city"), 0, True),
    (START.replace("town", "city"), 1, True),
    (START + GATE, 1, False),
    (START + GATE + TABLE.replace("vpc_id = aws_vpc.town.id", 'vpc_id = "aws_vpc.town.id"'), 1, True),
    (START + GATE + TABLE_WITHOUT_ROUTE, 1, True),
    (START + GATE, 0, False),
])
def test_a_near_miss_says_why(text, goal, has_note):
    assert bool(check_goals(model(text), GOALS)[goal]["note"]) == has_note


def test_an_unknown_goal_kind_is_an_error():
    with pytest.raises(ValueError):
        check_goals(model(START), [{"kind": "nope"}])
