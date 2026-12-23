"""A subnet with no route table association uses its VPC's main route table,
so whatever the code says about that table decides where its traffic goes."""

import pytest
from tfsandbox.challenge import check_goals
from tfsandbox.hcl import HclError, model_from_files, model_from_hcl
from tfsandbox.model import PlanRefused, from_plan_dict
from tfsandbox.reach import to_internet
from tfsandbox.routes import RouteError
from tfsandbox.scene import build_scene

PUBLIC, PRIVATE = "aws_instance.public", "aws_instance.private"
MAIN, DEFAULT = "aws_vpc.a.main_route_table_id", "aws_vpc.a.default_route_table_id"
IGW = "aws_internet_gateway.g.id"

# The public subnet has no association. The private one goes out through a NAT
# gateway in the public subnet, so its trip needs the main route table too.
BASE = '''
resource "aws_vpc" "a" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_vpc" "b" {
  cidr_block = "10.1.0.0/16"
}
resource "aws_internet_gateway" "g" {
  vpc_id = aws_vpc.a.id
}
resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.a.id
  cidr_block              = "10.0.1.0/24"
  map_public_ip_on_launch = true
}
resource "aws_subnet" "private" {
  vpc_id     = aws_vpc.a.id
  cidr_block = "10.0.2.0/24"
}
resource "aws_nat_gateway" "n" {
  subnet_id = aws_subnet.public.id
}
resource "aws_route_table" "private" {
  vpc_id = aws_vpc.a.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.n.id
  }
}
resource "aws_route_table_association" "private" {
  subnet_id      = aws_subnet.private.id
  route_table_id = aws_route_table.private.id
}
resource "aws_security_group" "all" {
  vpc_id = aws_vpc.a.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_instance" "public" {
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.all.id]
}
resource "aws_instance" "private" {
  subnet_id              = aws_subnet.private.id
  vpc_security_group_ids = [aws_security_group.all.id]
}
'''


def res(type_, name, **settings):
    route = settings.pop("inline", None)
    lines = [f"  {k} = {v}" for k, v in settings.items()]
    if route:
        lines += ["  route {", f'    cidr_block = "{route[0]}"', f"    gateway_id = {route[1]}", "  }"]
    return f'resource "{type_}" "{name}" {{\n' + "\n".join(lines) + "\n}\n"


def aws_route(table, gateway=IGW, cidr="0.0.0.0/0", name="r"):
    return res("aws_route", name, route_table_id=table, destination_cidr_block=f'"{cidr}"', gateway_id=gateway)


def default_table(vpc_table=DEFAULT, name="d", **more):
    return res("aws_default_route_table", name, default_route_table_id=vpc_table, **more)


def make_main(table, vpc="aws_vpc.a.id", name="m"):
    return res("aws_main_route_table_association", name, vpc_id=vpc, route_table_id=table)


def link(table):
    return res("aws_route_table_association", "public", subnet_id="aws_subnet.public.id", route_table_id=table)


OUT = {"inline": ("0.0.0.0/0", IGW)}
SIDE = {"inline": ("8.8.8.0/24", IGW)}
CUSTOM = res("aws_route_table", "c", vpc_id="aws_vpc.a.id", **OUT)
D, C = "aws_default_route_table.d.id", "aws_route_table.c.id"

WORKS = {
    "aws_route on main_route_table_id": aws_route(MAIN),
    "aws_route on default_route_table_id": aws_route(DEFAULT),
    "default table with a route": default_table(**OUT),
    "default table named by main_route_table_id": default_table(MAIN, **OUT),
    "default table and an aws_route": default_table() + aws_route(D),
    "aws_route through the default table's own setting":
        default_table() + aws_route("aws_default_route_table.d.default_route_table_id"),
    "another table made main": CUSTOM + make_main(C),
    "the default table made main again": aws_route(DEFAULT) + make_main(DEFAULT),
    "main made main": aws_route(MAIN) + make_main(MAIN),
    "the written default table made main": default_table(**OUT) + make_main(D),
    "linked to the main table by hand": aws_route(MAIN) + link(MAIN),
    "linked to the default table after main moved":
        aws_route(DEFAULT) + res("aws_route_table", "c", vpc_id="aws_vpc.a.id") + make_main(C) + link(DEFAULT),
    "linked to the written default table": default_table(**OUT) + link(D),
}
NAT_STOP = "NAT subnet route"
BLOCKED = {  # -> where the public server's trip stops
    "nothing said about it": ("", "Route table"),
    "only another VPC's main table": (aws_route("aws_vpc.b.main_route_table_id"), "Route table"),
    "route to somewhere else": (aws_route(MAIN, cidr="8.8.8.0/24"), "Default route"),
    "default table with no routes": (default_table(), "Default route"),
    "default table with another route": (default_table(**SIDE), "Default route"),
    "linked to an untouched main table": (link(MAIN), "Default route"),
    "main moved to a table with no routes":
        (aws_route(DEFAULT) + res("aws_route_table", "c", vpc_id="aws_vpc.a.id") + make_main(C), "Default route"),
    "an association wins over the main table":
        (aws_route(MAIN) + res("aws_route_table", "c", vpc_id="aws_vpc.a.id") + link(C), "Default route"),
    "a gateway typed as text": (aws_route(MAIN, '"igw-1"'), "Gateway"),
    "a gateway in another VPC":
        (aws_route(MAIN, "aws_internet_gateway.other.id")
         + res("aws_internet_gateway", "other", vpc_id="aws_vpc.b.id"), "Gateway"),
}


def stops(model):
    return [v.blocked_at and v.blocked_at.name for v in (to_internet(model, s) for s in (PUBLIC, PRIVATE))]


@pytest.mark.parametrize("text", WORKS.values(), ids=WORKS)
def test_the_main_table_leads_out(text):
    assert stops(model_from_hcl(BASE + text).model) == [None, None]


@pytest.mark.parametrize("text, gate", BLOCKED.values(), ids=BLOCKED)
def test_the_main_table_doesnt_lead_out(text, gate):
    assert stops(model_from_hcl(BASE + text).model) == [gate, NAT_STOP]


def test_through_a_module_and_a_copy():
    files = {
        "main.tf": BASE.replace('"aws_vpc" "a" {', '"aws_vpc" "a" {\n  count = 1').replace("aws_vpc.a.id", "aws_vpc.a[0].id")
        + 'module "out" {\n  source = "./out"\n  table = aws_vpc.a[0].main_route_table_id\n'
          "  gateway = aws_internet_gateway.g.id\n}\n",
        "out/main.tf": 'variable "table" {}\nvariable "gateway" {}\n' + aws_route("var.table", "var.gateway"),
    }
    assert stops(model_from_files(files).model) == [None, None]


# ---- the lines a stop points at ----


@pytest.mark.parametrize("server", [PUBLIC, PRIVATE])
@pytest.mark.parametrize("text, header", [
    (aws_route(MAIN, '"igw-1"') + aws_route(MAIN, cidr="8.8.8.0/24", name="a"), 'resource "aws_route" "r" {'),
    (aws_route(MAIN, cidr="8.8.8.0/24"), 'resource "aws_vpc" "a" {'),
    (default_table(), 'resource "aws_default_route_table" "d" {'),
])
def test_a_stop_points_at_real_lines(text, header, server):
    result = model_from_hcl(BASE + text)
    car = next(c for c in build_scene(result)["cars"] if c["source"] == server and c["port"] == 443)
    first = car["blocked"]["lines"]["first"]
    assert (BASE + text).splitlines()[first - 1] == header


# ---- refused: the text doesn't settle it ----

REFUSED = {
    "main_route_table_id while main moves": (CUSTOM + make_main(C) + aws_route(MAIN), "aws_route.r"),
    "a link by main_route_table_id while main moves":
        (CUSTOM + make_main(C) + link(MAIN), "aws_route_table_association.public"),
    "default table by main_route_table_id while main moves":
        (CUSTOM + make_main(C) + default_table(MAIN), "aws_default_route_table.d"),
    "aws_route around the default table": (default_table() + aws_route(MAIN), "aws_route.r"),
    "both styles": (default_table(**SIDE) + aws_route(D), "aws_route.r"),
    "both styles, around the default table": (default_table(**SIDE) + aws_route(DEFAULT), "aws_route.r"),
    "two default tables": (default_table() + default_table(name="e"), "aws_default_route_table.e"),
    "two main tables": (CUSTOM + make_main(C) + make_main(DEFAULT, name="n"), "aws_main_route_table_association.n"),
    "default table with a typed id": (default_table('"rtb-1"'), "aws_default_route_table.d"),
    "default table with a custom table's id": (CUSTOM + default_table(C), "aws_default_route_table.d"),
    "default table with its id left out": (res("aws_default_route_table", "d"), "aws_default_route_table.d"),
    "main table with a typed id": (make_main('"rtb-1"'), "aws_main_route_table_association.m"),
    "main table with a typed VPC": (CUSTOM + make_main(C, '"vpc-1"'), "aws_main_route_table_association.m"),
    "main table with a VPC in quotes": (CUSTOM + make_main(C, '"aws_vpc.a.id"'), "aws_main_route_table_association.m"),
    "main table of another VPC": (CUSTOM + make_main(C, "aws_vpc.b.id"), "aws_main_route_table_association.m"),
    "default table of another VPC": (make_main("aws_vpc.b.default_route_table_id"), "aws_main_route_table_association.m"),
    "the table's id where a VPC goes": (res("aws_subnet", "x", vpc_id=MAIN), "aws_subnet.x"),
    "a misspelt setting": (default_table(vpc_id="aws_vpc.a.id"), None),
}


@pytest.mark.parametrize("text, address", REFUSED.values(), ids=REFUSED)
def test_text_that_doesnt_settle_the_table_is_refused(text, address):
    with pytest.raises(HclError) as e:
        model_from_hcl(BASE + text)
    assert (e.value.kind, e.value.address) == ("unsupported", address)
    assert e.value.line > BASE.count("\n") - 1


# ---- the map and the lesson goals ----


@pytest.mark.parametrize("text, table", [
    (aws_route(MAIN), None),  # the card says "The VPC's main route table"
    (default_table(**OUT), "aws_default_route_table.d"),
    (CUSTOM + make_main(C), "aws_route_table.c"),
])
def test_the_subnet_is_drawn_public(text, table):
    scene = build_scene(model_from_hcl(BASE + text))
    subnet = next(d for d in scene["districts"] if d["id"] == "aws_subnet.public")
    assert subnet["public"]
    assert subnet["exit"] == {"kind": "two-way", "via": "aws_internet_gateway.g", "route_table": table}


@pytest.mark.parametrize("text, met", [
    ("", False), (aws_route(MAIN), True), (default_table(**OUT), True), (default_table(), False),
])
def test_a_goal_counts_the_main_table(text, met):
    model = model_from_hcl(BASE + text).model
    assert check_goals(model, [{"kind": "has_route", "vpc": "aws_vpc.a"}])[0]["met"] == met


# ---- the command line ----


def refs(*names):
    """What a plan lists for an expression: each name, then the resource it is in."""
    out = []
    for name in names:
        out += [name] + ([".".join(name.split(".")[:2])] if name.startswith("aws_") else [])
    return {"references": out}


def plan(extra, known=None):
    rows = {
        "aws_vpc.a": {}, "aws_vpc.b": {},
        "aws_internet_gateway.g": {"vpc_id": refs("aws_vpc.a.id")},
        "aws_subnet.public": {"vpc_id": refs("aws_vpc.a.id")},
        "aws_security_group.all": {},
        PUBLIC: {"subnet_id": refs("aws_subnet.public.id"), "vpc_security_group_ids": refs("aws_security_group.all.id")},
        **extra,
    }
    values = {
        "aws_subnet.public": {"map_public_ip_on_launch": True},
        "aws_route.r": {"destination_cidr_block": "0.0.0.0/0"},
        "aws_security_group.all": {"egress": [{
            "from_port": 0, "to_port": 0, "protocol": "-1", "cidr_blocks": ["0.0.0.0/0"], "security_groups": []}]},
        **(known or {}),
    }
    part = lambda key, of: {"root_module": {"resources": [
        dict(zip(("address", "type", "name"), (a, *a.split("."))), **{key: of(a)}) for a in rows]}}
    return {"planned_values": part("values", lambda a: values.get(a, {})),
            "configuration": part("expressions", rows.get)}


def plan_route(*table):
    return {"aws_route.r": {"route_table_id": refs(*table), "gateway_id": refs(IGW)}}


PLAN_D = {"aws_default_route_table.d": {"default_route_table_id": refs(DEFAULT)}}
PLAN_C = {"aws_route_table.c": {"vpc_id": refs("aws_vpc.a.id")}}
PLAN_M = {"aws_main_route_table_association.m": {"vpc_id": refs("aws_vpc.a.id"), "route_table_id": refs(C)}}
INLINE = {"aws_default_route_table.d": {**PLAN_D["aws_default_route_table.d"], "route": refs(IGW)}}
ROUTES = {"aws_default_route_table.d": {"route": [{"cidr_block": "0.0.0.0/0", "nat_gateway_id": ""}]}}


@pytest.mark.parametrize("extra, known, stop", [
    ({}, {}, "Route table"),
    (plan_route(MAIN), {}, None),
    ({**PLAN_D, **plan_route(D)}, {}, None),
    (INLINE, ROUTES, None),
    (PLAN_D, {}, "Default route"),
    ({**PLAN_C, **PLAN_M, **plan_route(C)}, {}, None),
    ({**PLAN_C, **PLAN_M, **plan_route(DEFAULT)}, {}, "Default route"),
    # the VPC already exists, so the plan gives real ids
    ({**PLAN_C, "aws_main_route_table_association.m": {"vpc_id": refs("local.x"), "route_table_id": refs(C)}, **plan_route(C)},
     {"aws_vpc.a": {"id": "vpc-a"}, "aws_main_route_table_association.m": {"vpc_id": "vpc-a"}}, None),
])
def test_a_plan_reads_the_main_table_too(extra, known, stop):
    blocked = to_internet(from_plan_dict(plan(extra, known)), PUBLIC).blocked_at
    assert (blocked and blocked.name) == stop


@pytest.mark.parametrize("extra, address", [
    (plan_route(MAIN, C), "aws_route.r"),
    (plan_route(MAIN, "aws_vpc.b.main_route_table_id"), "aws_route.r"),
    ({**PLAN_D, **plan_route(MAIN)}, "aws_route.r"),
    ({**INLINE, **plan_route(D)}, "aws_route.r"),
    ({**PLAN_C, **PLAN_M, **plan_route(MAIN)}, "aws_route.r"),
    ({"aws_default_route_table.d": {"default_route_table_id": refs("local.x")}}, "aws_default_route_table.d"),
    ({**PLAN_C, "aws_main_route_table_association.m": {
        "vpc_id": refs("var.x", "aws_vpc.a.id", "aws_vpc.b.id"), "route_table_id": refs(C)}}, "aws_main_route_table_association.m"),
])
def test_a_plan_that_doesnt_settle_the_table_is_refused(extra, address):
    with pytest.raises((PlanRefused, RouteError)) as e:
        from_plan_dict(plan({**PLAN_C, **extra}))
    assert e.value.address == address
