"""A block written in the wrong place is refused, naming it, its file and its
line, instead of being ignored: a `resource` inside another block, a
top-level block Terraform doesn't have, or a network rule inside a resource
that doesn't take one. So is an attribute outside every block."""

import json

import pytest

from tfsandbox import web
from tfsandbox.hcl import SUPPORTED_TYPES, HclError
from tfsandbox.unfold import model_from_files

SERVER = 'resource "aws_instance" "app" {\n  ami           = "ami-1"\n  instance_type = "t3.micro"\n'
GATE = '  resource "aws_internet_gateway" "gate" {\n    vpc_id = "x"\n  }\n'
WHOLE = SERVER + "}\n"


def _refusal(files):
    with pytest.raises(HclError) as e:
        model_from_files(files)
    assert e.value.kind == "unsupported"
    return e.value


def test_resource_inside_a_resource_is_refused_with_its_own_line():
    e = _refusal({"main.tf": SERVER + GATE + "}\n"})
    assert 'resource "aws_internet_gateway" "gate"' in e.message
    assert 'resource "aws_instance" "app"' in e.message
    assert (e.file, e.line, e.module) == ("main.tf", 4, "")


def test_the_page_gets_the_refusal():
    out = json.loads(web.run(json.dumps({"main.tf": SERVER + GATE + "}\n"})))
    assert out["ok"] is False
    assert (out["error"]["kind"], out["error"]["file"], out["error"]["line"]) == ("unsupported", "main.tf", 4)


def test_misplaced_resource_is_reported_before_a_reference_to_it():
    route = 'resource "aws_route" "r" {\n  route_table_id = "rt"\n  gateway_id = aws_internet_gateway.gate.id\n}\n'
    e = _refusal({"main.tf": route + SERVER + GATE + "}\n"})
    assert e.line == 8


@pytest.mark.parametrize("outer", [
    'resource "aws_security_group" "g" {\n  ingress {\n',  # deeper than one level
    'resource "aws_s3_bucket" "b" {\n  versioning {\n',  # a type that isn't drawn
    'variable "v" {\n  validation {\n',
])
def test_resource_deep_inside_a_block_is_refused(outer):
    e = _refusal({"main.tf": outer + GATE + "  }\n}\n" + WHOLE})
    assert "aws_internet_gateway" in e.message and e.line == 3


@pytest.mark.parametrize("head", [
    'data "aws_ami" "a"', 'variable "a"', 'output "a"', 'module "a"', 'provider "aws"', "resource aws_vpc v",
])
def test_other_labelled_top_level_blocks_inside_a_resource_are_refused(head):
    assert _refusal({"main.tf": f"{SERVER}  {head} {{\n  }}\n}}\n"}).line == 4


@pytest.mark.parametrize("head, name", [
    ("ingress", "ingress"),
    ("route", "route"),
    ('resorce "aws_vpc" "v"', 'resorce "aws_vpc" "v"'),
    ("required_providers", "required_providers"),
])
def test_unknown_top_level_block_is_refused(head, name):
    e = _refusal({"main.tf": f"{WHOLE}\n{head} {{\n}}\n"})
    assert name in e.message
    assert (e.file, e.line, e.address) == ("main.tf", 6, None)


def test_line_skips_look_alikes_in_comments_and_heredocs():
    text = ('# ingress {\n/*\ningress {\n}\n*/\nresource "aws_s3_bucket" "b" {\n'
            "  policy = <<EOT\ningress {\n}\nEOT\n}\ningress {\n}\n")
    assert _refusal({"main.tf": text}).line == 12


def test_first_misplaced_block_in_the_file_is_reported():
    assert _refusal({"main.tf": SERVER + GATE + "}\ningress {\n}\n"}).line == 4


def test_misplaced_block_in_a_called_module_names_its_file():
    e = _refusal({
        "main.tf": 'module "m" {\n  source = "./m"\n}\n' + WHOLE,
        "m/net.tf": "\negress {\n}\n",
    })
    assert (e.file, e.line, e.module) == ("m/net.tf", 2, "m")


def test_folder_nothing_calls_is_still_left_alone():
    # Terraform never reads it either.
    model_from_files({"main.tf": WHOLE, "old/net.tf": "ingress {\n}\n"})


# ---- attributes outside every block ----

@pytest.mark.parametrize("value", ['"x"', "aws_subnet.a.id", "[\n  1,\n]", "{ a = 1 }", "<<EOT\nhi\nEOT"])
def test_attribute_outside_every_block_is_refused(value):
    e = _refusal({"main.tf": f"{WHOLE}\nsubnet_id = {value}\n"})
    assert "`subnet_id`" in e.message
    assert (e.file, e.line, e.module, e.address) == ("main.tf", 6, "", None)


def test_the_page_gets_the_attribute_refusal():
    out = json.loads(web.run(json.dumps({"main.tf": 'subnet_id = "x"\n' + WHOLE})))
    assert out["ok"] is False
    assert (out["error"]["kind"], out["error"]["file"], out["error"]["line"]) == ("unsupported", "main.tf", 1)


@pytest.mark.parametrize("text, line", [
    ('a = 1\ningress {\n}\n', 1),
    ('ingress {\n}\na = 1\n', 1),
    (SERVER + GATE + "}\na = 1\n", 4),
])
def test_first_mistake_wins_whether_attribute_or_block(text, line):
    assert _refusal({"main.tf": text}).line == line


def test_attribute_outside_every_block_in_a_called_module_names_its_file():
    e = _refusal({"main.tf": 'module "m" {\n  source = "./m"\n}\n' + WHOLE, "m/net.tf": "\na = 1\n"})
    assert (e.file, e.line, e.module) == ("m/net.tf", 2, "m")


@pytest.mark.parametrize("path", ["terraform.tfvars", "net.auto.tfvars"])
def test_tfvars_attributes_go_through(path):
    model_from_files({"main.tf": WHOLE + 'variable "a" {\n}\n', path: 'a = "x"\n'})


# ---- network rules inside a resource that doesn't take them ----

# From the AWS provider's own schema, the same in 3.76, 4.67, 5.100 and 6.75.
TAKES = {
    ("aws_security_group", "ingress"), ("aws_security_group", "egress"),
    ("aws_network_acl", "ingress"), ("aws_network_acl", "egress"),
    ("aws_route_table", "route"),
}
EVERY_PAIR = [(t, rule) for t in sorted(SUPPORTED_TYPES) for rule in ("ingress", "egress", "route")]


@pytest.mark.parametrize("type_, rule", [p for p in EVERY_PAIR if p not in TAKES])
def test_network_rule_in_a_type_that_does_not_take_it_is_refused(type_, rule):
    e = _refusal({"main.tf": f'resource "{type_}" "r" {{\n  {rule} {{\n    from_port = 80\n  }}\n}}\n'})
    assert f"`{rule}`" in e.message and f'resource "{type_}" "r"' in e.message
    assert (e.file, e.line) == ("main.tf", 2)


def test_the_page_gets_the_network_rule_refusal():
    out = json.loads(web.run(json.dumps({"main.tf": SERVER + "  ingress {\n    from_port = 80\n  }\n}\n"})))
    assert out["ok"] is False
    assert (out["error"]["kind"], out["error"]["file"], out["error"]["line"]) == ("unsupported", "main.tf", 4)


@pytest.mark.parametrize("head", [
    'resource "aws_security_group" "g" {\n  ingress {',
    'resource "aws_instance" "i" {\n  root_block_device {',
])
def test_network_rule_nested_inside_another_block_is_refused(head):
    e = _refusal({"main.tf": head + "\n    egress {\n    }\n  }\n}\n"})
    assert "`egress`" in e.message and e.line == 3


def test_network_rule_in_a_resource_with_bare_labels_is_refused():
    assert _refusal({"main.tf": "resource aws_instance i {\n  route {\n  }\n}\n"}).line == 2


# ---- what must keep going through ----

@pytest.mark.parametrize("block", [
    'terraform {\n  required_providers {\n  }\n  backend "s3" {\n  }\n  provider_meta "aws" {\n  }\n}',
    'provider "aws" {\n  default_tags {\n  }\n}',
    'variable "v" {\n  validation {\n  }\n}',
    "locals {\n  resource = { a = 1 }\n}",
    'output "o" {\n  value = 1\n  precondition {\n  }\n}',
    'module "m" {\n  source = "./m"\n}',
    'data "aws_ami" "a" {\n  filter {\n  }\n}',
    'resource "aws_vpc" "v" {\n}',
    "moved {\n  from = aws_vpc.a\n  to   = aws_vpc.b\n}",
    'import {\n  to = aws_vpc.v\n  id = "vpc-1"\n}',
    "removed {\n  from = aws_vpc.v\n  lifecycle {\n    destroy = false\n  }\n}",
    'check "c" {\n  data "aws_ami" "a" {\n  }\n  assert {\n  }\n}',
    'ephemeral "aws_secret" "e" {\n}',
    'action "aws_lambda_invoke" "a" {\n  config {\n  }\n}',
])
def test_every_real_top_level_block_goes_through(block):
    model_from_files({"main.tf": WHOLE + block + "\n", "m/main.tf": ""})


@pytest.mark.parametrize("inner", [
    '  provisioner "local-exec" {\n    command = "x"\n  }\n',
    "  lifecycle {\n    precondition {\n    }\n  }\n",
    '  tags = { resource = "a", data = "b" }\n',
])
def test_real_blocks_inside_a_resource_go_through(inner):
    model_from_files({"main.tf": SERVER + inner + "}\n"})


def test_a_providers_own_unlabelled_resource_block_goes_through():
    # kubernetes_horizontal_pod_autoscaler_v2 really has one.
    model_from_files({"main.tf": WHOLE + 'resource "kubernetes_horizontal_pod_autoscaler_v2" "h" {\n  spec {\n'
                      '    metric {\n      type = "Resource"\n      resource {\n        name = "cpu"\n      }\n    }\n  }\n}\n'})


@pytest.mark.parametrize("type_, rule", sorted(TAKES))
def test_network_rule_where_it_belongs_goes_through(type_, rule):
    model_from_files({"main.tf": f'{WHOLE}resource "{type_}" "r" {{\n  {rule} {{\n  }}\n}}\n'})


@pytest.mark.parametrize("type_, rule", [
    ("aws_appmesh_route", "route"),  # not drawn, so its blocks aren't ours to judge
    ("google_compute_firewall", "ingress"),
])
def test_network_rule_in_a_type_that_is_not_drawn_goes_through(type_, rule):
    model_from_files({"main.tf": f'{WHOLE}resource "{type_}" "r" {{\n  {rule} {{\n  }}\n}}\n'})


def test_an_instances_own_blocks_go_through():
    blocks = ("root_block_device", "ebs_block_device", "metadata_options", "credit_specification", "timeouts")
    model_from_files({"main.tf": SERVER + "".join(f"  {b} {{\n  }}\n" for b in blocks) + "}\n"})
