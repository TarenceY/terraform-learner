"""Conditionals (`a ? b : c`), comparisons and logic.

The answers in TERRAFORM are what `terraform console` printed (1.9.8 and
1.17.3) with the same variables.
"""

import pytest

from tfsandbox.expr import Ref, Unsupported, evaluate
from tfsandbox.hcl import HclError
from tfsandbox.unfold import model_from_files

VARIABLES = '''
variable "ls" {
  type    = list(string)
  default = []
}
variable "ln" {
  type    = list(number)
  default = [1, 2]
}
variable "ls1" {
  type    = list(string)
  default = [1]
}
variable "ms" {
  type    = map(string)
  default = { a = 1 }
}
variable "nul" {
  type    = string
  default = null
}
variable "nn" {
  default = null
}
variable "num" {
  type    = number
  default = null
}
variable "sset" {
  type    = set(string)
  default = ["a", "a", "b"]
}
variable "obj" {
  type    = object({ a = string, c = optional(number, 3), d = optional(string) })
  default = { a = 1, b = 2 }
}
variable "la" {
  type    = list(any)
  default = [1, "a"]
}
variable "un" {
  default = "2"
}
variable "env" {
  type    = string
  default = "dev"
}
variable "on" {
  type    = bool
  default = "true"
}
'''


def work_out(expression):
    """The value of `expression` in a module with VARIABLES, through a tag."""
    text = VARIABLES + f'''
data "aws_ami" "u" {{
}}
resource "aws_vpc" "v" {{
  cidr_block = "10.0.0.0/16"
}}
resource "aws_subnet" "two" {{
  count      = 2
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.${{count.index}}.0/24"
}}
resource "aws_subnet" "none" {{
  count      = 0
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.9.0/24"
}}
locals {{
  bad    = var.ln[9]
  answer = {expression}
}}
'''
    from tfsandbox.project import read_project
    from tfsandbox.unfold import _Instance
    files = {"main.tf": text}
    return _Instance("", read_project(files), None, None, None, "", {}, files).local("answer")


TERRAFORM = [
    # precedence
    ("1 + 1 == 2 && 3 > 2 || false", True), ("false ? 1 : true ? 2 : 3", 2), ("true || false && false", True),
    ("1 < 2 == true", True), ("!true == false", True), ("-1 < 0", True), ("false == !true", True),
    ("(true ? 1 : 2) + 1", 2), ('"${true ? "a" : "b"}-z"', "a-z"),
    # equality looks at the type too
    ('1 == "1"', False), ('true == "true"', False), ('"2" == 2', False), ("1 == 1.0", True), ("1e3 == 1000", True),
    ('"a" != "b"', True), ("4 / 2 == 2", True), ("1.5 == 2.5", False), ("null == null", True),
    ("var.nul == null", True), ("var.nn != null", False), ("var.ls == null", False), ("var.env != null", True),
    # a variable's type decides
    ("var.ln[0] == 1", True), ("var.ls1[0] == 1", False), ('var.ms["a"] == 1', False), ('var.ms["a"] == "1"', True),
    ('lookup(var.ms, "z", 1) == 1', False), ('lookup(merge(var.ms, { b = 1 }), "z", 1) == 1', True),
    ('lookup(merge(var.ms, var.ms), "z", 1) == 1', False), ("concat(var.ls1, var.ln)", ["1", "1", "2"]),
    ("concat(var.ls1, [2])", ["1", 2]), ("var.obj", {"a": "1", "c": 3, "d": None}), ("length(var.sset)", 2),
    ("var.la", ["1", "a"]), ("var.on == true", True),
    # order
    ('"2" > 1', True), ("var.un >= 2", True), ('"1e3" > 1', True), ("2 <= 1", False),
    # logic
    ('"true" && true', True), ('!"true"', False), ('false && ("a" > 1)', False), ('true || ("a" > 1)', True),
    ('false && aws_subnet.none[0].id == "x"', False), ("var.nul != null && length(var.nul) > 2", False),
    # both branches become one type
    ('true ? 1 : "a"', "1"), ('(true ? 1 : "a") == 1', False), ("true ? 1 : null", 1), ("true ? null : 1", None),
    ('true ? "5" : 5', "5"), ('true ? [1] : ["a"]', ["1"]), ('true ? [1] : ["a", "b"]', ["1"]),
    ("true ? [1] : []", [1]), ('true ? [1, "a"] : []', ["1", "a"]), ('true ? [1, "a"] : [2, "b"]', [1, "a"]),
    ("true ? { a = 1 } : {}", {"a": 1}), ('true ? { a = 1, b = "x" } : {}', {"a": "1", "b": "x"}),
    ('true ? { a = 1 } : { a = "x" }', {"a": "1"}), ("true ? { a = 1 } : { b = 2 }", {"a": 1}),
    ('true ? { a = 1, b = "x" } : { a = 2, b = "y" }', {"a": 1, "b": "x"}),
    ("true ? [{ a = 1 }, { b = 1 }] : []", [{"a": 1}, {"b": 1}]),
    ('true ? [{ a = 1, b = "x" }] : []', [{"a": 1, "b": "x"}]),
    ("true ? var.ls : null", []), ("true ? var.ls1 : [2]", ["1"]), ("true ? 1 : var.nul", "1"),
    ("true ? 1 : var.nn", 1), ("var.num == null ? 80 : var.num", 80), ("var.nul == null ? 80 : var.nul", "80"),
    # a failure in the branch that isn't chosen
    ("true ? 1 : var.ls[0]", 1), ("true ? 1 : var.ln[7]", 1), ('true ? "a" : 1 / 0', "a"),
    ('length(var.ls) > 0 ? var.ls[0] : "none"', "none"), ('true ? "a" : "${var.nul}-x"', "a"),
    ('length(aws_subnet.none) > 0 ? aws_subnet.none[0].id : "none"', "none"),
    # the condition
    ('"true" ? 1 : 2', 1), ('var.env == "prod" ? 3 : 1', 1),
]


@pytest.mark.parametrize("expression, answer", TERRAFORM, ids=[e for e, _ in TERRAFORM])
def test_same_answer_as_terraform(expression, answer):
    got = work_out(expression)
    assert got == answer
    assert repr(got).replace("1.0", "1") == repr(answer)  # True isn't 1, and 1 isn't "1"


REFUSED = [
    # Terraform refuses these too
    ('"" ? 1 : 2', "true or false"), ("1 ? 1 : 2", "true or false"), ("null ? 1 : 2", "true or false"),
    ("var.nn ? 1 : 2", "var.nn"), ('"a" > 1', "number"), ("true > 0", "number"), ("null > 1", "number"),
    ("var.nul > 1", "var.nul"), ('" 2" > 1', "number"), ('"0x10" > 1', "number"),
    ('"yes" && true', "&&"), ("1 && true", "&&"), ("false && 1", "&&"), ("!1", "!"),
    ("true ? 1 : true", "types"), ('true ? "a" : [1]', "types"), ('true ? [1] : { a = 1 }', "types"),
    # wherever they are, Terraform reads these
    ('true ? "a" : var.nope', "var.nope"), ('true ? "a" : local.nope', "local.nope"),
    ('true ? "a" : module.x.y', "module.x"), ('true ? "a" : aws_subnet.nope.id', "aws_subnet.nope"),
    ('true ? "a" : data.aws_ami.nope.id', "data.aws_ami.nope"), ('true ? "a" : count.index', "count.index"),
    ('true ? "a" : aws_subnet.two.id', "aws_subnet.two"), ('true ? "a" : aws_vpc.v[0].id', "aws_vpc.v"),
    ("true ? \"a\" : local.bad", "out of range"), ('false && var.nope == "a"', "var.nope"),
    # it can't be worked out from the text
    ("aws_vpc.v.id != null", "aws_vpc.v"), ('aws_vpc.v.cidr_block == "10.0.0.0/16"', "aws_vpc.v.cidr_block"),
    ("aws_vpc.v.id ? 1 : 2", "aws_vpc.v"), ("data.aws_ami.u.id == null ? 1 : 2", "data.aws_ami.u"),
    ("true ? 1 : data.aws_ami.u.id", "data.aws_ami.u"),
    ("var.ls == []", "=="), ("[1] == [1]", "=="), ("{ a = 1 } != {}", "!="),
    ("0.1 + 0.2 == 0.3", "=="), ("1 / 3 * 3 >= 1", ">="),
    ('true ? 1 : "${var.nul}-x"', "var.nul"),
]


@pytest.mark.parametrize("expression, names", REFUSED, ids=[e for e, _ in REFUSED])
def test_refused_by_name(expression, names):
    with pytest.raises((Unsupported, HclError)) as e:
        work_out(expression)
    assert names in str(e.value)


def test_results_can_be_references():
    assert work_out("true ? aws_subnet.two[1].id : null") == Ref("aws_subnet.two[1]", "")
    assert work_out('true ? aws_vpc.v.cidr_block : "x"') == Ref("aws_vpc.v", "cidr_block")
    assert work_out("false ? [] : aws_subnet.two[*].id") == [Ref("aws_subnet.two[0]", ""), Ref("aws_subnet.two[1]", "")]
    assert work_out('var.env != "" ? var.env : data.aws_ami.u.id') == "dev"


def test_a_chain_as_deep_as_people_write():
    chain = "".join(f'var.env == "{n}" ? {n} : ' for n in range(20)) + "99"
    assert work_out(chain) == 99


# ---- types ----
@pytest.mark.parametrize("type_, default, words", [
    ("number", '"abc"', "number"), ("bool", '"yes"', "true or false"), ("bool", "1", "true or false"),
    ("number", "true", "number"), ("list(number)", '["a"]', "number"), ("list(string)", '"a"', "list"),
    ("map(string)", '["a"]', "map"), ("object({ a = string })", "{}", "a"), ("string", "[]", "text"),
    ("tuple([string])", "[]", "1"),
])
def test_a_value_that_does_not_fit_its_type_is_refused(type_, default, words):
    with pytest.raises(HclError) as e:
        model_from_files({"main.tf": f'''
variable "x" {{
  type    = {type_}
  default = {default}
}}
resource "aws_vpc" "v" {{
  cidr_block = var.x == null ? "10.0.0.0/16" : "10.1.0.0/16"
}}
'''})
    assert "var.x" in e.value.message and words in e.value.message
    assert e.value.address == "aws_vpc.v"


@pytest.mark.parametrize("type_, default, want", [
    ('map(object({ n = number, "s" : string }))', '{ a = { n = "1", s = 2 } }', {"a": {"n": 1, "s": "2"}}),
    ("object({ l = optional(list(string), [\"x\"]) })", "{}", {"l": ["x"]}),
    ("tuple([string, number])", '[1, "2"]', ["1", 2]), ("map(any)", '{ a = 1, b = "c" }', {"a": "1", "b": "c"}),
    ("any", '[1, "a"]', [1, "a"]), ('"string"', "2.0", "2"), ("list", "[1]", [1]),
])
def test_types_are_applied_all_the_way_down(type_, default, want):
    from tfsandbox.project import read_project
    from tfsandbox.unfold import _Instance
    files = {"main.tf": f'variable "x" {{\n  type    = {type_}\n  default = {default}\n}}\n'}
    got = _Instance("", read_project(files), None, None, None, "", {}, files).var("x")
    assert repr(got) == repr(want)


# ---- whole projects ----
NETWORK = '''
variable "create" {
  type    = bool
  default = true
}
variable "public" {
  type    = bool
  default = true
}
resource "aws_vpc" "v" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_internet_gateway" "igw" {
  count  = var.public ? 1 : 0
  vpc_id = aws_vpc.v.id
}
resource "aws_subnet" "s" {
  vpc_id                  = aws_vpc.v.id
  cidr_block              = var.create ? "10.0.1.0/24" : "10.0.2.0/24"
  map_public_ip_on_launch = var.public && var.create
}
resource "aws_route_table" "rt" {
  vpc_id = aws_vpc.v.id
}
resource "aws_route" "out" {
  count                  = var.public ? 1 : 0
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.igw[0].id
}
resource "aws_route_table_association" "a" {
  subnet_id      = aws_subnet.s.id
  route_table_id = aws_route_table.rt.id
}
resource "aws_security_group" "g" {
  vpc_id = aws_vpc.v.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = var.create ? ["0.0.0.0/0"] : []
  }
}
resource "aws_instance" "web" {
  ami                    = "ami-1"
  instance_type          = var.create ? "t3.micro" : "t3.large"
  subnet_id              = aws_subnet.s.id
  vpc_security_group_ids = [aws_security_group.g.id]
}
'''


@pytest.mark.parametrize("tfvars, reaches", [("", True), ("public = false\n", False), ("create = false\n", False)])
def test_a_condition_decides_where_traffic_goes(tfvars, reaches):
    from tfsandbox.reach import to_internet
    model = model_from_files({"main.tf": NETWORK, "terraform.tfvars": tfvars}).model
    assert (model.get("aws_internet_gateway.igw[0]") is not None) == (tfvars != "public = false\n")
    assert to_internet(model, "aws_instance.web").reachable is reaches


def test_the_registry_modules_pattern():
    """`create`, `coalesce`-free defaults and nulls handed down to a module."""
    module = '''
variable "create" {
  type    = bool
  default = true
}
variable "cidr" {
  type    = string
  default = null
}
variable "size" {
  type     = number
  default  = 1
  nullable = false
}
resource "aws_vpc" "this" {
  count      = var.create ? 1 : 0
  cidr_block = var.cidr != null ? var.cidr : "10.${var.size}.0.0/16"
}
output "id" {
  value = var.create ? aws_vpc.this[0].id : null
}
'''
    main = '''
variable "cidr" {
  default = null
}
module "a" {
  source = "./m"
  cidr   = var.cidr
  size   = null
}
module "b" {
  source = "./m"
  create = false
}
resource "aws_subnet" "s" {
  vpc_id     = module.a.id
  cidr_block = "10.1.1.0/24"
}
'''
    model = model_from_files({"main.tf": main, "m/main.tf": module}).model
    assert [r.address for r in model.of_type("aws_vpc")] == ["module.a.aws_vpc.this[0]"]
    assert model.get("module.a.aws_vpc.this[0]").values["cidr_block"] == "10.1.0.0/16"
    assert model.get("aws_subnet.s").refs["vpc_id"] == ["module.a.aws_vpc.this[0]"]


def test_an_unknown_condition_names_the_setting_file_and_line():
    text = '''data "aws_vpc" "d" {
}
resource "aws_vpc" "v" {
  count      = data.aws_vpc.d.id != "" ? 1 : 0
  cidr_block = "10.0.0.0/16"
}
'''
    with pytest.raises(HclError) as e:
        model_from_files({"net.tf": text})
    assert (e.value.file, e.value.line, e.value.address) == ("net.tf", 3, "aws_vpc.v")
    assert "count" in e.value.message and "data.aws_vpc.d" in e.value.message


def test_a_null_variable_is_still_no_value_on_its_own():
    with pytest.raises(HclError) as e:
        model_from_files({"main.tf": 'variable "c" {\n  default = null\n}\nresource "aws_vpc" "v" {\n  cidr_block = var.c\n}\n'})
    assert "`var.c`" in e.value.message
