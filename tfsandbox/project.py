"""Read a whole Terraform project: a `{path: text}` dict of several files in
module folders. Parses each `.tf` file (and root `.tfvars` files) and groups
them by folder; unfolding the modules is a later step built on `Project`.
"""

from __future__ import annotations

import posixpath
import re
from dataclasses import dataclass, field

from .hcl import HclError, parse_hcl, parse_tf, resource_spans

_SKIPPED_DIRS = (".terraform", ".git")


@dataclass
class ModuleSource:
    dir: str
    docs: list[tuple[str, dict]] = field(default_factory=list)
    misplaced: HclError | None = None  # the first thing in it that is in the wrong place


@dataclass
class Project:
    modules: dict[str, ModuleSource]
    tfvars: list[tuple[str, dict]]
    spans: dict[str, dict[str, tuple[int, int]]]


def _skipped(path: str) -> bool:
    return any(part in _SKIPPED_DIRS for part in path.split("/"))


def read_project(files: dict[str, str]) -> Project:
    modules: dict[str, ModuleSource] = {}
    spans: dict[str, dict[str, tuple[int, int]]] = {}
    tfvars_root: list[tuple[str, dict]] = []
    tfvars_auto: list[tuple[str, dict]] = []

    for path in sorted(files):
        if _skipped(path):
            continue
        text = files[path]
        if path.endswith(".tf"):
            doc, misplaced = parse_tf(text, file=path)
            dir_ = posixpath.dirname(path)
            module = modules.setdefault(dir_, ModuleSource(dir_))
            module.docs.append((path, doc))
            if misplaced and module.misplaced is None:
                misplaced.module = dir_
                module.misplaced = misplaced
            spans[path] = resource_spans(text)
        elif path == "terraform.tfvars":
            tfvars_root.append((path, parse_hcl(text, file=path)))
        elif "/" not in path and path.endswith(".auto.tfvars"):
            tfvars_auto.append((path, parse_hcl(text, file=path)))

    return Project(modules=modules, tfvars=tfvars_root + tfvars_auto, spans=spans)


_REGISTRY = re.compile(r"^([a-z0-9.-]+\.[a-z]+/)?[\w-]+/[\w-]+/[\w-]+(//.*)?$")
_COPY_ADVICE = "Copy the module's folder into your project and point `source` at it."


def _remote_message(address: str, source: str) -> str:
    if _REGISTRY.match(source) and "::" not in source and not source.startswith("github.com"):
        return f"`{address}` comes from the Terraform Registry, which CloudVane can't download. {_COPY_ADVICE}"
    if "://" in source or "::" in source or source.startswith(("github.com", "bitbucket.org")):
        return (f"`{address}` comes from {source}, outside your project, "
                f"which CloudVane can't download. {_COPY_ADVICE}")
    return (f"`{address}` has source \"{source}\", which isn't a local folder. "
            f"A local source starts with ./ or ../. {_COPY_ADVICE}")


def resolve_source(caller_dir: str, source: str, address: str = "this module") -> str:
    """The project folder a local `source` points at, relative to the
    calling module's folder."""
    if not source.startswith(("./", "../")):
        raise HclError("unsupported", _remote_message(address, source), address=address)
    resolved = posixpath.normpath(posixpath.join(caller_dir, source))
    if resolved == "..":
        resolved = "../"
    if resolved.startswith("../"):
        raise HclError(
            "unsupported",
            f"`{address}` has source \"{source}\", a folder outside the project. "
            "Copy the module's folder into your project and point `source` at it.",
            address=address,
        )
    return "" if resolved == "." else resolved
