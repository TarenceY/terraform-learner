"""Test helper: build a small Model by hand, without a plan file.

    model_of({"aws_vpc.main": ({"cidr_block": "10.0.0.0/16"}, {})})

Each entry maps a resource address to `(values, refs)`; type and name are
split from the address.
"""

from __future__ import annotations

from typing import Any

from tfsandbox.model import Model, Resource


def model_of(spec: dict[str, tuple[dict[str, Any], dict[str, list[str]]]]) -> Model:
    resources = {}
    for address, (values, refs) in spec.items():
        type_, name = address.split(".", 1)
        resources[address] = Resource(address=address, type=type_, name=name, values=values, refs=refs)
    return Model(resources)
