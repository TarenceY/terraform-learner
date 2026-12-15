"""Parity: the HCL adapter's Model must give the same verdicts as the
plan-JSON Model built by `terraform plan` for every committed example.
This is the main guard against reading Terraform wrongly."""

from pathlib import Path

import pytest

from _build import example_tf
from tfsandbox.hcl import model_from_hcl
from tfsandbox.model import load_plan
from tfsandbox.reach import between, to_internet

FIXTURES = Path(__file__).parent / "fixtures"
EXAMPLES = ["broken-net", "nacl-trap", "three-tier"]


def _summary(v):
    return (v.reachable, [g.name for g in v.gates], v.blocked_at.name if v.blocked_at else None)


def _cases():
    for ex in EXAMPLES:
        plan = load_plan(FIXTURES / f"{ex}.plan.json")
        for inst in sorted(r.address for r in plan.of_type("aws_instance")):
            for port in (443, 80, 22):
                yield ex, inst, port


@pytest.fixture(scope="module")
def models():
    return {
        ex: (model_from_hcl(example_tf(ex)).model, load_plan(FIXTURES / f"{ex}.plan.json"))
        for ex in EXAMPLES
    }


@pytest.mark.parametrize("ex, inst, port", list(_cases()))
def test_to_internet_parity(models, ex, inst, port):
    hcl_model, plan_model = models[ex]
    assert _summary(to_internet(hcl_model, inst, port)) == _summary(to_internet(plan_model, inst, port))


def _pairs():
    plan = load_plan(FIXTURES / "three-tier.plan.json")
    instances = sorted(r.address for r in plan.of_type("aws_instance"))
    for src in instances:
        for dst in instances:
            if src != dst:
                for port in (8080, 5432, 22):
                    yield src, dst, port


@pytest.mark.parametrize("src, dst, port", list(_pairs()))
def test_between_parity(models, src, dst, port):
    hcl_model, plan_model = models["three-tier"]
    assert _summary(between(hcl_model, src, dst, port)) == _summary(between(plan_model, src, dst, port))
