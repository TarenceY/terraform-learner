"""aws_route folds into its route table, on both the HCL path and the plan path."""

import pytest

from tfsandbox import gates
from tfsandbox.hcl import HclError, model_from_files, model_from_hcl
from tfsandbox.model import from_plan_dict
from tfsandbox.reach import to_internet

BASE = '''
resource "aws_vpc" "main" { cidr_block = "10.0.0.0/16" }
resource "aws_subnet" "pub" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.1.0/24"
  map_public_ip_on_launch = true
}
resource "aws_internet_gateway" "igw" { vpc_id = aws_vpc.main.id }
resource "aws_route_table_association" "a" {
  subnet_id      = aws_subnet.pub.id
  route_table_id = aws_route_table.rt.id
}
resource "aws_security_group" "sg" {
  vpc_id = aws_vpc.main.id
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_instance" "web" {
  ami                    = "ami-1"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.pub.id
  vpc_security_group_ids = [aws_security_group.sg.id]
}
'''

INLINE = BASE + '''
resource "aws_route_table" "rt" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
}
'''

SEPARATE = BASE + '''
resource "aws_route_table" "rt" { vpc_id = aws_vpc.main.id }
resource "aws_route" "r" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.igw.id
}
'''


def _verdicts(model):
    out = []
    for inst in sorted(model.of_type("aws_instance"), key=lambda r: r.address):
        for port in (443, 80, 22):
            v = to_internet(model, inst, port)
            out.append((inst.address, port, v.reachable, v.blocked_at if hasattr(v, "blocked_at") else None))
    return out


def test_aws_route_and_inline_route_give_same_verdict():
    a = model_from_hcl(INLINE).model
    b = model_from_hcl(SEPARATE).model
    assert _verdicts(a) == _verdicts(b)
    assert any(v[2] for v in _verdicts(b))


def test_folded_route_shape():
    model = model_from_hcl(SEPARATE).model
    rt = model.get("aws_route_table.rt")
    assert rt.values["route"] == [{"cidr_block": "0.0.0.0/0", "gateway_id": "aws_internet_gateway.igw"}]
    assert "aws_internet_gateway.igw" in rt.refs["route"]
    assert model.get("aws_route.r") is None


def test_two_aws_routes_one_table():
    text = BASE + '''
resource "aws_eip" "e" {}
resource "aws_subnet" "other" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.2.0/24"
}
resource "aws_nat_gateway" "nat" {
  allocation_id = aws_eip.e.id
  subnet_id     = aws_subnet.other.id
}
resource "aws_route_table" "rt" { vpc_id = aws_vpc.main.id }
resource "aws_route" "a" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "10.1.0.0/16"
  nat_gateway_id         = aws_nat_gateway.nat.id
}
resource "aws_route" "b" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.igw.id
}
'''
    model = model_from_hcl(text).model
    gate, kind = gates.gate_gateway(model, model.get("aws_route_table.rt"))
    assert gate.passed and kind == "two-way"


def test_mixing_styles_is_refused():
    text = INLINE + '''
resource "aws_route" "r" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "10.1.0.0/16"
  gateway_id             = aws_internet_gateway.igw.id
}
'''
    with pytest.raises(HclError) as e:
        model_from_hcl(text)
    assert e.value.kind == "unsupported"
    assert e.value.message == (
        "aws_route_table.rt has route blocks inside it, and aws_route.r adds a route to it too. "
        "Terraform says not to mix the two styles: use one or the other."
    )
    assert e.value.address == "aws_route.r"
    assert e.value.file == "main.tf"
    assert e.value.line == text.splitlines().index('resource "aws_route" "r" {') + 1


def test_route_to_missing_table_is_refused():
    text = '''
resource "aws_route" "r" {
  route_table_id         = "rtb-123"
  destination_cidr_block = "0.0.0.0/0"
}
'''
    with pytest.raises(HclError) as e:
        model_from_hcl(text)
    assert e.value.message == (
        "aws_route.r doesn't point at a route table in your project. "
        "Set route_table_id to an aws_route_table, like aws_route_table.public.id."
    )
    assert e.value.address == "aws_route.r"


NET = '''
variable "vpc_id" {}
variable "igw" {}
resource "aws_route_table" "rt" { vpc_id = var.vpc_id }
output "rt_id" { value = aws_route_table.rt.id }
'''


def test_aws_route_in_module():
    files = {
        "main.tf": 'module "net" {\n  source = "./net"\n  vpc_id = "v"\n  igw = "i"\n}\n',
        "net/main.tf": NET + '''
resource "aws_internet_gateway" "igw" { vpc_id = var.vpc_id }
resource "aws_route" "r" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.igw.id
}
''',
    }
    model = model_from_files(files).model
    rt = model.get("module.net.aws_route_table.rt")
    assert rt.values["route"] == [
        {"cidr_block": "0.0.0.0/0", "gateway_id": "module.net.aws_internet_gateway.igw"}
    ]
    assert model.get("module.net.aws_route.r") is None


def test_aws_route_table_from_module_output():
    files = {
        "main.tf": '''
module "net" {
  source = "./net"
  vpc_id = "v"
  igw    = "i"
}
resource "aws_internet_gateway" "igw" {}
resource "aws_route" "r" {
  route_table_id         = module.net.rt_id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.igw.id
}
''',
        "net/main.tf": NET,
    }
    model = model_from_files(files).model
    rt = model.get("module.net.aws_route_table.rt")
    assert rt.values["route"] == [{"cidr_block": "0.0.0.0/0", "gateway_id": "aws_internet_gateway.igw"}]
    assert model.get("aws_route.r") is None


def test_fold_on_plan_path():
    plan = {
        "planned_values": {"root_module": {"resources": [
            {"address": "aws_route_table.rt", "type": "aws_route_table", "name": "rt", "values": {"route": []}},
            {"address": "aws_internet_gateway.igw", "type": "aws_internet_gateway", "name": "igw", "values": {}},
            {"address": "aws_route.r", "type": "aws_route", "name": "r",
             "values": {"destination_cidr_block": "0.0.0.0/0", "gateway_id": None}},
        ]}},
        "configuration": {"root_module": {"resources": [
            {"address": "aws_route_table.rt", "type": "aws_route_table", "name": "rt", "expressions": {}},
            {"address": "aws_internet_gateway.igw", "type": "aws_internet_gateway", "name": "igw",
             "expressions": {}},
            {"address": "aws_route.r", "type": "aws_route", "name": "r", "expressions": {
                "route_table_id": {"references": ["aws_route_table.rt.id", "aws_route_table.rt"]},
                "gateway_id": {"references": ["aws_internet_gateway.igw.id", "aws_internet_gateway.igw"]},
            }},
        ]}},
    }
    model = from_plan_dict(plan)
    assert model.get("aws_route.r") is None
    rt = model.get("aws_route_table.rt")
    assert rt.values["route"] == [{"cidr_block": "0.0.0.0/0", "gateway_id": "aws_internet_gateway.igw"}]
    assert rt.refs["route"] == ["aws_internet_gateway.igw"]


def _plan(route_values, route_exprs, table_values=None, table_exprs=None):
    def res(addr, type_, values, exprs):
        return ({"address": addr, "type": type_, "name": addr.split(".")[1], "values": values},
                {"address": addr, "type": type_, "name": addr.split(".")[1], "expressions": exprs})

    vpc = {"vpc_id": {"references": ["aws_vpc.main.id", "aws_vpc.main"]}}
    rows = [
        res("aws_route_table.rt", "aws_route_table", table_values or {}, {**vpc, **(table_exprs or {})}),
        res("aws_internet_gateway.igw", "aws_internet_gateway", {}, vpc),
        res("aws_nat_gateway.nat", "aws_nat_gateway", {}, {}),
    ]
    for name, (cidr, ref_attr, target) in route_exprs.items():
        rows.append(res(f"aws_route.{name}", "aws_route", {"destination_cidr_block": cidr}, {
            "route_table_id": {"references": ["aws_route_table.rt.id", "aws_route_table.rt"]},
            ref_attr: {"references": [f"{target}.id", target]},
        }))
    return {
        "planned_values": {"root_module": {"resources": [p for p, _ in rows]}},
        "configuration": {"root_module": {"resources": [c for _, c in rows]}},
    }


def test_plan_path_unknown_targets_keep_each_routes_own_gateway():
    plan = _plan(None, {
        "a": ("10.1.0.0/16", "nat_gateway_id", "aws_nat_gateway.nat"),
        "b": ("0.0.0.0/0", "gateway_id", "aws_internet_gateway.igw"),
    })
    model = from_plan_dict(plan)
    rt = model.get("aws_route_table.rt")
    assert rt.values["route"] == [
        {"cidr_block": "10.1.0.0/16", "nat_gateway_id": "aws_nat_gateway.nat"},
        {"cidr_block": "0.0.0.0/0", "gateway_id": "aws_internet_gateway.igw"},
    ]
    gate, kind = gates.gate_gateway(model, rt)
    assert gate.passed and kind == "two-way"


def test_plan_path_replan_with_state_routes_is_not_mixing():
    state_route = {"cidr_block": "0.0.0.0/0", "gateway_id": "igw-0abc"}
    plan = _plan(None, {"b": ("0.0.0.0/0", "gateway_id", "aws_internet_gateway.igw")},
                 table_values={"route": [state_route]})
    model = from_plan_dict(plan)
    rt = model.get("aws_route_table.rt")
    assert rt.values["route"] == [{"cidr_block": "0.0.0.0/0", "gateway_id": "aws_internet_gateway.igw"}]


def test_plan_path_inline_route_expression_plus_aws_route_is_mixing():
    from tfsandbox.routes import RouteError

    plan = _plan(None, {"b": ("0.0.0.0/0", "gateway_id", "aws_internet_gateway.igw")},
                 table_exprs={"route": [{"cidr_block": {"constant_value": "10.1.0.0/16"}}]})
    with pytest.raises(RouteError):
        from_plan_dict(plan)


# --- final review fixes -----------------------------------------------------

NAT_BASE = BASE + '''
resource "aws_eip" "e" {}
resource "aws_internet_gateway" "igw2" { vpc_id = aws_vpc.main.id }
resource "aws_subnet" "good_sn" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.2.0/24"
}
resource "aws_subnet" "bad_sn" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.3.0/24"
}
resource "aws_route_table" "pubrt" { vpc_id = aws_vpc.main.id }
resource "aws_route" "pub" {
  route_table_id         = aws_route_table.pubrt.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.igw.id
}
resource "aws_route_table_association" "good" {
  subnet_id      = aws_subnet.good_sn.id
  route_table_id = aws_route_table.pubrt.id
}
resource "aws_nat_gateway" "good" {
  allocation_id = aws_eip.e.id
  subnet_id     = aws_subnet.good_sn.id
}
resource "aws_nat_gateway" "bad" {
  allocation_id = aws_eip.e.id
  subnet_id     = aws_subnet.bad_sn.id
}
'''

NAT_INLINE = NAT_BASE + '''
resource "aws_route_table" "rt" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "10.9.0.0/16"
    nat_gateway_id = aws_nat_gateway.good.id
  }
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.bad.id
  }
}
'''

NAT_SEPARATE = NAT_BASE + '''
resource "aws_route_table" "rt" { vpc_id = aws_vpc.main.id }
resource "aws_route" "a_side" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "10.9.0.0/16"
  nat_gateway_id         = aws_nat_gateway.good.id
}
resource "aws_route" "b_default" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = aws_nat_gateway.bad.id
}
'''


@pytest.mark.parametrize("text", [NAT_INLINE, NAT_SEPARATE], ids=["inline", "aws_route"])
def test_nat_checks_use_the_default_routes_own_nat(text):
    model = model_from_hcl(text).model
    v = to_internet(model, model.get("aws_instance.web"), 443)
    assert not v.reachable
    assert v.blocked_at.name == "NAT subnet route"
    assert "aws_nat_gateway.bad" in v.blocked_at.detail + (v.blocked_at.fix or "") + (v.blocked_at.subject or "")


LITERAL_AWS_ROUTE = BASE + '''
resource "aws_route_table" "rt" { vpc_id = aws_vpc.main.id }
resource "aws_route" "r1" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = "igw-123"
}
resource "aws_route" "r2" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "10.1.0.0/16"
  gateway_id             = aws_internet_gateway.igw.id
}
'''

LITERAL_INLINE = BASE + '''
resource "aws_route_table" "rt" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = "igw-123"
  }
  route {
    cidr_block = "10.1.0.0/16"
    gateway_id = aws_internet_gateway.igw.id
  }
}
'''


@pytest.mark.parametrize("text", [LITERAL_AWS_ROUTE, LITERAL_INLINE], ids=["aws_route", "inline"])
def test_literal_default_target_does_not_borrow_another_routes_gateway(text):
    model = model_from_hcl(text).model
    gate, kind = gates.gate_gateway(model, model.get("aws_route_table.rt"))
    assert not gate.passed and kind is None
    assert "doesn't point at a usable gateway" in gate.detail


def test_plan_path_literal_aws_route_target_fails_gateway_gate():
    plan = _plan(None, {"b": ("10.1.0.0/16", "gateway_id", "aws_internet_gateway.igw")})
    plan["planned_values"]["root_module"]["resources"].append(
        {"address": "aws_route.lit", "type": "aws_route", "name": "lit",
         "values": {"destination_cidr_block": "0.0.0.0/0", "gateway_id": "igw-123"}})
    plan["configuration"]["root_module"]["resources"].append(
        {"address": "aws_route.lit", "type": "aws_route", "name": "lit", "expressions": {
            "route_table_id": {"references": ["aws_route_table.rt.id", "aws_route_table.rt"]},
            "gateway_id": {"constant_value": "igw-123"}}})
    model = from_plan_dict(plan)
    gate, kind = gates.gate_gateway(model, model.get("aws_route_table.rt"))
    assert not gate.passed and kind is None


def test_plan_path_inline_replan_with_state_ids_still_passes():
    plan = _plan(None, {}, table_values={"route": [{"cidr_block": "0.0.0.0/0", "gateway_id": "igw-0abc"}]},
                 table_exprs={"route": [{"cidr_block": {"constant_value": "0.0.0.0/0"},
                                          "gateway_id": {"references": ["aws_internet_gateway.igw.id",
                                                                        "aws_internet_gateway.igw"]}}]})
    igw = next(r for r in plan["planned_values"]["root_module"]["resources"] if r["type"] == "aws_internet_gateway")
    igw["values"]["id"] = "igw-0abc"  # already created, so state knows its id
    model = from_plan_dict(plan)
    gate, kind = gates.gate_gateway(model, model.get("aws_route_table.rt"))
    assert gate.passed and kind == "two-way"


NAT_IN_GATEWAY_ID_INLINE = BASE + '''
resource "aws_eip" "e" {}
resource "aws_nat_gateway" "n" {
  allocation_id = aws_eip.e.id
  subnet_id     = aws_subnet.pub.id
}
resource "aws_route_table" "rt" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_nat_gateway.n.id
  }
}
'''

NAT_IN_GATEWAY_ID_SEPARATE = BASE + '''
resource "aws_eip" "e" {}
resource "aws_nat_gateway" "n" {
  allocation_id = aws_eip.e.id
  subnet_id     = aws_subnet.pub.id
}
resource "aws_route_table" "rt" { vpc_id = aws_vpc.main.id }
resource "aws_route" "r" {
  route_table_id         = aws_route_table.rt.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_nat_gateway.n.id
}
'''


@pytest.mark.parametrize("text", [NAT_IN_GATEWAY_ID_INLINE, NAT_IN_GATEWAY_ID_SEPARATE], ids=["inline", "aws_route"])
def test_nat_gateway_written_in_gateway_id_is_outbound_only(text):
    model = model_from_hcl(text).model
    gate, kind = gates.gate_gateway(model, model.get("aws_route_table.rt"))
    assert gate.passed and kind == "outbound-only"
    assert "aws_nat_gateway.n" in gate.detail


@pytest.mark.parametrize("text", [LITERAL_AWS_ROUTE, LITERAL_INLINE], ids=["aws_route", "inline"])
def test_literal_default_target_is_named_in_the_detail(text):
    model = model_from_hcl(text).model
    gate, _ = gates.gate_gateway(model, model.get("aws_route_table.rt"))
    assert "(igw-123)" in gate.detail and "nothing" not in gate.detail
