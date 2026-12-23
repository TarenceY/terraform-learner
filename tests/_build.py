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


def example_files(name: str) -> dict[str, str]:
    """Every .tf, terraform.tfvars and *.auto.tfvars under examples/<name>,
    keyed by path relative to that folder."""
    base = ROOT / "examples" / name
    return {
        path.relative_to(base).as_posix(): path.read_text(encoding="utf-8")
        for path in sorted(base.rglob("*"))
        if path.is_file()
        and (path.suffix == ".tf" or path.name == "terraform.tfvars" or path.name.endswith(".auto.tfvars"))
    }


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
  map_public_ip_on_launch = true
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


FOR_EACH_TF = '''
resource "aws_vpc" "v" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_instance" "y" {
  for_each = { a = 1 }
  ami      = "ami-123"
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


# ---- multi-file projects ----

_NETWORK_TF = '''
variable "vpc_cidr" {
  default = "10.0.0.0/16"
}
resource "aws_vpc" "main" {
  cidr_block = var.vpc_cidr
}
resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
}
resource "aws_subnet" "public" {
  vpc_id     = aws_vpc.main.id
  cidr_block = cidrsubnet(var.vpc_cidr, 8, 1)
  map_public_ip_on_launch = true
}
resource "aws_route_table" "rt" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
}
resource "aws_route_table_association" "a" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.rt.id
}
output "vpc_id" {
  value = aws_vpc.main.id
}
output "subnet_id" {
  value = aws_subnet.public.id
}
'''

_WEB_TF = '''
variable "vpc_id" {}
variable "subnet_id" {}
variable "env" {
  default = "dev"
}
variable "app_cidr" {
  default = "0.0.0.0/0"
}
resource "aws_security_group" "app" {
  vpc_id = var.vpc_id
  name   = "${var.env}-app"
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = [var.app_cidr]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_instance" "app" {
  subnet_id              = var.subnet_id
  vpc_security_group_ids = [aws_security_group.app.id]
  tags = {
    Name = "${var.env}-app"
  }
}
'''

NET_AND_WEB = {
    "main.tf": '''
module "network" {
  source = "./modules/network"
}
module "web" {
  source    = "./modules/web"
  vpc_id    = module.network.vpc_id
  subnet_id = module.network.subnet_id
}
''',
    "modules/network/main.tf": _NETWORK_TF,
    "modules/web/main.tf": _WEB_TF,
}

TWO_WEBS = {
    "main.tf": NET_AND_WEB["main.tf"] + '''
module "web_b" {
  source    = "./modules/web"
  vpc_id    = module.network.vpc_id
  subnet_id = module.network.subnet_id
  env       = "prod"
  app_cidr  = "10.0.0.0/8"
}
''',
    "modules/network/main.tf": _NETWORK_TF,
    "modules/web/main.tf": _WEB_TF,
}


def in_a_vpc(text: str) -> str:
    """`text`, with each aws_default_route_table in it given the VPC it can't
    do without. For tests that write one bare resource of every type."""
    header = 'resource "aws_default_route_table" "r" {\n'
    if header not in text:
        return text
    own = "  default_route_table_id = aws_vpc.own.default_route_table_id\n"
    return text.replace(header, header + own) + 'resource "aws_vpc" "own" {\n}\n'
