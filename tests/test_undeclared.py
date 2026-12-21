"""A plain reference to a resource that isn't declared is refused, by name,
with file and line, instead of being drawn."""

import json

import pytest

from tfsandbox import web
from tfsandbox.hcl import HclError
from tfsandbox.unfold import model_from_files

BASE = ('resource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n}\n'
        'resource "aws_subnet" "a" {\n  vpc_id     = aws_vpc.v.id\n  cidr_block = "10.0.1.0/24"\n}\n'
        'resource "aws_s3_bucket" "logs" {\n  bucket = "logs"\n}\n')


def server(lines):
    return BASE + ('resource "aws_instance" "app" {\n  ami           = "ami-1"\n'
                   '  instance_type = "t3.micro"\n' + lines + '}\n')


ROOT_MSG = '"{attr}" on aws_instance.app uses {ref}, which isn\'t declared in the root module.'
OK_SUBNET = '  subnet_id = aws_subnet.a.id\n'


def _refusal(files):
    with pytest.raises(HclError) as e:
        model_from_files(files)
    assert e.value.kind == "unsupported"
    return e.value


def test_plain_typo_is_refused_with_its_line():
    e = _refusal({"main.tf": server('  subnet_id = aws_subnet.nope.id\n')})
    assert e.message == ROOT_MSG.format(attr="subnet_id", ref="aws_subnet.nope")
    assert e.file == "main.tf"
    assert e.line == 11
    assert e.address == "aws_instance.app"


def test_typo_in_a_list_is_refused():
    e = _refusal({"main.tf": server(OK_SUBNET + '  vpc_security_group_ids = [aws_security_group.nope.id]\n')})
    assert e.message == ROOT_MSG.format(attr="vpc_security_group_ids", ref="aws_security_group.nope")


def test_typo_in_literal_attribute_is_refused():
    e = _refusal({"main.tf": server(OK_SUBNET + '  availability_zone = aws_subnet.nope.availability_zone\n')})
    assert e.message == ROOT_MSG.format(attr="availability_zone", ref="aws_subnet.nope")


def test_typo_in_tags_is_refused():
    e = _refusal({"main.tf": server(OK_SUBNET + '  tags = { B = aws_s3_bucket.nope.id }\n')})
    assert e.message == ROOT_MSG.format(attr="tags", ref="aws_s3_bucket.nope")


def test_typo_through_a_local_is_refused():
    e = _refusal({"main.tf": server('  subnet_id = local.s\n') + 'locals {\n  s = aws_subnet.nope.id\n}\n'})
    assert e.message == ROOT_MSG.format(attr="subnet_id", ref="aws_subnet.nope")


def test_typo_in_count_is_refused():
    e = _refusal({"main.tf": server(OK_SUBNET + '  count = length([aws_subnet.nope.id])\n')})
    assert "aws_subnet.nope, which isn't declared in the root module" in e.message
    assert '"count" on aws_instance.app' in e.message


def test_typo_in_module_output_names_that_module():
    e = _refusal({"main.tf": 'module "net" {\n  source = "./net"\n}\n' + server('  subnet_id = module.net.sid\n'),
                  "net/main.tf": 'output "sid" {\n  value = aws_subnet.nope.id\n}\n'})
    assert e.message.endswith("uses aws_subnet.nope, which isn't declared in net.")


def test_root_resource_used_in_child_module_is_refused():
    e = _refusal({"main.tf": BASE + 'module "web" {\n  source = "./web"\n}\n',
                  "web/main.tf": 'resource "aws_instance" "app" {\n  ami = "a"\n  instance_type = "t3.micro"\n'
                                 '  subnet_id = aws_subnet.a.id\n}\n'})
    assert e.message == ('"subnet_id" on module.web.aws_instance.app uses aws_subnet.a, '
                         "which isn't declared in web.")
    assert e.file == "web/main.tf"


def test_declared_but_undrawn_resource_goes_through():
    result = model_from_files({"main.tf": server(OK_SUBNET + '  tags = { B = aws_s3_bucket.logs.id }\n')})
    assert result.model.get("aws_instance.app") is not None


def test_web_run_reports_kind_file_and_line():
    out = json.loads(web.run(json.dumps({"main.tf": server('  subnet_id = aws_subnet.nope.id\n')})))
    assert out["ok"] is False
    assert out["error"]["kind"] == "unsupported"
    assert out["error"]["file"] == "main.tf"
    assert out["error"]["line"] == 11
    assert "aws_subnet.nope" in out["error"]["message"]


def test_typo_in_module_input_is_refused():
    e = _refusal({"main.tf": BASE + 'module "w" {\n  source = "./w"\n  sid    = aws_subnet.nope.id\n}\n',
                  "w/main.tf": 'variable "sid" {}\nresource "aws_instance" "app" {\n  ami           = "ami-1"\n'
                               '  instance_type = "t3.micro"\n  subnet_id     = var.sid\n}\n'})
    assert "aws_subnet.nope, which isn't declared in the root module" in e.message
    # The location points at the child's resource, as the other refusals in this file do.
    assert e.file == "w/main.tf"
