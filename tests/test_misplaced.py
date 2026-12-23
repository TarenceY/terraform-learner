"""A block written in the wrong place is refused, naming it, its file and its
line, instead of being ignored: a `resource` inside another block, a
top-level block Terraform doesn't have, or a network rule inside a resource
that doesn't take one. So is an attribute outside every block, and a block or
a setting a drawn resource doesn't have, which is usually a misspelt one, and
a rule list that isn't a list, usually one rule without its square brackets."""

import json
from pathlib import Path

import pytest

from _build import in_a_vpc
from tfsandbox import web
from tfsandbox.hcl import SUPPORTED_TYPES, HclError, parse_tf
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


def test_for_each_outside_every_block_is_named():
    assert "`for_each`" in _refusal({"main.tf": WHOLE + "for_each = []\n"}).message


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
    ("aws_default_route_table", "route"),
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


# ---- blocks a drawn resource doesn't have ----

# Every block each drawn type takes, at any depth: the union of the AWS
# provider's own schemas for 3.76.1, 4.67.0, 5.100.0 and 6.75.0, plus the
# rules it takes as a list or as blocks. `timeouts` is left out: see below.
SCHEMA_BLOCKS = {
    "aws_security_group": ["ingress", "egress"],
    "aws_network_acl": ["ingress", "egress"],
    "aws_route_table": ["route"],
    "aws_nat_gateway": ["availability_zone_address"],
    "aws_instance": [
        "capacity_reservation_specification", "capacity_reservation_specification.capacity_reservation_target",
        "cpu_options", "credit_specification", "ebs_block_device", "enclave_options", "ephemeral_block_device",
        "instance_market_options", "instance_market_options.spot_options", "launch_template",
        "maintenance_options", "metadata_options", "network_interface", "primary_network_interface",
        "private_dns_name_options", "root_block_device", "secondary_network_interface",
    ],
}


def _with_block(type_, path):
    names = path.split(".")
    return (f'resource "{type_}" "r" {{\n' + "".join(f"{n} {{\n" for n in names) + "}\n" * len(names) + "}\n")


@pytest.mark.parametrize("type_, block", [
    ("aws_security_group", "ingres"),
    ("aws_security_group", "egres"),
    ("aws_security_group", "Ingress"),
    ("aws_route_table", "rout"),
    ("aws_network_acl", "ingres"),
    ("aws_instance", "root_block_devise"),
    ("aws_vpc", "tags"),  # a setting written as a block, as in old tutorials
])
def test_block_a_drawn_resource_does_not_have_is_refused(type_, block):
    e = _refusal({"main.tf": WHOLE + _with_block(type_, block)})
    assert f"`{block}`" in e.message and f'resource "{type_}" "r"' in e.message
    assert (e.file, e.line, e.module) == ("main.tf", 6, "")


@pytest.mark.parametrize("type_", sorted(SUPPORTED_TYPES))
def test_every_drawn_type_refuses_a_block_it_does_not_have(type_):
    assert _refusal({"main.tf": _with_block(type_, "nonsense")}).line == 2


@pytest.mark.parametrize("type_, path", [
    ("aws_security_group", "ingress.egres"),
    ("aws_instance", "instance_market_options.spot_option"),
    ("aws_instance", "spot_options"),  # real, but only inside instance_market_options
])
def test_block_in_the_wrong_depth_or_misspelt_inside_a_block_is_refused(type_, path):
    assert _refusal({"main.tf": _with_block(type_, path)}).line == 1 + len(path.split("."))


def test_the_page_gets_the_misspelt_block_refusal():
    out = json.loads(web.run(json.dumps({"main.tf": _with_block("aws_security_group", "ingres")})))
    assert out["ok"] is False
    assert (out["error"]["kind"], out["error"]["file"], out["error"]["line"]) == ("unsupported", "main.tf", 2)


def test_misspelt_block_in_a_called_module_names_its_file():
    e = _refusal({"main.tf": 'module "m" {\n  source = "./m"\n}\n', "m/net.tf": _with_block("aws_route_table", "rout")})
    assert (e.file, e.line, e.module) == ("m/net.tf", 2, "m")


# aws_network_acl_rule has a true-or-false setting called `egress`.
LIST_TAKES = TAKES | {("aws_network_acl_rule", "egress")}


@pytest.mark.parametrize("type_, rule", [p for p in EVERY_PAIR if p not in LIST_TAKES])
def test_network_rule_list_in_a_type_that_does_not_take_it_is_refused(type_, rule):
    e = _refusal({"main.tf": f'resource "{type_}" "r" {{\n  {rule} = []\n}}\n'})
    assert f"`{rule}`" in e.message and f'resource "{type_}" "r"' in e.message
    assert (e.file, e.line) == ("main.tf", 2)


def test_network_rule_list_inside_another_block_is_refused():
    text = 'resource "aws_security_group" "g" {\n  ingress {\n    egress = []\n  }\n}\n'
    assert _refusal({"main.tf": text}).line == 3


# ---- settings a drawn resource doesn't have ----

THREE_TIER = (Path(__file__).parent.parent / "examples" / "three-tier" / "main.tf").read_text()


def _resource(type_, body):
    return f'resource "{type_}" "r" {{\n{body}\n}}\n'


@pytest.mark.parametrize("line, right, wrong", [
    (27, "cidr_block", "cidr_bloc"),
    (32, "vpc_id", "vpc_i"),
    (43, "map_public_ip_on_launch", "map_public_ip_on_launc"),
    (49, "gateway_id", "gateway_i"),
    (53, "subnet_id", "subnet_i"),
    (54, "route_table_id", "route_table_i"),
    (92, "from_port", "from_por"),
    (93, "to_port", "to_por"),
    (94, "protocol", "protoco"),
    (109, "security_groups", "security_group"),
    (137, "vpc_security_group_ids", "vpc_security_group_id"),
])
def test_misspelt_setting_in_the_three_tier_example_is_refused(line, right, wrong):
    lines = THREE_TIER.splitlines()
    assert lines[line - 1].split()[0] == right
    lines[line - 1] = lines[line - 1].replace(right, wrong, 1)
    e = _refusal({"main.tf": "\n".join(lines) + "\n"})
    assert f"`{wrong}`" in e.message
    assert (e.file, e.line, e.module) == ("main.tf", line, "")


@pytest.mark.parametrize("type_", sorted(SUPPORTED_TYPES))
def test_every_drawn_type_refuses_a_setting_it_does_not_have(type_):
    e = _refusal({"main.tf": _resource(type_, "  nonsense = 1")})
    assert "`nonsense`" in e.message and f'resource "{type_}" "r"' in e.message
    assert e.line == 2


@pytest.mark.parametrize("type_, body, line", [
    ("aws_security_group", "  ingres = []", 2),
    ("aws_instance", "  root_block_device {\n    volume_siz = 8\n  }", 3),
    ("aws_instance", "  instance_market_options {\n    spot_options {\n      max_pric = 1\n    }\n  }", 4),
    ("aws_instance", "  volume_size = 8", 2),  # real, but only inside a disk's block
    ("aws_instance", '  public_ip = "1.2.3.4"', 2),  # AWS decides it, so Terraform won't take it
    ("aws_instance", "  root_block_device = { volume_size = 8 }", 2),  # a block, not a setting
    ("aws_security_group", "  ingress {\n    count = 2\n  }", 3),  # only a whole resource takes count
])
def test_setting_that_does_not_belong_there_is_refused(type_, body, line):
    assert _refusal({"main.tf": _resource(type_, body)}).line == line


@pytest.mark.parametrize("type_, rule, body, line", [
    ("aws_security_group", "ingress", "[{\n    from_por = 80\n  }]", 3),
    ("aws_security_group", "egress", '[{ from_port = 80 }, {\n    "to_por" = 80\n  }]', 3),
    ("aws_security_group", "ingress", "[\n    { protoco : 6 },\n  ]", 3),
    ("aws_network_acl", "ingress", "[{\n    rule_number = 1\n  }]", 3),  # it's rule_no here
    ("aws_route_table", "route", '[{\n    destination_cidr_block = "0.0.0.0/0"\n  }]', 3),  # it's cidr_block here
])
def test_misspelt_setting_in_a_list_of_rules_is_refused_with_its_own_line(type_, rule, body, line):
    e = _refusal({"main.tf": _resource(type_, f"  {rule} = {body}")})
    assert (e.file, e.line) == ("main.tf", line)


@pytest.mark.parametrize("value", [
    "local.rules", "[local.rules[0]]", "concat([], local.rules)", "concat([{ from_por = 80 }], [])",
    "[merge({ from_por = 80 }, { to_port = 80 })]", "var.rules",
])
def test_misspelt_setting_in_rules_written_elsewhere_is_refused(value):
    rules = "[{ from_por = 80 }]"
    text = f'locals {{\n  rules = {rules}\n}}\nvariable "rules" {{\n  default = {rules}\n}}\n'
    e = _refusal({"main.tf": text + _resource("aws_security_group", f"  ingress = {value}")})
    assert "`from_por`" in e.message
    # The rules can come from anywhere, so it points at the resource using them.
    assert (e.file, e.line, e.address) == ("main.tf", 7, "aws_security_group.r")


@pytest.mark.parametrize("own", ["vpc_id", "egress"])
def test_a_groups_own_setting_in_rules_written_elsewhere_is_refused(own):
    text = f"locals {{\n  rules = [{{ {own} = null }}]\n}}\n" + _resource("aws_security_group", "  ingress = local.rules")
    assert f"`{own}`" in _refusal({"main.tf": text}).message


def test_the_page_gets_the_misspelt_setting_refusal():
    out = json.loads(web.run(json.dumps({"main.tf": _resource("aws_subnet", '  cidr_bloc = "10.0.0.0/24"')})))
    assert out["ok"] is False
    assert (out["error"]["kind"], out["error"]["file"], out["error"]["line"]) == ("unsupported", "main.tf", 2)


def test_misspelt_setting_in_a_called_module_names_its_file():
    e = _refusal({"main.tf": 'module "m" {\n  source = "./m"\n}\n', "m/net.tf": _resource("aws_vpc", "  cidr = 1")})
    assert (e.file, e.line, e.module) == ("m/net.tf", 2, "m")


# ---- rules that aren't in a list ----

RULE_LISTS = sorted(TAKES)


@pytest.mark.parametrize("type_, rule", RULE_LISTS)
@pytest.mark.parametrize("value", ["{}", "{\n    description = null\n  }", "{ nonsense = 1 }"])
def test_one_rule_without_its_square_brackets_is_refused_with_its_own_line(type_, rule, value):
    e = _refusal({"main.tf": WHOLE + _resource(type_, f"  tags = {{}}\n  {rule} = {value}")})
    assert f"`{rule}`" in e.message and f'resource "{type_}" "r"' in e.message
    assert (e.file, e.line, e.module) == ("main.tf", 7, "")


@pytest.mark.parametrize("type_, rule", RULE_LISTS)
@pytest.mark.parametrize("value", [
    "local.rule", "var.rule", "merge(local.rule, {})",  # one rule, written elsewhere
    '"x"', "80", "true", "aws_vpc.v.id",
    '["x"]', "[null]", "[[local.rule]]", "[aws_vpc.v.id]",  # a list, but not of rules
])
def test_anything_else_that_is_not_a_list_of_rules_is_refused(type_, rule, value):
    text = ('locals {\n  rule = { description = null }\n}\n'
            'variable "rule" {\n  default = { description = null }\n}\n'
            'resource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n}\n')
    e = _refusal({"main.tf": text + _resource(type_, f"  {rule} = {value}")})
    assert f"`{rule}`" in e.message
    # The rule can come from anywhere, so it points at the resource using it.
    assert (e.file, e.line, e.address) == ("main.tf", 10, f"{type_}.r")


@pytest.mark.parametrize("value", [
    "aws_vpc.v.cidr_block", "[aws_vpc.v.cidr_block]",
    "aws_security_group.other.ingress",  # Terraform takes this one, but CloudVane can't follow it
])
def test_rules_read_from_another_resource_are_refused(value):
    text = ('resource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n}\n'
            'resource "aws_security_group" "other" {\n  ingress = []\n}\n')
    e = _refusal({"main.tf": text + _resource("aws_security_group", f"  ingress = {value}")})
    assert "ingress" in e.message
    assert (e.file, e.line, e.address) == ("main.tf", 7, "aws_security_group.r")


def test_the_page_gets_the_missing_brackets_refusal():
    text = WHOLE + _resource("aws_security_group", "  ingress = { from_port = 80 }")
    out = json.loads(web.run(json.dumps({"main.tf": text})))
    assert out["ok"] is False
    assert (out["error"]["kind"], out["error"]["file"], out["error"]["line"]) == ("unsupported", "main.tf", 6)


def test_missing_brackets_in_a_called_module_name_its_file():
    e = _refusal({"main.tf": 'module "m" {\n  source = "./m"\n}\n', "m/net.tf": _resource("aws_route_table", "  route = {}")})
    assert (e.file, e.line, e.module) == ("m/net.tf", 2, "m")


# ---- what must keep going through ----

@pytest.mark.parametrize("type_, rule", RULE_LISTS)
@pytest.mark.parametrize("value", ["null", "[local.rule]", "[{}, {}]", "concat([local.rule], [])"])
def test_a_list_of_rules_or_none_goes_through(type_, rule, value):
    text = "locals {\n  rule = {}\n}\n"
    model_from_files({"main.tf": in_a_vpc(text + _resource(type_, f"  {rule} = {value}"))})


@pytest.mark.parametrize("type_, setting", [
    ("aws_instance", "monitoring"), ("aws_instance", "ebs_optimized"),  # real, but the map doesn't use them
    ("aws_instance", "cpu_core_count"), ("aws_vpc", "enable_classiclink"),  # gone from newer providers
    ("aws_route", "instance_id"), ("aws_eip", "vpc"),
    ("aws_instance", "force_destroy"), ("aws_subnet", "ipv4_ipam_pool_id"),  # only in newer providers
    *((t, "region") for t in sorted(SUPPORTED_TYPES)),
])
def test_setting_from_any_provider_version_goes_through(type_, setting):
    # Only this check: some of these are refused later, for their own reasons.
    assert parse_tf(_resource(type_, f"  {setting} = null"))[1] is None


@pytest.mark.parametrize("type_", sorted(SUPPORTED_TYPES))
@pytest.mark.parametrize("setting", ["count = 1", "depends_on = []", "provider = aws.west", "for_each = {}"])
def test_terraforms_own_settings_go_through_in_every_drawn_type(type_, setting):
    assert parse_tf(_resource(type_, f"  {setting}"))[1] is None


def test_for_each_keeps_its_own_message():
    e = _refusal({"main.tf": _resource("aws_vpc", "  for_each = {}")})
    assert "for_each" in e.message and e.address == "aws_vpc.r"


@pytest.mark.parametrize("text", [
    _resource("aws_vpc", '  tags = {\n    cidr_bloc = "a"\n    "Any thing" = "b"\n  }'),
    _resource("aws_instance", '  root_block_device {\n    tags = { nonsense = "a" }\n  }'),
    _resource("aws_instance", "  lifecycle {\n    nonsense = true\n  }"),
    _resource("aws_s3_bucket", '  buckt = "b"'),  # not drawn
    'data "aws_vpc" "v" {\n  nonsense = 1\n}\n',
    'provider "aws" {\n  nonsense = 1\n}\n',
])
def test_names_that_are_not_ours_to_judge_go_through(text):
    model_from_files({"main.tf": WHOLE + text})


@pytest.mark.parametrize("type_, rule, keys", [
    ("aws_security_group", "ingress", "cidr_blocks description from_port ipv6_cidr_blocks prefix_list_ids protocol "
                                      "security_groups self to_port"),
    ("aws_network_acl", "egress", "action cidr_block from_port icmp_code icmp_type ipv6_cidr_block protocol rule_no "
                                  "to_port"),
    ("aws_route_table", "route", "carrier_gateway_id cidr_block core_network_arn destination_prefix_list_id "
                                 "egress_only_gateway_id gateway_id instance_id ipv6_cidr_block local_gateway_id "
                                 "nat_gateway_id network_interface_id odb_network_arn transit_gateway_id "
                                 "vpc_endpoint_id vpc_peering_connection_id"),
])
@pytest.mark.parametrize("shape", ["{rule} = [{{\n{body}\n}}]", "{rule} {{\n{body}\n}}"])
def test_every_setting_of_a_rule_goes_through(type_, rule, keys, shape):
    body = "\n".join(f"{k} = null" for k in keys.split())
    assert parse_tf(_resource(type_, shape.format(rule=rule, body=body)))[1] is None


@pytest.mark.parametrize("rule", ["ingress {{\n{body}\n}}", "ingress = [{{\n{body}\n}}]", "ingress = concat([{{\n{body}\n}}], [])"])
def test_comments_inside_a_rule_are_not_settings(rule):
    body = "# web\n  from_port = 80 # in\n  /* out */\n  to_port = 80"
    model_from_files({"main.tf": WHOLE + _resource("aws_security_group", rule.format(body=body))})


def test_rules_written_elsewhere_go_through():
    text = 'locals {\n  rules = [{ from_port = 80, to_port = 80, protocol = "tcp", cidr_blocks = ["0.0.0.0/0"] }]\n}\n'
    model_from_files({"main.tf": WHOLE + text + _resource("aws_security_group", "  ingress = local.rules")})


@pytest.mark.parametrize("type_, path", [(t, p) for t, paths in SCHEMA_BLOCKS.items() for p in paths])
def test_every_block_in_the_aws_schema_goes_through(type_, path):
    # Only this check: an empty launch_template is refused later, for its own reason.
    assert parse_tf(_with_block(type_, path))[1] is None


@pytest.mark.parametrize("type_", sorted(SUPPORTED_TYPES))
@pytest.mark.parametrize("block", [
    "timeouts {\n  create = \"5m\"\n}",  # not on every type, but it can't change the map
    "lifecycle {\n  ignore_changes = [tags]\n  postcondition {\n  }\n  action_trigger {\n  }\n}",
    'connection {\n  host = "h"\n}',
    'provisioner "remote-exec" {\n  connection {\n  }\n}',
])
def test_terraforms_own_blocks_go_through_in_every_drawn_type(type_, block):
    # Only this check: an empty aws_route is refused later, for its own reason.
    assert parse_tf(f'resource "{type_}" "r" {{\n{block}\n}}\n')[1] is None


def test_dynamic_is_still_refused_as_dynamic():
    e = _refusal({"main.tf": 'resource "aws_security_group" "g" {\n  dynamic "ingress" {\n    content {\n    }\n  }\n}\n'})
    assert "dynamic" in e.message and e.address == "aws_security_group.g"


@pytest.mark.parametrize("type_, rule", sorted(TAKES))
def test_network_rule_list_where_it_belongs_goes_through(type_, rule):
    model_from_files({"main.tf": in_a_vpc(f'{WHOLE}resource "{type_}" "r" {{\n  {rule} = []\n}}\n')})


@pytest.mark.parametrize("text", [
    'resource "aws_network_acl_rule" "r" {\n  egress = true\n}\n',
    'resource "aws_vpc" "v" {\n  tags = {\n    ingress = "a"\n    route = "b"\n  }\n}\n',
    'resource "aws_s3_bucket" "b" {\n  versionin {\n  }\n  ingress = []\n}\n',  # not drawn
    'data "aws_vpc" "v" {\n  filtr {\n  }\n}\n',
])
def test_look_alikes_go_through(text):
    model_from_files({"main.tf": WHOLE + text})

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
    model_from_files({"main.tf": in_a_vpc(f'{WHOLE}resource "{type_}" "r" {{\n  {rule} {{\n  }}\n}}\n')})


@pytest.mark.parametrize("type_, rule", [
    ("aws_appmesh_route", "route"),  # not drawn, so its blocks aren't ours to judge
    ("google_compute_firewall", "ingress"),
])
def test_network_rule_in_a_type_that_is_not_drawn_goes_through(type_, rule):
    model_from_files({"main.tf": f'{WHOLE}resource "{type_}" "r" {{\n  {rule} {{\n  }}\n}}\n'})


def test_an_instances_own_blocks_go_through():
    blocks = ("root_block_device", "ebs_block_device", "metadata_options", "credit_specification", "timeouts")
    model_from_files({"main.tf": SERVER + "".join(f"  {b} {{\n  }}\n" for b in blocks) + "}\n"})
