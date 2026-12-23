"""A setting that takes a list is refused when it's written without its square
brackets, and a setting that takes one value is refused when it's given a
list. Terraform rejects both. Read as they are, they draw a wrong map:
`cidr_blocks = "0.0.0.0/0"` was read one character at a time."""

import json
from pathlib import Path

import pytest

from _build import in_a_vpc
from tfsandbox import web
from tfsandbox.hcl import SUPPORTED_TYPES, HclError
from tfsandbox.settings import SETTINGS
from tfsandbox.unfold import model_from_files

THREE_TIER = (Path(__file__).parent.parent / "examples" / "three-tier" / "main.tf").read_text()

# From the AWS provider's own schemas, 3.0.0 to 6.75.0. A dot is a setting
# inside a block or a rule.
LISTS = [
    ("aws_default_route_table", "propagating_vgws"),
    ("aws_instance", "ipv6_addresses"),
    ("aws_instance", "secondary_private_ips"),
    ("aws_instance", "security_groups"),
    ("aws_instance", "vpc_security_group_ids"),
    ("aws_nat_gateway", "availability_zone_address.allocation_ids"),
    ("aws_nat_gateway", "secondary_allocation_ids"),
    ("aws_nat_gateway", "secondary_private_ip_addresses"),
    ("aws_network_acl", "subnet_ids"),
    ("aws_route_table", "propagating_vgws"),
    *(("aws_security_group", f"{rule}.{name}") for rule in ("ingress", "egress")
      for name in ("cidr_blocks", "ipv6_cidr_blocks", "prefix_list_ids", "security_groups")),
    ("aws_security_group_rule", "cidr_blocks"),
    ("aws_security_group_rule", "ipv6_cidr_blocks"),
    ("aws_security_group_rule", "prefix_list_ids"),
]
MAPS = {"tags", "tags_all", "volume_tags"}
RULE_LISTS = {("aws_security_group", "ingress"), ("aws_security_group", "egress"),
              ("aws_network_acl", "ingress"), ("aws_network_acl", "egress"), ("aws_route_table", "route"),
              ("aws_default_route_table", "route")}
SINGLES = [
    (type_, f"{path}.{name}" if path else name)
    for type_ in sorted(SETTINGS) for path in sorted(SETTINGS[type_]) for name in sorted(SETTINGS[type_][path])
    if name not in MAPS and (type_, name) not in RULE_LISTS
    and (type_, f"{path}.{name}" if path else name) not in LISTS
]

# Things to point at, all above the resource under test, which starts on line 14.
ABOVE = """locals {
  one  = "10.0.0.0/8"
  many = ["10.0.0.0/8"]
}
variable "one" {
  default = "10.0.0.0/8"
}
variable "many" {
  default = ["10.0.0.0/8"]
}
resource "aws_vpc" "v" {
  cidr_block = "10.0.0.0/16"
}
"""


def _write(type_, path, value):
    """The setting in its resource, one line per block: (text, its line)."""
    *blocks, name = path.split(".")
    lines = [f'resource "{type_}" "r" {{', *(f"{b} {{" for b in blocks), f"{name} = {value}", *("}" for _ in blocks), "}"]
    return "\n".join(lines) + "\n", 2 + len(blocks)


def _refusal(files):
    with pytest.raises(HclError) as e:
        model_from_files(files)
    assert e.value.kind == "unsupported"
    return e.value


def _refused_on_its_line(type_, path, value):
    text, line = _write(type_, path, value)
    e = _refusal({"main.tf": ABOVE + text})
    assert f"`{path.split('.')[-1]}`" in e.message
    assert (e.file, e.line, e.address, e.module) == ("main.tf", 13 + line, f"{type_}.r", "")


# ---- a list without its square brackets ----

@pytest.mark.parametrize("type_, path", LISTS)
def test_every_list_setting_is_refused_without_its_brackets(type_, path):
    _refused_on_its_line(type_, path, '"x"')


@pytest.mark.parametrize("value", [
    "local.one", "var.one", '"${local.one}"', "local.many[0]",
    "aws_vpc.v.id", "aws_vpc.v.cidr_block",
    "80", "true", "{}", "{ a = 1 }",
])
@pytest.mark.parametrize("path", ["ingress.cidr_blocks", "ingress.security_groups"])
def test_anything_that_is_not_a_list_is_refused(path, value):
    _refused_on_its_line("aws_security_group", path, value)


@pytest.mark.parametrize("value", ['[["x"]]', '["x", ["y"]]', "[local.many]", "[{}]", "[null]", "[aws_vpc.v[*].id]"])
def test_a_list_of_anything_but_single_values_is_refused(value):
    _refused_on_its_line("aws_instance", "vpc_security_group_ids", value)


@pytest.mark.parametrize("line, name", [
    (95, "cidr_blocks"), (109, "security_groups"), (115, "cidr_blocks"), (128, "security_groups"),
    (137, "vpc_security_group_ids"), (144, "vpc_security_group_ids"), (151, "vpc_security_group_ids"),
])
def test_missing_brackets_in_the_three_tier_example_are_refused(line, name):
    lines = THREE_TIER.splitlines()
    assert lines[line - 1].split()[0] == name
    lines[line - 1] = lines[line - 1].replace("[", "").replace("]", "")
    e = _refusal({"main.tf": "\n".join(lines) + "\n"})
    assert f"`{name}`" in e.message and e.line == line


# ---- a list where one value goes ----

@pytest.mark.parametrize("type_, path", SINGLES)
def test_every_other_setting_is_refused_with_a_list(type_, path):
    _refused_on_its_line(type_, path, '["x"]')


@pytest.mark.parametrize("value", ["[]", "local.many", "var.many", "[aws_vpc.v.id]", "{}", "{ a = 1 }"])
def test_anything_that_is_not_one_value_is_refused(value):
    _refused_on_its_line("aws_subnet", "vpc_id", value)


# ---- pointing at the right line ----

@pytest.mark.parametrize("body, line", [
    ('  ingress {\n  }\n  ingress {\n    cidr_blocks = "x"\n  }', 5),  # the second block
    ('  ingress = [{\n    from_port = 80\n    cidr_blocks = "x"\n  }]', 4),
    ('  ingress = [{}, {\n    "cidr_blocks" : "x"\n  }]', 3),
    ('  egress {\n  }\n  ingress = [\n    {},\n    local.bad,\n  ]', 4),  # written elsewhere: the list using it
    ("  ingress = concat([], [local.bad])", 2),
])
def test_points_at_the_setting_or_the_rules_it_came_with(body, line):
    text = f'resource "aws_security_group" "r" {{\n{body}\n}}\nlocals {{\n  bad = {{ cidr_blocks = "x" }}\n}}\n'
    e = _refusal({"main.tf": text})
    assert "`cidr_blocks`" in e.message and e.line == line


def test_a_counted_resource_points_at_the_same_line():
    e = _refusal({"main.tf": 'resource "aws_instance" "a" {\n  count = 2\n  vpc_security_group_ids = "x"\n}\n'})
    assert (e.line, e.address) == (3, "aws_instance.a[0]")


def test_a_called_module_names_its_file():
    text = "\n" + _write("aws_security_group", "ingress.cidr_blocks", "var.cidr")[0]
    e = _refusal({
        "main.tf": 'module "m" {\n  source = "./m"\n  cidr = "10.0.0.0/8"\n}\n',
        "m/net.tf": text, "m/vars.tf": 'variable "cidr" {\n}\n',
    })
    assert (e.file, e.line, e.module, e.address) == ("m/net.tf", 4, "m", "module.m.aws_security_group.r")


def test_the_page_gets_the_refusal():
    text = _write("aws_security_group", "ingress.cidr_blocks", '"0.0.0.0/0"')[0]
    out = json.loads(web.run(json.dumps({"main.tf": text})))
    assert out["ok"] is False
    assert (out["error"]["kind"], out["error"]["file"], out["error"]["line"]) == ("unsupported", "main.tf", 3)


# ---- what must keep going through ----

@pytest.mark.parametrize("type_, path", LISTS)
@pytest.mark.parametrize("value", ["null", "[]", '["10.0.0.0/8"]', "local.many", "var.many", "concat(local.many, [])",
                                   "[aws_vpc.v.id]", "[aws_vpc.v.cidr_block]", "aws_vpc.v[*].id"])
def test_every_list_setting_goes_through_with_a_list(type_, path, value):
    model_from_files({"main.tf": in_a_vpc(ABOVE + _write(type_, path, value)[0])})


@pytest.mark.parametrize("type_", sorted(SUPPORTED_TYPES))
@pytest.mark.parametrize("value", ['{ Name = "a" }', "{}", "null"])
def test_tags_go_through(type_, value):
    if "tags" in SETTINGS[type_][""]:
        model_from_files({"main.tf": in_a_vpc(_write(type_, "tags", value)[0])})


def test_comments_are_not_settings():
    text = '# a\nresource "aws_security_group" "r" { # b\n  # c\n  ingress { # d\n    # e\n    cidr_blocks = [ # f\n      "10.0.0.0/8", # g\n    ]\n  }\n}\n'
    model_from_files({"main.tf": text})
