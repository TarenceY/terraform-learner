"""Model loads a committed plan.json fixture -- no Terraform binary involved,
so this (and everything downstream of it) runs with Terraform uninstalled.
"""

from pathlib import Path

import pytest

from tfsandbox.model import load_plan

FIXTURE = Path(__file__).parent / "fixtures" / "broken-net.plan.json"


@pytest.fixture(scope="module")
def model():
    return load_plan(FIXTURE)


def test_loads_every_instance(model):
    assert model.get("aws_instance.web") is not None
    assert model.get("aws_instance.app") is not None
    assert model.get("aws_instance.batch") is not None


def test_get_returns_none_for_unknown_address(model):
    assert model.get("aws_instance.does_not_exist") is None


def test_of_type_finds_all_three_instances(model):
    addresses = {r.address for r in model.of_type("aws_instance")}
    assert addresses == {"aws_instance.web", "aws_instance.app", "aws_instance.batch"}


def test_of_type_returns_empty_list_for_unknown_type(model):
    assert model.of_type("aws_nonexistent_thing") == []


def test_ref_follows_names_not_ids(model):
    # The pinned example from the plan: app sits in the private subnet.
    assert model.ref("aws_instance.app", "subnet_id") == "aws_subnet.private"
    assert model.ref("aws_instance.web", "subnet_id") == "aws_subnet.public"
    assert model.ref("aws_instance.batch", "subnet_id") == "aws_subnet.public"


def test_ref_returns_none_for_nonexistent_attr(model):
    assert model.ref("aws_instance.web", "no_such_attribute") is None


def test_ref_returns_none_for_nonexistent_resource(model):
    assert model.ref("aws_instance.ghost", "subnet_id") is None


def test_referrers_finds_the_route_table_association_for_a_subnet(model):
    assoc = model.referrers(
        "aws_subnet.private", of_type="aws_route_table_association", via="subnet_id"
    )
    assert [r.address for r in assoc] == ["aws_route_table_association.private"]


def test_referrers_for_public_subnet(model):
    assoc = model.referrers(
        "aws_subnet.public", of_type="aws_route_table_association", via="subnet_id"
    )
    assert [r.address for r in assoc] == ["aws_route_table_association.public"]


def test_referrers_returns_empty_when_nothing_points_at_it(model):
    assert model.referrers("aws_instance.web") == []


def test_referrers_without_via_matches_any_attribute(model):
    # aws_route_table_association.public references aws_route_table.public
    # through route_table_id -- findable without pinning the attribute name.
    referrers = model.referrers("aws_route_table.public", of_type="aws_route_table_association")
    assert [r.address for r in referrers] == ["aws_route_table_association.public"]


def test_values_come_from_planned_values_not_configuration(model):
    subnet = model.get("aws_subnet.private")
    assert subnet.values["cidr_block"] == "10.0.2.0/24"
    assert subnet.values["availability_zone"] == "eu-west-2b"


def test_resource_type_and_name_are_split_from_address(model):
    instance = model.get("aws_instance.web")
    assert instance.type == "aws_instance"
    assert instance.name == "web"


def test_route_table_route_block_literal_cidr_is_a_value_not_a_ref(model):
    # cidr_block is something you typed -- it belongs in values, and must
    # not show up as a "reference" even though the same route block also
    # references the internet gateway.
    public_rt = model.get("aws_route_table.public")
    routes = public_rt.values["route"]
    assert routes[0]["cidr_block"] == "0.0.0.0/0"


def test_route_table_gateway_is_a_reference_not_a_value(model):
    # gateway_id is unknown pre-apply (it's None in values) -- the only way
    # to know which gateway a route points at is to read the reference.
    public_rt = model.get("aws_route_table.public")
    assert model.ref("aws_route_table.public", "route") == "aws_internet_gateway.igw"


def test_split_address():
    from tfsandbox.model import is_type, split_address

    assert split_address("aws_vpc.v") == ("", "aws_vpc", "v")
    assert split_address("module.a.module.b.aws_vpc.v") == ("module.a.module.b", "aws_vpc", "v")
    assert is_type("module.a.aws_vpc.v", "aws_vpc")
    assert not is_type("module.a.aws_vpc.v", "aws_subnet")


# --- bracket-aware addresses (count copies) ---------------------------------

def test_split_address_with_index():
    from tfsandbox.model import split_address

    assert split_address("module.a.aws_subnet.pub[1]") == ("module.a", "aws_subnet", "pub[1]")


def test_split_address_with_quoted_key():
    from tfsandbox.model import split_address

    assert split_address('aws_subnet.pub["10.0.1.0/24"]') == ("", "aws_subnet", 'pub["10.0.1.0/24"]')


def test_address_parts_ignores_dots_in_brackets_and_quotes():
    from tfsandbox.model import address_parts

    assert address_parts('module.a.aws_subnet.pub["a.b"]') == ["module", "a", "aws_subnet", 'pub["a.b"]']
    assert address_parts("aws_subnet.pub[1]") == ["aws_subnet", "pub[1]"]


def _count_plan(key="count_expression"):
    return {
        "planned_values": {"root_module": {"resources": []}},
        "configuration": {
            "root_module": {
                "resources": [
                    {"address": "aws_subnet.pub", "type": "aws_subnet", "name": "pub",
                     key: {"constant_value": 2}, "expressions": {}}
                ]
            }
        },
    }


def test_plan_with_count_is_refused():
    import pytest
    from tfsandbox.model import PlanRefused, from_plan_dict

    with pytest.raises(PlanRefused) as e:
        from_plan_dict(_count_plan())
    assert e.value.message == (
        "aws_subnet.pub uses count, which isn't supported in the command line yet; the browser page reads it."
    )
    assert e.value.address == "aws_subnet.pub"
    assert isinstance(e.value, ValueError)


def test_plan_with_for_each_is_refused():
    import pytest
    from tfsandbox.model import PlanRefused, from_plan_dict

    with pytest.raises(PlanRefused) as e:
        from_plan_dict(_count_plan("for_each_expression"))
    assert e.value.message == "aws_subnet.pub uses for_each, which CloudVane doesn't support yet."


def test_plan_with_count_in_child_module_is_refused():
    import pytest
    from tfsandbox.model import PlanRefused, from_plan_dict

    plan = _count_plan()
    res = plan["configuration"]["root_module"]["resources"]
    plan["configuration"]["root_module"] = {
        "resources": [],
        "module_calls": {"m": {"module": {"resources": res}}},
    }
    with pytest.raises(PlanRefused) as e:
        from_plan_dict(plan)
    assert e.value.address == "module.m.aws_subnet.pub"


def test_cli_prints_plan_refusal(monkeypatch, capsys, tmp_path):
    from tfsandbox import cli, runner

    monkeypatch.setattr(runner, "plan_json", lambda d: _count_plan())
    code = cli.main(["check", str(tmp_path)])
    assert code == 1
    assert "aws_subnet.pub uses count, which isn't supported in the command line yet; the browser page reads it." in capsys.readouterr().err
