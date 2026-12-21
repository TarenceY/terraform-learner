"""The expression evaluator (tfsandbox/expr.py)."""

import pytest

from tfsandbox.expr import MISSING, DataSource, Ref, Unsupported, evaluate


class FakeScope:
    def __init__(self, vars=None, locals_=None, outputs=None, resources=None, counts=None, index=None):
        self.counts = counts or {}
        self.index = index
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

    def count_of(self, type_, name):
        return self.counts.get((type_, name))

    def count_index(self):
        if self.index is None:
            raise Unsupported("count.index outside a resource with count")
        return self.index


S = FakeScope(vars={"vpc_cidr": "10.0.0.0/16", "env": "dev", "port": 80, "tags": {"a": "1"}, "nov": MISSING,
                    "n": 4, "i": 0, "a": 1, "b": True, "cidrs": ["10.0.1.0/24", "10.0.2.0/24"], "m": {"a": 1}},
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
    ("${aws_vpc.main[0].id}", "aws_vpc.main[…], but aws_vpc.main has no count"),
    ("${var.l[*].id}", "a splat expression ([*])"), ("${var.a < 1}", "an operator (<)"),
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


@pytest.mark.parametrize("src, expected", [
    ("${1 + 2 * 3}", 7), ("${(1 + 2) * 3}", 9), ("${10 - 4 - 3}", 3), ("${7 % 3}", 1),
    ("${5 / 2}", 2.5), ("${-2 + 5}", 3), ("${var.n * 2}", 8), ("${-7 % 3}", -1),
])
def test_arithmetic(src, expected):
    got = evaluate(src, S)
    assert got == expected and not isinstance(got, bool)


def test_int_arithmetic_stays_int_in_template():
    assert evaluate('"public-${var.i + 1}"', S) == "public-1"
    assert evaluate('"x-${4 / 2}"', S) == "x-2"


@pytest.mark.parametrize("src, what", [
    ('${"10" + 1}', "an operator (+) on something that isn't a number"),
    ("${true + 1}", "an operator (+) on something that isn't a number"),
    ("${1 / 0}", "division by zero"), ("${5.5 % 0}", "division by zero"),
    ("${var.a == 1}", "an operator (==)"), ("${var.a ? 1 : 2}", "a conditional (? :)"),
    ("${!var.b}", "an operator (!)"),
])
def test_arithmetic_refusals(src, what):
    with pytest.raises(Unsupported) as e:
        evaluate(src, S)
    assert what in e.value.what


@pytest.mark.parametrize("src, expected", [
    ("${var.cidrs[1]}", "10.0.2.0/24"), ('${var.m["a"]}', 1), ("${var.cidrs[2 - 1]}", "10.0.2.0/24"),
    ("${length(var.cidrs)}", 2), ("${length(var.m)}", 1), ('${length("abc")}', 3),
    ("${slice(var.cidrs, 0, 1)}", ["10.0.1.0/24"]), ("${var.cidrs[4 / 2 - 1]}", "10.0.2.0/24"),
])
def test_indexing_length_slice(src, expected):
    assert evaluate(src, S) == expected


@pytest.mark.parametrize("src, what", [
    ("${var.cidrs[2]}", "out of range"), ("${var.cidrs[0.5]}", "isn't a whole number"),
    ('${var.m["z"]}', '"z"'), ("${var.cidrs[*]}", "a splat expression ([*])"),
    ("${slice(var.cidrs, 1, 5)}", "slice()"), ("${length(1)}", "length()"),
])
def test_indexing_refusals(src, what):
    with pytest.raises(Unsupported) as e:
        evaluate(src, S)
    assert what in e.value.what


def test_counted_resource_references():
    sc = FakeScope(resources={("aws_subnet", "pub"): "aws_subnet.pub", ("aws_s3_bucket", "b"): "aws_s3_bucket.b"},
                   counts={("aws_subnet", "pub"): 2}, index=1)
    assert evaluate("${aws_subnet.pub[count.index].id}", sc) == Ref("aws_subnet.pub[1]", "")
    assert evaluate("${aws_subnet.pub[0].cidr_block}", sc) == Ref("aws_subnet.pub[0]", "cidr_block")
    assert evaluate("${aws_subnet.pub[*].id}", sc) == [Ref("aws_subnet.pub[0]", ""), Ref("aws_subnet.pub[1]", "")]
    assert evaluate("${aws_subnet.pub.*.id}", sc) == evaluate("${aws_subnet.pub[*].id}", sc)
    assert evaluate("${length(aws_subnet.pub)}", sc) == 2
    assert evaluate("${aws_s3_bucket.b[3].id}", sc) == Ref("aws_s3_bucket.b[3]", "")
    for src, what in [("${aws_subnet.pub[2].id}", "out of range"), ("${aws_subnet.pub.id}", "has count, so pick a copy"),
                      ("${aws_s3_bucket.b[*].id}", "which CloudVane doesn't draw"),
                      ("${aws_subnet.pub[0].a.b}", "a nested attribute")]:
        with pytest.raises(Unsupported) as e:
            evaluate(src, sc)
        assert what in e.value.what
    with pytest.raises(Unsupported, match="count.index outside"):
        evaluate("${count.index}", S)


def test_mistakes_are_a_subclass_with_whole_clauses():
    from tfsandbox.expr import Mistake
    sc = FakeScope(vars={"l": ["a"], "m": {"k": 1}})
    for src, what in [("${var.l[3]}", "index 3 on var.l, which has 1 items (out of range)"),
                      ('${var.m["z"]}', 'the key "z" on var.m isn\'t there'),
                      ("${1 / 0}", "division by zero"), ("${1 % 0}", "division by zero"),
                      ("${var.l[0.5]}", "the index isn't a whole number (0.5)")]:
        with pytest.raises(Mistake) as e:
            evaluate(src, sc)
        assert what in e.value.what
    with pytest.raises(Mistake, match="count.index outside a resource with count"):
        from tfsandbox.unfold import _EMPTY
        evaluate("${count.index}", _EMPTY)


def test_deep_nesting_is_refused_not_a_crash():
    for text in ("${" + "(" * 250 + "1" + ")" * 250 + "}", "${" + "[" * 250 + "]" * 250 + "}"):
        with pytest.raises(Unsupported, match="an expression nested too deeply"):
            evaluate(text, S)
    assert evaluate("${" + "(" * 30 + "1" + ")" * 30 + "}", S) == 1


def test_percent_follows_terraform_for_fractions():
    assert evaluate("${5.5 % 2}", S) == 1.5
    assert evaluate("${-5.5 % 2}", S) == -1.5
    assert evaluate("${7 % 3}", S) == 1


def test_numeric_strings_index_lists():
    sc = FakeScope(vars={"l": ["a", "b"]})
    assert evaluate('${var.l["1"]}', sc) == "b"
    assert evaluate('${var.l["1.0"]}', sc) == "b"
    from tfsandbox.expr import Mistake
    with pytest.raises(Mistake, match=r"the index isn't a number \(\"x\"\)"):
        evaluate('${var.l["x"]}', sc)
