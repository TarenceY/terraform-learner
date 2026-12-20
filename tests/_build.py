"""Test helper: build a small Model by hand, without a plan file.

    model_of({"aws_vpc.main": ({"cidr_block": "10.0.0.0/16"}, {})})

Each entry maps a resource address to `(values, refs)`; type and name are
split from the address.
"""

from __future__ import annotations

from typing import Any

from tfsandbox.model import Model, Resource, split_address


def model_of(spec: dict[str, tuple[dict[str, Any], dict[str, list[str]]]]) -> Model:
    resources = {}
    for address, (values, refs) in spec.items():
        _, type_, name = split_address(address)
        resources[address] = Resource(address=address, type=type_, name=name, values=values, refs=refs)
    return Model(resources)


# ---- inline Terraform snippets shared by the HCL-based tests ----

ROOT = __import__("pathlib").Path(__file__).resolve().parent.parent


def example_tf(name: str) -> str:
    """The text of examples/<name>/main.tf."""
    return (ROOT / "examples" / name / "main.tf").read_text(encoding="utf-8")


def public_net_tf(sg_body: str = "", extra: str = "") -> str:
    """A VPC with one public subnet (route to an IGW), security group
    `aws_security_group.g` with body `sg_body`, and instance
    `aws_instance.i` in that subnet. `extra` is appended verbatim."""
    return f'''
resource "aws_vpc" "v" {{
  cidr_block = "10.0.0.0/16"
}}
resource "aws_internet_gateway" "igw" {{
  vpc_id = aws_vpc.v.id
}}
resource "aws_subnet" "s" {{
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.1.0/24"
}}
resource "aws_route_table" "rt" {{
  vpc_id = aws_vpc.v.id
  route {{
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }}
}}
resource "aws_route_table_association" "a" {{
  subnet_id      = aws_subnet.s.id
  route_table_id = aws_route_table.rt.id
}}
resource "aws_security_group" "g" {{
  vpc_id = aws_vpc.v.id
{sg_body}
}}
resource "aws_instance" "i" {{
  subnet_id              = aws_subnet.s.id
  vpc_security_group_ids = [aws_security_group.g.id]
}}
{extra}
'''


COUNT_TF = '''
resource "aws_vpc" "v" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_instance" "y" {
  count = 2
  ami   = "ami-123"
}
'''


def many_instances_tf(n: int) -> str:
    """One public subnet holding n instances that share one group opening 80."""
    instances = "".join(
        f'''
resource "aws_instance" "i{k:02d}" {{
  subnet_id              = aws_subnet.s.id
  vpc_security_group_ids = [aws_security_group.g.id]
}}'''
        for k in range(n)
    )
    body = '''
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["10.0.0.0/16"]
  }'''
    return public_net_tf(body, instances).replace(
        'resource "aws_instance" "i" {', 'resource "aws_instance" "i_first" {'
    )


TWO_VPCS_TF = '''
resource "aws_vpc" "a" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_vpc" "b" {
  cidr_block = "10.1.0.0/16"
}
resource "aws_subnet" "sa" {
  vpc_id     = aws_vpc.a.id
  cidr_block = "10.0.1.0/24"
}
resource "aws_subnet" "sb" {
  vpc_id     = aws_vpc.b.id
  cidr_block = "10.1.1.0/24"
}
resource "aws_security_group" "g" {
  vpc_id = aws_vpc.a.id
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_instance" "x" {
  subnet_id              = aws_subnet.sa.id
  vpc_security_group_ids = [aws_security_group.g.id]
}
resource "aws_instance" "y" {
  subnet_id              = aws_subnet.sb.id
  vpc_security_group_ids = [aws_security_group.g.id]
}
'''
