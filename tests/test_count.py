"""`count` on resources: one resource per copy, count.index, [n], [*], length."""

import pytest

from tfsandbox.hcl import HclError, model_from_hcl
from tfsandbox.reach import to_internet
from tfsandbox.unfold import model_from_files

NET = '''
resource "aws_vpc" "v" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.v.id
}
resource "aws_route_table" "rt" {
  vpc_id = aws_vpc.v.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
}
resource "aws_security_group" "g" {
  vpc_id = aws_vpc.v.id
  ingress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
'''

SUBNETS = '''
resource "aws_subnet" "pub" {
  count      = 2
  vpc_id     = aws_vpc.v.id
  cidr_block = cidrsubnet("10.0.0.0/16", 8, count.index)
}
'''

ASSOC = '''
resource "aws_route_table_association" "a" {
  count          = 2
  subnet_id      = aws_subnet.pub[count.index].id
  route_table_id = aws_route_table.rt.id
}
'''

SERVERS = '''
resource "aws_instance" "web" {
  count                  = 2
  subnet_id              = aws_subnet.pub[count.index].id
  vpc_security_group_ids = [aws_security_group.g.id]
}
'''


def read(extra, base=NET):
    return model_from_hcl(base + extra)


def refusal(text, files=None):
    with pytest.raises(HclError) as e:
        model_from_files(files) if files else model_from_hcl(text)
    assert e.value.kind == "unsupported"
    return e.value


def test_copies_become_resources():
    m = read(SUBNETS).model
    assert "aws_subnet.pub[0]" in m.resources and "aws_subnet.pub[1]" in m.resources
    assert "aws_subnet.pub" not in m.resources
    assert m.get("aws_subnet.pub[0]").name == "pub[0]"


def test_copies_get_their_own_values():
    m = read(SUBNETS + ASSOC + SERVERS).model
    assert m.get("aws_subnet.pub[0]").values["cidr_block"] == "10.0.0.0/24"
    assert m.get("aws_subnet.pub[1]").values["cidr_block"] == "10.0.1.0/24"
    assert m.get("aws_instance.web[1]").values["subnet_id"] == "aws_subnet.pub[1]"
    v = to_internet(m, "aws_instance.web[1]", 80)
    assert v.reachable
    assert any("aws_subnet.pub[1]" in g.detail for g in v.gates)


def test_counted_association_links_each_copy():
    m = read(SUBNETS + ASSOC + SERVERS).model
    assert to_internet(m, "aws_instance.web[0]", 443).reachable
    assert to_internet(m, "aws_instance.web[1]", 443).reachable


def test_splat_and_length_of_copies():
    extra = SUBNETS + ASSOC + '''
locals {
  subnets = aws_subnet.pub[*].id
}
resource "aws_instance" "web" {
  count                  = length(aws_subnet.pub)
  subnet_id              = local.subnets[1]
  vpc_security_group_ids = [aws_security_group.g.id]
}
'''
    m = read(extra).model
    assert "aws_instance.web[1]" in m.resources and "aws_instance.web[2]" not in m.resources
    assert m.get("aws_instance.web[0]").values["subnet_id"] == "aws_subnet.pub[1]"


def test_old_splat_form():
    extra = '''
resource "aws_subnet" "pub" {
  count      = 2
  vpc_id     = aws_vpc.v.id
  cidr_block = cidrsubnet("10.0.0.0/16", 8, count.index)
}
resource "aws_subnet" "one" {
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.9.0/24"
}
locals {
  old = aws_subnet.pub.*.id
  new = aws_subnet.pub[*].id
  single = aws_subnet.one[*].id
}
resource "aws_instance" "a" {
  subnet_id = local.old[1]
}
resource "aws_instance" "b" {
  subnet_id = local.new[1]
}
resource "aws_instance" "c" {
  subnet_id = local.single[0]
}
'''
    m = read(extra).model
    assert m.get("aws_instance.a").values["subnet_id"] == m.get("aws_instance.b").values["subnet_id"] == "aws_subnet.pub[1]"
    assert m.get("aws_instance.c").values["subnet_id"] == "aws_subnet.one"


def test_counted_aws_route_folds_per_copy():
    text = '''
resource "aws_vpc" "v" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.v.id
}
resource "aws_route_table" "rt" {
  count  = 2
  vpc_id = aws_vpc.v.id
}
resource "aws_route" "r" {
  count                  = 2
  route_table_id         = aws_route_table.rt[count.index].id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.igw.id
}
'''
    m = model_from_hcl(text).model
    for i in (0, 1):
        routes = m.get(f"aws_route_table.rt[{i}]").values["route"]
        assert [r["cidr_block"] for r in routes] == ["0.0.0.0/0"]


def test_count_zero():
    text = NET + '''
resource "aws_subnet" "pub" {
  count      = 0
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.0.0/24"
}
resource "aws_instance" "web" {
  count     = length(aws_subnet.pub)
  subnet_id = "x"
}
locals {
  none = aws_subnet.pub[*].id
}
'''
    m = model_from_hcl(text).model
    assert not [a for a in m.resources if "pub" in a or "web" in a]
    e = refusal(text + 'resource "aws_instance" "z" {\n  subnet_id = aws_subnet.pub[0].id\n}\n')
    assert "out of range" in e.message


def test_count_from_module_argument():
    files = {
        "main.tf": 'module "net" {\n  source = "./net"\n  cidrs  = ["10.0.1.0/24", "10.0.2.0/24", "10.0.3.0/24"]\n}\n',
        "net/main.tf": '''
variable "cidrs" {
  type = list(string)
}
resource "aws_vpc" "v" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_subnet" "pub" {
  count      = length(var.cidrs)
  vpc_id     = aws_vpc.v.id
  cidr_block = var.cidrs[count.index]
}
''',
    }
    m = model_from_files(files).model
    for i, cidr in enumerate(["10.0.1.0/24", "10.0.2.0/24", "10.0.3.0/24"]):
        assert m.get(f"module.net.aws_subnet.pub[{i}]").values["cidr_block"] == cidr
    assert "module.net.aws_subnet.pub[3]" not in m.resources


@pytest.mark.parametrize("count_src, words", [
    ("21", "more than 20 copies"), ("-1", "count"), ("1.5", "isn't a whole number"),
    ("data.aws_availability_zones.az.count", "data source"), ("length(aws_vpc.v.cidr_block)", "length()"),
])
def test_bad_counts_are_refused(count_src, words):
    text = NET + 'data "aws_availability_zones" "az" {}\n' + \
        f'resource "aws_subnet" "pub" {{\n  count = {count_src}\n  vpc_id = aws_vpc.v.id\n  cidr_block = "10.0.0.0/24"\n}}\n'
    e = refusal(text)
    assert words in e.message
    assert e.address == "aws_subnet.pub"


def test_plain_reference_to_counted_is_refused():
    e = refusal(read_text(SUBNETS + 'resource "aws_instance" "i" {\n  subnet_id = aws_subnet.pub.id\n}\n'))
    assert ("aws_subnet.pub has count, so pick a copy: aws_subnet.pub[0], "
            "or all of them with aws_subnet.pub[*]") in e.message
    assert e.message.startswith('"subnet_id" on aws_instance.i uses ')


def read_text(extra):
    return NET + extra


def test_count_index_outside_count_is_refused():
    text = NET + '''
locals {
  x = count.index
}
resource "aws_subnet" "s" {
  vpc_id     = aws_vpc.v.id
  cidr_block = local.x
}
'''
    assert "count.index outside a resource with count" in refusal(text).message


def test_counts_that_depend_on_each_other():
    text = NET + '''
resource "aws_subnet" "a" {
  count      = length(aws_subnet.b)
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.0.0/24"
}
resource "aws_subnet" "b" {
  count      = length(aws_subnet.a)
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.1.0/24"
}
'''
    assert "refers back to itself" in refusal(text).message


def test_refusal_in_a_copy_names_the_copy_and_line():
    files = {
        "main.tf": 'module "web" {\n  source = "./web"\n}\n',
        "web/main.tf": '''variable "x" {
  default = "a"
}
resource "aws_instance" "app" {
  count     = 2
  subnet_id = var.nope_list[count.index]
}
''',
    }
    e = refusal(None, files)
    assert e.address == "module.web.aws_instance.app[0]"
    assert e.file == "web/main.tf"
    assert e.line == 4
    assert e.module == "web"


def test_undrawn_counted_type_is_ignored_once():
    text = NET + 'resource "aws_s3_bucket" "b" {\n  count = data.x.y.z\n}\n'
    r = model_from_hcl(text)
    assert r.ignored == ["aws_s3_bucket.b"]


def test_for_each_and_module_count_stay_refused():
    e = refusal(NET + 'resource "aws_subnet" "s" {\n  for_each = {}\n}\n')
    assert '"for_each"' in e.message
    files = {"main.tf": 'module "m" {\n  source = "./m"\n  count = 2\n}\n',
             "m/main.tf": 'resource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n}\n'}
    assert '"count"' in refusal(None, files).message


def test_spans_cover_every_copy():
    r = read(SUBNETS + ASSOC + SERVERS)
    assert r.spans["aws_instance.web[1]"] == r.spans["aws_instance.web[0]"]
    assert r.spans["aws_instance.web[0]"][1] < r.spans["aws_instance.web[0]"][2]


# --- labels for copies -------------------------------------------------------

def _labels(extra):
    from tfsandbox.scene import build_scene

    return sorted(b["label"] for b in build_scene(read(SUBNETS + extra))["buildings"])


def test_copy_label_without_name_tag():
    assert _labels(SERVERS) == ["web[0]", "web[1]"]


def test_copy_label_from_name_tag():
    srv = SERVERS.replace("vpc_security_group_ids", 'tags = { Name = "public-${count.index + 1}" }\n  vpc_security_group_ids')
    assert _labels(srv) == ["public-1", "public-2"]


def test_clashing_copy_labels_get_index():
    srv = SERVERS.replace("vpc_security_group_ids", 'tags = { Name = "web" }\n  vpc_security_group_ids')
    assert _labels(srv) == ["web[0]", "web[1]"]
