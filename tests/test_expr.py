"""The expression evaluator (tfsandbox/expr.py)."""

import pytest

from tfsandbox.expr import MISSING, DataSource, Ref, Unsupported, evaluate


class FakeScope:
    def __init__(self, vars=None, locals_=None, outputs=None, resources=None):
        self.vars = vars or {}
        self.locals = locals_ or {}
        self.outputs = outputs or {}
        self.resources = resources or {}

    def var(self, name):
        return self.vars[name]

    def local(self, name):
        return self.locals[name]

    def module_output(self, module, name):
        return self.outputs[(module, name)]

    def resource(self, type_, name):
        return self.resources.get((type_, name))

    def data(self, type_, name):
        raise DataSource(f"data.{type_}.{name}")


S = FakeScope(vars={"vpc_cidr": "10.0.0.0/16", "env": "dev", "port": 80, "tags": {"a": "1"}, "nov": MISSING},
              locals_={"n": "x"}, outputs={("net", "vpc_id"): Ref("module.net.aws_vpc.main", "")},
              resources={("aws_vpc", "main"): "module.net.aws_vpc.main"})


def test_literals_and_templates():
    assert evaluate('"${var.env}-web"', S) == "dev-web"
    assert evaluate(["${var.port}", 443], S) == [80, 443]


def test_plain_values_pass_through():
    assert evaluate('"10.0.0.0/8"', S) == "10.0.0.0/8"
    assert evaluate(True, S) is True
    assert evaluate({"__is_block__": True, "a": '"x"', '"b-c"': 1}, S) == {"a": "x", "b-c": 1}
    assert evaluate('"say \\"hi\\" $${x} %%{y}"', S) == 'say "hi" ${x} %{y}'
    assert evaluate('"${var.port}"', S) == 80
    assert evaluate("${true}", S) is True


def test_locals_and_module_outputs():
    assert evaluate("${local.n}", S) == "x"
    assert evaluate("${module.net.vpc_id}", S) == Ref("module.net.aws_vpc.main", "")
    assert evaluate("${var.tags.a}", S) == "1"


def test_cidrsubnet_matches_terraform():
    assert evaluate("${cidrsubnet(var.vpc_cidr, 8, 1)}", S) == "10.0.1.0/24"
    assert evaluate('${cidrsubnet("10.0.0.0/16", 4, 15)}', S) == "10.0.240.0/20"


def test_concat_lookup_merge_tostring():
    assert evaluate('${concat(["a"], ["b"])}', S) == ["a", "b"]
    assert evaluate('${lookup({x = 1}, "y", 2)}', S) == 2
    assert evaluate("${merge({b = 2}, var.tags)}", S) == {"b": 2, "a": "1"}
    assert evaluate("${tostring(var.port)}", S) == "80"


def test_resource_refs():
    assert evaluate("${aws_vpc.main.id}", S) == Ref("module.net.aws_vpc.main", "")
    assert evaluate("${aws_vpc.main.cidr_block}", S) == Ref("module.net.aws_vpc.main", "cidr_block")


def test_ref_where_a_literal_is_needed_refuses():
    with pytest.raises(Unsupported):
        evaluate("${cidrsubnet(aws_vpc.main.cidr_block, 8, 1)}", S)
    with pytest.raises(Unsupported):
        evaluate('"${aws_vpc.main.id}-x"', S)


@pytest.mark.parametrize("expr,what", [
    ("${var.a ? 1 : 2}", "a conditional (? :)"),
    ('${var.env == "prod" ? 1 : 0}', "a conditional (? :)"),
    ("${(var.a ? 1 : 2)}", "a conditional (? :)"), ("${upper(var.env)}", "the function upper()"),
    ("${[for x in var.l : x]}", "a for expression"), ("${var.nov}", "a variable (nov) with no value"),
    ("${data.aws_ami.x}", "a data source (data.aws_ami.x)"),
    ("${data.aws_ami}", "a data source"),
    ("${data.aws_ami.x.ids[*].id}", "a splat expression ([*])"),
    ("${var.l[0]}", "an index expression ([ ])"),
    ("${var.l[*].id}", "a splat expression ([*])"), ("${var.port + 1}", "an operator (+)"),
    ('"%{ if true }a%{ endif }"', "a template directive (%{ })")])
def test_refusals_name_the_construct(expr, what):
    with pytest.raises(Unsupported) as e:
        evaluate(expr, S)
    assert e.value.what == what


@pytest.mark.parametrize("src", ["${data.aws_ami.x.id}", "${data.aws_availability_zones.az.names[0]}",
                                 '"${data.aws_ami.x.id}-tag"'])
def test_data_reference_raises_data_source(src):
    with pytest.raises(DataSource) as e:
        evaluate(src, S)
    want = "data.aws_availability_zones.az" if "availability" in src else "data.aws_ami.x"
    assert e.value.address == want
    assert e.value.what == f"a data source ({want})"
