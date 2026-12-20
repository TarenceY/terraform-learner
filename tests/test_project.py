import pytest

from tfsandbox.hcl import HclError
from tfsandbox.project import read_project, resolve_source


def test_files_grouped_into_module_dirs():
    p = read_project({"main.tf": "", "variables.tf": "", "modules/web/main.tf": "", "README.md": "x"})
    assert set(p.modules) == {"", "modules/web"}


def test_tfvars_order_terraform_then_auto_alphabetically():
    p = read_project({"main.tf": "", "b.auto.tfvars": "", "terraform.tfvars": "", "a.auto.tfvars": ""})
    assert [f for f, _ in p.tfvars] == ["terraform.tfvars", "a.auto.tfvars", "b.auto.tfvars"]


def test_parse_error_names_file_and_line():
    with pytest.raises(HclError) as e:
        read_project({"main.tf": "", "modules/web/main.tf": 'resource "aws_vpc" "v" {\n  x = \n'})
    assert e.value.kind == "parse" and e.value.file == "modules/web/main.tf" and e.value.line


def test_resolve_source():
    assert resolve_source("", "./modules/web") == "modules/web"
    assert resolve_source("modules/app", "../sg") == "modules/sg"
    assert resolve_source("a", "./x/../b") == "a/b"
    with pytest.raises(HclError, match="Terraform Registry"):
        resolve_source("", "terraform-aws-modules/vpc/aws")


def test_registry_source_message_uses_address():
    for src in ("terraform-aws-modules/vpc/aws", "hashicorp/consul/aws", "app.terraform.io/acme/vpc/aws"):
        with pytest.raises(HclError, match=r"`module\.vpc` comes from the Terraform Registry") as e:
            resolve_source("", src, address="module.vpc")
        assert e.value.kind == "unsupported"


def test_other_remote_sources_name_the_source():
    for src in ("git::https://x/y.git", "github.com/a/b", "https://x/y.zip", "s3::https://b/k"):
        with pytest.raises(HclError, match=r"`module\.vpc` comes from .*outside your project") as e:
            resolve_source("", src, address="module.vpc")
        assert src in e.value.message


def test_bare_relative_path_is_explained():
    with pytest.raises(HclError, match="starts with ./ or ../"):
        resolve_source("", "modules/web", address="module.web")


def test_source_above_root_refused():
    for caller, src in (("", "../../x"), ("", ".."), ("a", "../../x")):
        with pytest.raises(HclError, match="outside the project") as e:
            resolve_source(caller, src if src != ".." else "../")
        assert e.value.kind == "unsupported"


def test_spans_are_per_file():
    p = read_project({"modules/web/main.tf": '\n\nresource "aws_vpc" "v" {\n}\n'})
    assert p.spans["modules/web/main.tf"]["aws_vpc.v"] == (3, 4)


def test_terraform_and_git_folders_never_read():
    p = read_project({
        "main.tf": "",
        ".terraform/modules/x/main.tf": "not hcl {{{",
        ".git/hooks/a.tf": "not hcl {{{",
        "modules/.terraform/y.tf": "not hcl {{{",
    })
    assert set(p.modules) == {""}
