"""tools/aws_settings.py reads the AWS provider's own schema into
tfsandbox/settings.py."""

import importlib.util
from pathlib import Path

import pytest

from tfsandbox.hcl import SUPPORTED_TYPES
from tfsandbox.settings import PROVIDERS, SETTINGS, SHAPES

_PATH = Path(__file__).parent.parent / "tools" / "aws_settings.py"
_spec = importlib.util.spec_from_file_location("aws_settings", _PATH)
tool = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tool)

OPTIONAL = {"type": "string", "optional": True}
LIST = {"type": ["set", "string"], "optional": True}
SCHEMA = {"provider_schemas": {"registry.terraform.io/hashicorp/aws": {"resource_schemas": {
    "aws_vpc": {"block": {
        "attributes": {
            "cidr_block": {"type": "string", "required": True},
            "arn": {"type": "string", "computed": True},
            "id": {"type": "string", "optional": True, "computed": True},
            "tags": {"type": ["map", "string"], "optional": True},
            "rule": {"type": ["set", ["object", {"port": "number", "from": ["list", "string"]}]], "optional": True},
            "seen": {"type": ["list", ["object", {"x": "string"}]], "computed": True},
        },
        "block_types": {
            "disk": {"block": {"attributes": {"size": OPTIONAL, "ids": LIST}, "block_types": {
                "deep": {"block": {"attributes": {"a": OPTIONAL}}}}}},
            "timeouts": {"block": {"attributes": {"create": OPTIONAL}}},
        },
    }},
    "aws_s3_bucket": {"block": {"attributes": {"bucket": OPTIONAL}}},
}}}}


def test_reads_what_you_can_set_in_drawn_types_only():
    assert tool.read(SCHEMA) == {"aws_vpc": {
        "": {"cidr_block", "id", "tags", "rule"},
        "rule": {"port", "from"},
        "disk": {"size", "ids"},
        "disk.deep": {"a"},
    }}


def test_reads_which_settings_take_a_list_or_a_map():
    assert tool.read_shapes(SCHEMA) == {"aws_vpc": {
        "list": {"rule", "rule.from", "disk.ids"},
        "map": {"tags"},
    }}


@pytest.mark.parametrize("was", [
    {"list": {"cidr_block"}, "map": {"tags"}},  # now one value
    {"list": set(), "map": set()},  # `rule` was one value, now a list
])
def test_a_setting_that_changes_shape_between_versions_stops_the_tool(was):
    # settings.py can't say "a list or one value", and picking one would refuse real Terraform.
    settings = {"aws_vpc": {"": {"cidr_block", "tags", "rule"}}}
    with pytest.raises(SystemExit):
        tool.check_same_shapes((settings, {"aws_vpc": was}), (tool.read(SCHEMA), tool.read_shapes(SCHEMA)))


def test_a_new_setting_is_not_a_change_of_shape():
    old = ({"aws_vpc": {"": {"cidr_block"}}}, {"aws_vpc": {"list": set(), "map": set()}})
    tool.check_same_shapes(old, (tool.read(SCHEMA), tool.read_shapes(SCHEMA)))


def test_merging_only_adds():
    old = {"aws_vpc": {"": {"gone_since"}}, "aws_eip": {"": {"vpc"}}}
    merged = tool.merge(old, tool.read(SCHEMA))
    assert merged["aws_vpc"][""] == {"gone_since", "cidr_block", "id", "tags", "rule"}
    assert merged["aws_vpc"]["disk"] == {"size", "ids"} and merged["aws_eip"] == {"": {"vpc"}}


def test_the_committed_file_is_what_the_tool_writes():
    assert tool.render(SETTINGS, SHAPES, PROVIDERS) == tool.OUT.read_text(encoding="utf-8")


def test_every_drawn_type_has_its_settings():
    assert set(SETTINGS) == set(SHAPES) == SUPPORTED_TYPES
