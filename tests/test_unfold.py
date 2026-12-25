import pytest

from _build import NET_AND_WEB, ROOT, TWO_WEBS, example_tf
from tfsandbox.hcl import HclError, model_from_hcl
from tfsandbox.model import load_plan
from tfsandbox.unfold import model_from_files

FIXTURES = ROOT / "tests" / "fixtures"


def _with(**overrides):
    return {**NET_AND_WEB, **overrides}


def test_single_main_tf_unchanged():
    for ex in ("three-tier", "nacl-trap", "broken-net"):
        r = model_from_hcl(example_tf(ex))
        assert set(r.model.resources) == set(load_plan(FIXTURES / f"{ex}.plan.json").resources)
        assert {span[0] for span in r.spans.values()} == {"main.tf"}


def test_module_resources_get_full_names_and_cross_module_refs():
    r = model_from_files(NET_AND_WEB)
    assert "module.web.aws_instance.app" in r.model.resources
    assert "aws_vpc.main" not in r.model.resources
    sg = r.model.get("module.web.aws_security_group.app")
    assert sg.refs["vpc_id"] == ["module.network.aws_vpc.main"]
    assert sg.values["vpc_id"] == "module.network.aws_vpc.main"
    inst = r.model.get("module.web.aws_instance.app")
    assert inst.refs["vpc_security_group_ids"] == ["module.web.aws_security_group.app"]
    assert r.spans["module.web.aws_security_group.app"][0] == "modules/web/main.tf"


def test_values_from_tfvars_then_default_then_module_args():
    files = {
        "main.tf": 'variable "cidr" {\n  default = "10.9.0.0/16"\n}\nvariable "other" {\n  default = "x"\n}\n'
                   'resource "aws_vpc" "v" {\n  cidr_block = var.cidr\n  tags = { Name = var.other }\n}\n'
                   'module "m" {\n  source = "./m"\n  cidr = "10.5.0.0/16"\n}\n',
        "m/main.tf": 'variable "cidr" {\n  default = "10.7.0.0/16"\n}\nvariable "d" {\n  default = "10.8.0.0/16"\n}\n'
                     'resource "aws_vpc" "v" {\n  cidr_block = var.cidr\n}\nresource "aws_vpc" "w" {\n  cidr_block = var.d\n}\n',
        "terraform.tfvars": 'cidr = "10.1.0.0/16"\n',
        "z.auto.tfvars": 'cidr = "10.2.0.0/16"\n',
    }
    m = model_from_files(files).model
    assert m.get("aws_vpc.v").values["cidr_block"] == "10.2.0.0/16"
    assert m.get("module.m.aws_vpc.v").values["cidr_block"] == "10.5.0.0/16"
    assert m.get("module.m.aws_vpc.w").values["cidr_block"] == "10.8.0.0/16"


def test_cidrsubnet_in_a_module_gives_the_subnet_cidr():
    m = model_from_files(NET_AND_WEB).model
    assert m.get("module.network.aws_subnet.public").values["cidr_block"] == "10.0.1.0/24"


def test_same_module_twice_is_two_copies():
    r = model_from_files(TWO_WEBS)
    a = r.model.get("module.web.aws_security_group.app")
    b = r.model.get("module.web_b.aws_security_group.app")
    assert a.values["ingress"][0]["cidr_blocks"] == ["0.0.0.0/0"]
    assert b.values["ingress"][0]["cidr_blocks"] == ["10.0.0.0/8"]
    assert r.model.get("module.web.aws_instance.app").refs["vpc_security_group_ids"] == [
        "module.web.aws_security_group.app"
    ]
    assert r.model.get("module.web_b.aws_instance.app").refs["vpc_security_group_ids"] == [
        "module.web_b.aws_security_group.app"
    ]
    assert r.model.get("module.web_b.aws_instance.app").values["tags"] == {"Name": "prod-app"}
    assert r.model.get("module.web.aws_instance.app").values["tags"] == {"Name": "dev-app"}


def test_labels_clash_for_repeated_labels():
    files = _with(**{"modules/web/main.tf": NET_AND_WEB["modules/web/main.tf"].replace("${var.env}-app\"\n  }", "same\"\n  }")})
    files["main.tf"] += 'module "web_b" {\n  source = "./modules/web"\n  vpc_id = module.network.vpc_id\n  subnet_id = module.network.subnet_id\n}\n'
    r = model_from_files(files)
    assert r.labels_clash == {"module.web.aws_instance.app", "module.web_b.aws_instance.app"}
    assert model_from_files(NET_AND_WEB).labels_clash == set()


def test_cosmetic_var_without_value_is_fine():
    files = {"main.tf": 'variable "env" {}\nresource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n  tags = { Name = "${var.env}-v" }\n}\n'}
    assert model_from_files(files).model.get("aws_vpc.v").values["tags"] is None


def test_traffic_var_without_value_refuses():
    files = _with(**{"modules/web/main.tf": NET_AND_WEB["modules/web/main.tf"].replace('default = "0.0.0.0/0"', "")})
    with pytest.raises(HclError) as e:
        model_from_files(files)
    assert "var.app_cidr" in e.value.message and e.value.file == "modules/web/main.tf"
    assert e.value.module == "modules/web" and isinstance(e.value.line, int)
    assert "set it in the module block in main.tf" in e.value.message


def test_refusals_carry_file_line_module():
    files = _with(**{"modules/web/main.tf": NET_AND_WEB["modules/web/main.tf"] + 'resource "aws_instance" "x" {\n  for_each = {}\n}\n'})
    with pytest.raises(HclError) as e:
        model_from_files(files)
    line = NET_AND_WEB["modules/web/main.tf"].count("\n") + 1
    assert (e.value.file, e.value.line, e.value.module) == ("modules/web/main.tf", line, "modules/web")


MODULE_CASES = {
    "registry_source": ({"main.tf": 'module "vpc" {\n  source = "terraform-aws-modules/vpc/aws"\n}\n'},
                        "Terraform Registry", "main.tf", 1),
    "git_source": ({"main.tf": 'module "vpc" {\n  source = "git::https://x/y.git"\n}\n'},
                   "git::https://x/y.git", "main.tf", 1),
    "missing_folder": ({"main.tf": '\nmodule "a" {\n  source = "./nope"\n}\n'}, "nope", "main.tf", 2),
    "count_on_module": ({"main.tf": 'module "a" {\n  source = "./a"\n  count = 2\n}\n', "a/main.tf": ""},
                        "count", "main.tf", 1),
    "module_loop": ({"main.tf": 'module "a" {\n  source = "./modules/a"\n}\n',
                     "modules/a/main.tf": 'module "b" {\n  source = "../b"\n}\n',
                     "modules/b/main.tf": 'module "a" {\n  source = "../a"\n}\n'},
                    "modules/a calls itself through modules/b", "modules/b/main.tf", 1),
    "local_cycle": ({"main.tf": 'locals {\n  a = local.b\n  b = local.a\n}\nresource "aws_vpc" "v" {\n  cidr_block = local.a\n}\n'},
                    "refers back to itself", "main.tf", 2),
    "conditional": ({"main.tf": 'variable "x" {\n  default = "maybe"\n}\nresource "aws_vpc" "v" {\n  cidr_block = var.x ? "10.0.0.0/16" : "10.1.0.0/16"\n}\n'},
                    "condition", "main.tf", 4),
    "data_in_module": ({"main.tf": 'module "a" {\n  source = "./a"\n}\n',
                        "a/main.tf": 'data "aws_vpc" "x" {\n}\nresource "aws_subnet" "s" {\n  vpc_id = data.aws_vpc.x.id\n}\n'},
                       "data.aws_vpc.x", "a/main.tf", 3),
}


@pytest.mark.parametrize("case", sorted(MODULE_CASES))
def test_module_refusals(case):
    files, word, file, line = MODULE_CASES[case]
    with pytest.raises(HclError) as e:
        model_from_files(files)
    assert e.value.kind == "unsupported" and word in e.value.message
    assert (e.value.file, e.value.line) == (file, line)
    assert e.value.module is not None


def test_nested_modules_and_output_refs():
    files = {
        "main.tf": 'module "app" {\n  source = "./app"\n}\n',
        "app/main.tf": 'module "sg" {\n  source = "../sg"\n  vpc_id = aws_vpc.v.id\n}\nresource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n}\n'
                       'resource "aws_instance" "i" {\n  vpc_security_group_ids = [module.sg.id]\n}\n',
        "sg/main.tf": 'variable "vpc_id" {}\nresource "aws_security_group" "x" {\n  vpc_id = var.vpc_id\n}\noutput "id" {\n  value = aws_security_group.x.id\n}\n',
    }
    m = model_from_files(files).model
    assert "module.app.module.sg.aws_security_group.x" in m.resources
    assert m.get("module.app.aws_instance.i").refs["vpc_security_group_ids"] == ["module.app.module.sg.aws_security_group.x"]
    assert m.get("module.app.module.sg.aws_security_group.x").refs["vpc_id"] == ["module.app.aws_vpc.v"]


def test_uncalled_folder_read_for_parse_errors_only():
    files = {"main.tf": "", "extra/main.tf": 'data "aws_ami" "x" {\n}\nresource "aws_instance" "i" {\n  count = 2\n}\n'}
    assert model_from_files(files).model.resources == {}
    with pytest.raises(HclError) as e:
        model_from_files({"main.tf": "", "extra/main.tf": "resource {{{"})
    assert e.value.kind == "parse" and e.value.file == "extra/main.tf"


def test_cycle_refusal_points_at_the_declaration_not_the_user():
    files = {
        "main.tf": 'module "m" {\n  source = "./m"\n}\n\nresource "aws_vpc" "v" {\n  cidr_block = module.m.o\n}\n',
        "m/main.tf": 'locals {\n  a = local.b\n  b = local.a\n}\noutput "o" {\n  value = local.a\n}\n',
    }
    with pytest.raises(HclError) as e:
        model_from_files(files)
    assert "refers back to itself" in e.value.message
    assert (e.value.file, e.value.module) == ("m/main.tf", "m")
    assert e.value.line in (2, 3)


def _dup(files):
    with pytest.raises(HclError) as e:
        model_from_files(files)
    return e.value


def test_duplicate_module_blocks_across_files_refuse():
    err = _dup({
        "main.tf": 'module "m" {\n  source = "./m"\n}\n', "b.tf": '\nmodule "m" {\n  source = "./m"\n}\n',
        "m/main.tf": "",
    })
    assert err.message == "`module.m` is declared twice (b.tf line 2, main.tf line 1)."
    assert (err.file, err.line, err.module) == ("main.tf", 1, "")


def test_duplicate_variable_local_output_and_resource_refuse():
    cases = {
        "var.x": ('variable "x" {}\n', '\nvariable "x" {}\n'),
        "local.x": ('locals {\n  x = 1\n}\n', 'locals {\n  x = 2\n}\n'),
        'output "x"': ('output "x" {\n  value = 1\n}\n', 'output "x" {\n  value = 2\n}\n'),
        "aws_vpc.v": ('resource "aws_vpc" "v" {\n}\n', 'resource "aws_vpc" "v" {\n}\n'),
    }
    for what, (a, b) in cases.items():
        err = _dup({"a.tf": a, "b.tf": b})
        assert f"`{what}` is declared twice" in err.message, what
        assert err.file == "b.tf" and err.line and err.module == ""
        assert "a.tf line" in err.message and f"b.tf line {err.line}" in err.message


def test_tfvars_refusal_has_file_and_line():
    err = _dup({"main.tf": 'variable "a" {}\n', "terraform.tfvars": 'x = 1\na = var.zzz\n'})
    assert (err.file, err.line) == ("terraform.tfvars", 2)


def test_same_file_duplicate_resource_names_both_lines():
    err = _dup({"main.tf": 'resource "aws_vpc" "v" {\n}\n\nresource "aws_vpc" "v" {\n}\n'})
    assert err.message == "`aws_vpc.v` is declared twice (main.tf line 1, main.tf line 4)."
    assert (err.file, err.line) == ("main.tf", 4)


def test_local_lines_ignore_same_named_nested_attributes():
    files = {"main.tf": 'resource "aws_vpc" "v" {\n  cidr_block = local.name\n  tags = { name = "x" }\n}\n\n\n\nlocals {\n  name = local.name\n}\n'}
    err = _dup(files)
    assert "refers back to itself" in err.message and err.line == 9


def test_duplicate_locals_report_their_own_lines():
    files = {"main.tf": 'resource "aws_vpc" "v" {\n  tags = { x = "y" }\n}\n\n\n\nlocals {\n  x = 1\n}\n\nlocals {\n  x = 2\n}\n'}
    err = _dup(files)
    assert err.message == "`local.x` is declared twice (main.tf line 8, main.tf line 12)."
    assert err.line == 12


def test_scanner_skips_strings_comments_and_heredocs():
    from tfsandbox.hcl import scan_declarations
    text = 'locals {\n  a = "{"\n  # b = 1\n  c = <<EOT\n  d = 1\nEOT\n  e = 2\n}\n'
    assert [d for d in scan_declarations(text) if d[0] == "local"] == [
        ("local", ("a",), 2), ("local", ("c",), 4), ("local", ("e",), 7)]


def test_unknown_module_argument_refuses():
    files = {
        "main.tf": 'module "m" {\n  source = "./modules/m"\n  cidrr = "10.9.0.0/16"\n}\n',
        "modules/m/main.tf": 'variable "cidr" {\n  default = "10.0.0.0/16"\n}\n'
                             'resource "aws_vpc" "v" {\n  cidr_block = var.cidr\n}\n',
    }
    with pytest.raises(HclError) as e:
        model_from_files(files)
    err = e.value
    assert "`module.m` sets `cidrr`, but modules/m has no variable called `cidrr`." in str(err)
    assert (err.file, err.line, err.module) == ("main.tf", 1, "")


_NULL_SG = (
    'variable "p" {\n  default = null\n}\n'
    'resource "aws_security_group" "s" {\n  name = "s"\n'
    '  ingress {\n    from_port = var.p\n    to_port = var.p\n    protocol = "tcp"\n'
    '    cidr_blocks = ["0.0.0.0/0"]\n  }\n}\n'
)


def test_null_default_in_a_port_refuses_like_no_value():
    with pytest.raises(HclError) as e:
        model_from_files({"main.tf": _NULL_SG})
    assert "`var.p` in the root module has no value. Give it a default, or set it in terraform.tfvars." in str(e.value)
    with pytest.raises(HclError) as e2:
        model_from_files({"main.tf": _NULL_SG.replace("default = null", "")})
    assert str(e.value) == str(e2.value)


def test_null_default_in_a_name_tag_is_dropped():
    files = {
        "main.tf": 'variable "n" {\n  default = null\n}\n'
                   'resource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n  tags = { Name = var.n }\n}\n'
    }
    v = model_from_files(files).model.get("aws_vpc.v")
    assert v.values.get("tags") is None


# ---- data blocks ----
_DATA = ('data "aws_ami" "u" {\n  most_recent = true\n}\n'
         'data "aws_vpc" "default" {\n  default = true\n}\n'
         'data "aws_subnets" "x" {\n}\n'
         'data "aws_availability_zones" "az" {\n}\n'
         'data "aws_subnet" "s" {\n}\n')


def _refusal(files):
    with pytest.raises(HclError) as e:
        model_from_files(files)
    assert e.value.kind == "unsupported"
    return e.value


def test_data_in_cosmetic_attr_is_dropped():
    tf = _DATA + ('resource "aws_instance" "w" {\n  ami = data.aws_ami.u.id\n  instance_type = "t3.micro"\n'
                  '  availability_zone = data.aws_availability_zones.az.names[0]\n}\n')
    v = model_from_files({"main.tf": tf}).model.get("aws_instance.w").values
    assert v["ami"] is None and v["availability_zone"] is None


def test_data_in_traffic_attr_is_refused_by_name():
    tf = _DATA + ('resource "aws_subnet" "a" {\n  vpc_id = data.aws_vpc.default.id\n'
                  '  cidr_block = "10.0.1.0/24"\n}\n')
    e = _refusal({"main.tf": tf})
    assert e.message == ('"vpc_id" on aws_subnet.a uses a data source (data.aws_vpc.default), '
                         "which CloudVane can't look up. Write the value out, or create the resource yourself.")
    assert e.file == "main.tf" and e.line == tf.splitlines().index('resource "aws_subnet" "a" {') + 1


def test_data_index_in_traffic_attr_names_data_source():
    tf = _DATA + ('resource "aws_instance" "w" {\n  subnet_id = data.aws_subnets.x.ids[0]\n'
                  '  instance_type = "t3.micro"\n}\n')
    assert "data source (data.aws_subnets.x)" in _refusal({"main.tf": tf}).message


def test_undeclared_data_is_refused_even_in_cosmetic():
    tf = 'resource "aws_instance" "w" {\n  ami = data.aws_ami.nope.id\n  instance_type = "t3.micro"\n}\n'
    m = _refusal({"main.tf": tf}).message
    assert "data.aws_ami.nope" in m and "isn't declared" in m and "the root module" in m


def test_data_through_module_arg():
    root = _DATA + ('module "web" {\n  source = "./web"\n  ami = data.aws_ami.u.id\n'
                    '  subnet_id = data.aws_subnet.s.id\n}\n')
    child_ok = ('variable "ami" {}\nvariable "subnet_id" {}\n'
                'resource "aws_instance" "w" {\n  ami = var.ami\n  instance_type = "t3.micro"\n}\n')
    assert model_from_files({"main.tf": root, "web/main.tf": child_ok}).model.get(
        "module.web.aws_instance.w").values["ami"] is None
    child_bad = child_ok.replace("  instance_type", "  subnet_id = var.subnet_id\n  instance_type")
    e = _refusal({"main.tf": root, "web/main.tf": child_bad})
    assert e.file == "web/main.tf" and e.line == child_bad.splitlines().index('resource "aws_instance" "w" {') + 1
    assert "data.aws_subnet.s" in e.message


def test_data_through_local():
    tf = _DATA + ('locals {\n  ami = data.aws_ami.u.id\n}\n'
                  'resource "aws_instance" "w" {\n  ami = local.ami\n  instance_type = "t3.micro"\n}\n')
    assert model_from_files({"main.tf": tf}).model.get("aws_instance.w").values["ami"] is None


def test_duplicate_data_block_is_refused():
    tf = 'data "aws_ami" "u" {\n}\ndata "aws_ami" "u" {\n}\n'
    e = _refusal({"main.tf": tf})
    assert "declared twice" in e.message and e.line == 3
