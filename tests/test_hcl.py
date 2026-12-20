"""The HCL adapter (tfsandbox/hcl.py): Terraform text straight to a Model."""

import json
from pathlib import Path

import pytest

from _build import COUNT_TF, example_tf, public_net_tf
from tfsandbox.hcl import HclError, model_from_hcl
from tfsandbox.model import load_plan
from tfsandbox.reach import to_internet

FIXTURES = Path(__file__).parent / "fixtures"


def fixture(name):
    return FIXTURES / f"{name}.plan.json"


def three_tier():
    return model_from_hcl(example_tf("three-tier"))


@pytest.mark.parametrize("ex", ["broken-net", "nacl-trap", "three-tier"])
def test_same_addresses_as_plan(ex):
    assert set(model_from_hcl(example_tf(ex)).model.resources) == set(load_plan(fixture(ex)).resources)


def test_string_literals_are_unquoted():
    assert three_tier().model.get("aws_subnet.public").values["cidr_block"] == "10.0.1.0/24"


def test_references_become_refs():
    web = three_tier().model.get("aws_instance.web")
    assert web.refs["subnet_id"] == ["aws_subnet.public"]
    assert web.refs["vpc_security_group_ids"] == ["aws_security_group.web_sg"]


def test_inline_block_refs_collected():
    assert three_tier().model.get("aws_route_table.public").refs["route"] == ["aws_internet_gateway.igw"]


def test_sg_rule_keeps_per_rule_security_groups():
    sg = three_tier().model.get("aws_security_group.app_sg")
    assert sg.values["ingress"][0]["security_groups"] == ["aws_security_group.web_sg"]


def test_block_markers_stripped():
    assert "__is_block__" not in json.dumps({a: r.values for a, r in three_tier().model.resources.items()})


def test_spans_cover_resource_blocks():
    assert three_tier().spans["aws_instance.web"] == ("main.tf", 130, 136)
    assert three_tier().spans["aws_security_group.db_sg"] == ("main.tf", 118, 127)


FOR_EACH_TF = '''
resource "aws_vpc" "v" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_subnet" "s" {
  for_each   = { a = "10.0.1.0/24" }
  vpc_id     = aws_vpc.v.id
  cidr_block = each.value
}
'''

DYNAMIC_TF = '''
resource "aws_security_group" "g" {
  dynamic "ingress" {
    for_each = [80, 443]
    content {
      from_port = ingress.value
      to_port   = ingress.value
      protocol  = "tcp"
    }
  }
}
'''

VAR_CIDR_TF = '''
variable "cidr" {
  type = string
}
resource "aws_vpc" "v" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_subnet" "s" {
  vpc_id     = aws_vpc.v.id
  cidr_block = var.cidr
}
'''

CIDRSUBNET_TF = '''
resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_subnet" "s" {
  vpc_id     = aws_vpc.main.id
  cidr_block = cidrsubnet(aws_vpc.main.cidr_block, 8, 1)
}
'''

AWS_ROUTE_TF = '''
resource "aws_route_table" "rt" {
}
resource "aws_route" "r" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "0.0.0.0/0"
}
'''


@pytest.mark.parametrize("snippet, construct, address", [
    (COUNT_TF, "count", "aws_instance.y"),
    (FOR_EACH_TF, "for_each", "aws_subnet.s"),
    (DYNAMIC_TF, "dynamic", "aws_security_group.g"),
    (VAR_CIDR_TF, "var.cidr", "aws_subnet.s"),
    (CIDRSUBNET_TF, "cidr_block", "aws_subnet.s"),
    (AWS_ROUTE_TF, "aws_route", "aws_route.r"),
])
def test_unsupported_is_named(snippet, construct, address):
    with pytest.raises(HclError) as e:
        model_from_hcl(snippet)
    assert e.value.kind == "unsupported" and construct in e.value.message and e.value.address == address
    assert isinstance(e.value.line, int)


def test_module_and_data_unsupported():
    for snippet, word in [
        ('module "net" {\n  source = "./net"\n}\n', "module"),
        ('data "aws_ami" "ubuntu" {\n  most_recent = true\n}\n', "data"),
    ]:
        with pytest.raises(HclError) as e:
            model_from_hcl(snippet)
        assert e.value.kind == "unsupported" and word in e.value.message


def test_cosmetic_expression_tolerated():
    src = 'resource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n  tags = { Name = "${var.env}-web" }\n}\n'
    assert model_from_hcl(src).model.get("aws_vpc.v").values["tags"] is None


def test_attribute_reference_resolves_to_literal():
    # cidr_blocks = [aws_vpc.v.cidr_block] means the VPC's CIDR, not the VPC itself.
    src = public_net_tf('''
  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [aws_vpc.v.cidr_block]
  }''')
    sg = model_from_hcl(src).model.get("aws_security_group.g")
    assert sg.values["ingress"][0]["cidr_blocks"] == ["10.0.0.0/16"]


def test_inline_sg_rule_without_security_groups_gets_empty_list():
    # Mirrors what `terraform plan` fills in, so a CIDR-only rule never
    # borrows another rule's group references.
    src = public_net_tf('''
  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["10.0.0.0/8"]
  }''')
    sg = model_from_hcl(src).model.get("aws_security_group.g")
    assert sg.values["ingress"][0]["security_groups"] == []


def test_ignored_types_listed():
    src = example_tf("three-tier") + '\nresource "aws_s3_bucket" "logs" {\n  bucket = "${var.name}-logs"\n}\n'
    assert model_from_hcl(src).ignored == ["aws_s3_bucket.logs"]


def test_parse_error_has_line():
    text = example_tf("three-tier")
    broken = text[: text.rstrip().rfind("}")]
    with pytest.raises(HclError) as e:
        model_from_hcl(broken)
    assert e.value.kind == "parse" and isinstance(e.value.line, int)


def test_standalone_egress_rule_counts():
    src = public_net_tf(extra='''
resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.g.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}''')
    m = model_from_hcl(src).model
    assert to_internet(m, "aws_instance.i", 443).reachable
    assert to_internet(m, "aws_instance.i", 22).blocked_at.name == "Security group"
