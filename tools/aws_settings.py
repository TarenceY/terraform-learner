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

_HEAD = '''"""Every setting and block each drawn resource type takes.

Written by tools/aws_settings.py from the AWS provider's own schema. Don't
edit it by hand: that file says how to refresh it.

For each type, the settings by where they go: "" is directly in the resource,
"root_block_device" is inside that block, and a dot is a block inside a block.
A rule such as `ingress` is in both, since it can be a block or a list. A
setting that is valid in any provider version read is here. Left out:
settings only AWS can fill in, and `timeouts`, which is never checked.
"""

'''


def _object_keys(type_: Any) -> set[str]:
    """The keys of a list of objects, such as a security group's `ingress`."""
    while isinstance(type_, list) and type_[0] in ("list", "set"):
        type_ = type_[1]
    return set(type_[1]) if isinstance(type_, list) and type_[0] == "object" else set()


def _read_block(block: dict[str, Any], path: str, found: dict[str, set[str]]) -> None:
    here = found.setdefault(path, set())
    prefix = f"{path}." if path else ""
    for name, attribute in block.get("attributes", {}).items():
        if not (attribute.get("optional") or attribute.get("required")):
            continue
        here.add(name)
        keys = _object_keys(attribute.get("type"))
        if keys:
            found[prefix + name] = keys
    for name, nested in block.get("block_types", {}).items():
        if name != "timeouts":
            _read_block(nested["block"], prefix + name, found)


def read(schema: dict[str, Any]) -> Settings:
    """The drawn types in one `terraform providers schema -json`."""
    from tfsandbox.hcl import SUPPORTED_TYPES

    types = schema["provider_schemas"][AWS]["resource_schemas"]
    out: Settings = {}
    for type_ in SUPPORTED_TYPES & set(types):
        _read_block(types[type_]["block"], "", out.setdefault(type_, {}))
    return out


def merge(*many: Mapping[str, Mapping[str, Iterable[str]]]) -> Settings:
    out: Settings = {}
    for settings in many:
        for type_, places in settings.items():
            for path, names in places.items():
                out.setdefault(type_, {}).setdefault(path, set()).update(names)
    return out


def render(settings: Mapping[str, Mapping[str, Iterable[str]]], providers: Iterable[str]) -> str:
    versions = sorted(set(providers), key=lambda v: [int(n) for n in v.split(".")])
    lines = ["PROVIDERS = [" + ", ".join(f'"{v}"' for v in versions) + "]", "", "SETTINGS = {"]
    for type_ in sorted(settings):
        lines.append(f'    "{type_}": {{')
        for path in sorted(settings[type_]):
            lines.append(f'        "{path}": frozenset("""')
            lines += textwrap.wrap(
                " ".join(sorted(settings[type_][path])), 100,
                initial_indent=" " * 12, subsequent_indent=" " * 12,
            )
            lines.append('        """.split()),')
        lines.append("    },")
    return _HEAD + "\n".join(lines) + "\n}\n"


def main(paths: list[str]) -> None:
    if not paths:
        sys.exit(__doc__)
    sys.path.insert(0, str(ROOT))
    from tfsandbox.settings import PROVIDERS, SETTINGS

    # utf-8-sig and utf-16: what PowerShell's `>` may write.
    read_in = []
    for path in map(Path, paths):
        raw = path.read_bytes()
        read_in.append(read(json.loads(raw.decode("utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig"))))
    text = render(merge(SETTINGS, *read_in), [*PROVIDERS, *(Path(p).stem for p in paths)])
    OUT.write_text(text, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main(sys.argv[1:])
