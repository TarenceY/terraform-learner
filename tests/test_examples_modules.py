"""examples/three-tier-modules: three-tier's network, split into two modules."""

import json

from _build import example_files
from tfsandbox.web import run


def scene_of(name):
    return json.loads(run(json.dumps(example_files(name))))["scene"]


def test_modules_example_has_one_stop_in_modules_web():
    scene = scene_of("three-tier-modules")
    stopped = [c for c in scene["cars"] if c["blocked"]]
    assert len(stopped) == 1 and stopped[0]["blocked"]["lines"]["file"] == "modules/web/main.tf"


def test_modules_example_draws_the_same_town_as_three_tier():
    flat, split = scene_of("three-tier"), scene_of("three-tier-modules")
    for key in ("cities", "districts", "buildings"):
        assert len(split[key]) == len(flat[key]), key
    assert {(d["label"], d["cidr"], d["public"]) for d in split["districts"]} == {
        (d["label"], d["cidr"], d["public"]) for d in flat["districts"]
    }
    assert {b["label"] for b in split["buildings"]} == {b["label"] for b in flat["buildings"]}


def test_modules_example_files():
    assert sorted(example_files("three-tier-modules")) == [
        "main.tf", "modules/network/main.tf", "modules/network/outputs.tf", "modules/network/variables.tf",
        "modules/web/main.tf", "modules/web/outputs.tf", "modules/web/variables.tf", "terraform.tfvars", "variables.tf",
    ]
