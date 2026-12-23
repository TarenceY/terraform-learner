"""Rewrite tfsandbox/settings.py from the AWS provider's own schema.

Run it when a newer provider adds a setting that CloudVane wrongly refuses,
or when the engine starts drawing a new resource type. In an empty folder,
write a main.tf that pins the provider version you want:

    terraform {
      required_providers {
        aws = {
          source  = "hashicorp/aws"
          version = "6.75.0"
        }
      }
    }

Then, in that folder, save its schema in a file named after the version:

    terraform init
    terraform providers schema -json > 6.75.0.json

And from the repo root:

    python tools/aws_settings.py path/to/6.75.0.json

It takes any number of files. What they hold is added to what is already
there and nothing is taken away, because a setting that is valid in any
version has to keep going through. A newly drawn type therefore needs the
schemas of the older versions too: the ones listed in settings.py.

It stops without writing if a setting takes a list in one version and a single
value in another. None has yet, and settings.py has no way to say it.
"""

from __future__ import annotations

import json
import sys
import textwrap
from pathlib import Path
from typing import Any, Iterable, Mapping

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "tfsandbox" / "settings.py"
AWS = "registry.terraform.io/hashicorp/aws"

Settings = dict[str, dict[str, set[str]]]
Shapes = dict[str, dict[str, set[str]]]

_HEAD = '''"""Every setting and block each drawn resource type takes.

Written by tools/aws_settings.py from the AWS provider's own schema. Don't
edit it by hand: that file says how to refresh it.

For each type, the settings by where they go: "" is directly in the resource,
"root_block_device" is inside that block, and a dot is a block inside a block.
A rule such as `ingress` is in both, since it can be a block or a list. A
setting that is valid in any provider version read is here. Left out:
settings only AWS can fill in, and `timeouts`, which is never checked.

SHAPES has the settings that take a list or a map, by their full path, such as
"ingress.cidr_blocks". Every other setting takes one value.
"""

'''


def _object_keys(type_: Any) -> dict[str, Any]:
    """The keys of a list of objects, such as a security group's `ingress`,
    each with its own type."""
    while isinstance(type_, list) and type_[0] in ("list", "set"):
        type_ = type_[1]
    return type_[1] if isinstance(type_, list) and type_[0] == "object" else {}


def _shape(type_: Any) -> str | None:
    """"list", "map", or None for one value."""
    kind = type_[0] if isinstance(type_, list) else type_
    return {"list": "list", "set": "list", "map": "map"}.get(kind)


def _read_block(
    block: dict[str, Any], path: str, found: dict[str, set[str]], shapes: dict[str, set[str]]
) -> None:
    here = found.setdefault(path, set())
    prefix = f"{path}." if path else ""
    for name, attribute in block.get("attributes", {}).items():
        if not (attribute.get("optional") or attribute.get("required")):
            continue
        here.add(name)
        keys = _object_keys(attribute.get("type"))
        if keys:
            found[prefix + name] = set(keys)
        types = {prefix + name: attribute.get("type"), **{f"{prefix}{name}.{k}": t for k, t in keys.items()}}
        for full, type_ in types.items():
            if shape := _shape(type_):
                shapes[shape].add(full)
    for name, nested in block.get("block_types", {}).items():
        if name != "timeouts":
            _read_block(nested["block"], prefix + name, found, shapes)


def _read(schema: dict[str, Any]) -> tuple[Settings, Shapes]:
    from tfsandbox.hcl import SUPPORTED_TYPES

    types = schema["provider_schemas"][AWS]["resource_schemas"]
    settings: Settings = {}
    shapes: Shapes = {}
    for type_ in SUPPORTED_TYPES & set(types):
        shapes[type_] = {"list": set(), "map": set()}
        _read_block(types[type_]["block"], "", settings.setdefault(type_, {}), shapes[type_])
    return settings, shapes


def read(schema: dict[str, Any]) -> Settings:
    """The drawn types in one `terraform providers schema -json`."""
    return _read(schema)[0]


def read_shapes(schema: dict[str, Any]) -> Shapes:
    """The settings of the drawn types that take a list or a map."""
    return _read(schema)[1]


Version = tuple[Mapping[str, Mapping[str, Iterable[str]]], Mapping[str, Mapping[str, Iterable[str]]]]


def check_same_shapes(old: Version, new: Version) -> None:
    """Stop if a setting that is in both doesn't take the same shape in both."""
    def by_path(version: Version) -> dict[tuple[str, str], str]:
        settings, shapes = version
        out = {
            (type_, f"{path}.{name}" if path else name): "one value"
            for type_, places in settings.items() for path, names in places.items() for name in names
        }
        for type_, kinds in shapes.items():
            out.update({(type_, full): kind for kind, paths in kinds.items() for full in paths})
        return out

    before, after = by_path(old), by_path(new)
    for key in sorted(before.keys() & after.keys()):
        if before[key] != after[key]:
            sys.exit(f"{key[0]} {key[1]} takes {before[key]} in one version and {after[key]} in another")


def merge(*many: Mapping[str, Mapping[str, Iterable[str]]]) -> Settings:
    out: Settings = {}
    for settings in many:
        for type_, places in settings.items():
            for path, names in places.items():
                out.setdefault(type_, {}).setdefault(path, set()).update(names)
    return out


def _table(name: str, table: Mapping[str, Mapping[str, Iterable[str]]]) -> list[str]:
    lines = [f"{name} = {{"]
    for type_ in sorted(table):
        lines.append(f'    "{type_}": {{')
        for key in sorted(table[type_]):
            words = " ".join(sorted(table[type_][key]))
            if not words:
                lines.append(f'        "{key}": frozenset(),')
                continue
            lines.append(f'        "{key}": frozenset("""')
            lines += textwrap.wrap(words, 100, initial_indent=" " * 12, subsequent_indent=" " * 12)
            lines.append('        """.split()),')
        lines.append("    },")
    return [*lines, "}"]


def render(
    settings: Mapping[str, Mapping[str, Iterable[str]]],
    shapes: Mapping[str, Mapping[str, Iterable[str]]],
    providers: Iterable[str],
) -> str:
    versions = sorted(set(providers), key=lambda v: [int(n) for n in v.split(".")])
    lines = ["PROVIDERS = [" + ", ".join(f'"{v}"' for v in versions) + "]", ""]
    lines += [*_table("SETTINGS", settings), "", *_table("SHAPES", shapes)]
    return _HEAD + "\n".join(lines) + "\n"


def main(paths: list[str]) -> None:
    if not paths:
        sys.exit(__doc__)
    sys.path.insert(0, str(ROOT))
    from tfsandbox.settings import PROVIDERS, SETTINGS, SHAPES

    # utf-8-sig and utf-16: what PowerShell's `>` may write.
    settings, shapes = SETTINGS, SHAPES
    for path in map(Path, paths):
        raw = path.read_bytes()
        new = _read(json.loads(raw.decode("utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig")))
        check_same_shapes((settings, shapes), new)
        settings, shapes = merge(settings, new[0]), merge(shapes, new[1])
    text = render(settings, shapes, [*PROVIDERS, *(Path(p).stem for p in paths)])
    OUT.write_text(text, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main(sys.argv[1:])
