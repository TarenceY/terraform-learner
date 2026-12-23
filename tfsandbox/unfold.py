"""Unfold a project's modules into one flat Model.

`model_from_files({path: text})` reads the project (project.py), builds one
`_Instance` per `module` block (a folder called twice is two independent
instances), and converts every resource of every instance into the engine's
`Resource` under its full Terraform name (`module.web.aws_instance.app`;
root resources keep short names). Expressions are worked out by expr.py in
the scope of the instance the resource sits in.
"""

from __future__ import annotations

from collections import Counter
from functools import lru_cache
from typing import Any

from .expr import DataSource, Mistake, Ref, Undeclared, Unsupported, _as_whole, evaluate, show
from .hcl import (
    COSMETIC_ATTRS,
    SUPPORTED_TYPES,
    HclError,
    HclResult,
    MissingVar,
    Where,
    _convert_resource,
    _unquote,
    check_shapes,
    read_address_setting,
    refused_mistake,
    refused_value,
    resolve_attr_refs,
    scan_declarations,
    screen_resource,
    unsupported,
)
from .gates import check_gateway_vpcs, elastic_ips
from .model import Model, PlanRefused, Resource
from .routes import RouteError, fold_routes
from .project import ModuleSource, Project, read_project, resolve_source

_MAX_COPIES = 20
_MODULE_ARGS_IGNORED = frozenset({"source", "version", "providers", "depends_on"})


class _EmptyScope:
    """For values that can't mention anything (tfvars, module sources)."""

    def var(self, name: str) -> Any:
        raise Unsupported(f"a variable ({name})")

    def local(self, name: str) -> Any:
        raise Unsupported(f"a local value ({name})")

    def module_output(self, module: str, name: str) -> Any:
        raise Unsupported(f"a module output ({module}.{name})")

    def resource(self, type_: str, name: str) -> str | None:
        return None

    def data(self, type_: str, name: str) -> None:
        raise Unsupported("a data source")

    def count_of(self, type_: str, name: str) -> int | None:
        raise Unsupported(f"{type_}.{name}")

    def count_index(self) -> int:
        raise Mistake("count.index outside a resource with count")


_EMPTY = _EmptyScope()


class _CopyScope:
    """The scope a counted resource's body is read in: everything is the
    instance's, except `count.index`."""

    def __init__(self, inst: _Instance, index: int):
        self._inst = inst
        self._index = index
        self.var = inst.var
        self.local = inst.local
        self.module_output = inst.module_output
        self.resource = inst.resource
        self.data = inst.data
        self.count_of = inst.count_of
        self.declared = inst.declared
        self.uses_for_each = inst.uses_for_each
        self.module_display = inst.module_display

    def count_index(self) -> int:
        return self._index


def _display(dir_: str) -> str:
    return dir_ or "the root module"


def _blocks(docs: list[tuple[str, dict]], kind: str):
    """Yield (file, entry) for each top-level block of `kind`."""
    for path, doc in docs:
        for entry in doc.get(kind) or []:
            yield path, entry


@lru_cache(maxsize=256)
def _scan(text: str):
    return scan_declarations(text)


def _decl_line(files: dict[str, str], file: str, kind: str, labels: tuple[str, ...], nth: int = 0) -> int | None:
    """The line of the `nth` declaration of `kind` with these labels in `file`."""
    lines = [n for k, lb, n in _scan(files.get(file, "")) if k == kind and lb == labels]
    return lines[nth] if nth < len(lines) else None


def _duplicate(what: str, first: tuple[str, int | None], second: tuple[str, int | None], dir_: str) -> HclError:
    def place(p):
        return f"{p[0]} line {p[1]}" if p[1] else p[0]

    return HclError(
        "unsupported", f"{what} is declared twice ({place(first)}, {place(second)}).",
        line=second[1], file=second[0], module=dir_,
    )


def _coerce(value: Any, declared: Any) -> Any:
    """Convert a plain value to a variable's declared string/number/bool type."""
    if not isinstance(declared, str):
        return value
    if declared == "number" and isinstance(value, str):
        try:
            return int(value)
        except ValueError:
            try:
                return float(value)
            except ValueError:
                return value
    if declared == "string" and isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    if declared == "string" and isinstance(value, bool):
        return "true" if value else "false"
    if declared == "bool" and value in ("true", "false"):
        return value == "true"
    return value


class _Instance:
    """One module block's worth of a folder (or the root)."""

    def __init__(self, dir_: str, project: Project, caller: _Instance | None, name: str | None,
                 call_body: dict | None, call_file: str, tfvars: dict[str, Any],
                 files: dict[str, str]):
        misplaced = project.modules[dir_].misplaced
        if misplaced:
            raise misplaced
        self.dir = dir_
        self.docs = project.modules[dir_].docs
        self.caller = caller
        self.name = name
        self.call_body = call_body or {}
        self.call_file = call_file
        self.tfvars = tfvars
        self.prefix = "" if caller is None else f"{caller.prefix}module.{name}."
        self.children: dict[str, _Instance] = {}
        self.where: dict[tuple[str, str], tuple[str, int | None]] = {}
        self.variables: dict[str, dict] = {}
        self.locals: dict[str, Any] = {}
        self.outputs: dict[str, Any] = {}
        self.data_blocks: set[tuple[str, str]] = set()
        self.resource_bodies: dict[tuple[str, str], tuple[str, dict]] = {}
        self._files = files
        self._declare_all(files)
        self._cache: dict[tuple[str, str], Any] = {}
        self._busy: set[tuple[str, str]] = set()

    def _declare(self, kind: str, name: str, file: str, line: int | None) -> None:
        key = (kind, name)
        if key in self.where:
            what = {"var": f"`var.{name}`", "local": f"`local.{name}`", "output": f'`output "{name}"`',
                    "data": f"`data.{name}`"}[kind]
            raise _duplicate(what, self.where[key], (file, line), self.dir)
        self.where[key] = (file, line)

    def _line(self, files: dict[str, str], kind: str, name: str, file: str,
              decl_kind: str, labels: tuple[str, ...]) -> int | None:
        prior = self.where.get((kind, name))
        return _decl_line(files, file, decl_kind, labels, 1 if prior and prior[0] == file else 0)

    def _declare_all(self, files: dict[str, str]) -> None:
        for file, entry in _blocks(self.docs, "variable"):
            for key, body in entry.items():
                if key != "__is_block__":
                    name = _unquote(key)
                    line = self._line(files, "var", name, file, "variable", (name,))
                    self._declare("var", name, file, line)
                    self.variables[name] = body
        for file, entry in _blocks(self.docs, "locals"):
            for key, raw in entry.items():
                if key != "__is_block__":
                    line = self._line(files, "local", key, file, "local", (key,))
                    self._declare("local", key, file, line)
                    self.locals[key] = raw
        for file, entry in _blocks(self.docs, "data"):
            for type_key, by_name in entry.items():
                if type_key == "__is_block__":
                    continue
                type_ = _unquote(type_key)
                for name_key in by_name:
                    if name_key == "__is_block__":
                        continue
                    name = _unquote(name_key)
                    line = self._line(files, "data", f"{type_}.{name}", file, "data", (type_, name))
                    self._declare("data", f"{type_}.{name}", file, line)
                    self.data_blocks.add((type_, name))
        for file, entry in _blocks(self.docs, "resource"):
            for type_key, by_name in entry.items():
                if type_key == "__is_block__":
                    continue
                for name_key, body in by_name.items():
                    if name_key != "__is_block__":
                        self.resource_bodies.setdefault((_unquote(type_key), _unquote(name_key)), (file, body))
        for file, entry in _blocks(self.docs, "output"):
            for key, body in entry.items():
                if key != "__is_block__":
                    name = _unquote(key)
                    line = self._line(files, "output", name, file, "output", (name,))
                    self._declare("output", name, file, line)
                    if "value" in body:
                        self.outputs[name] = body["value"]

    # ---- Scope protocol ----
    def data(self, type_: str, name: str) -> None:
        if (type_, name) not in self.data_blocks:
            raise Undeclared(f"data.{type_}.{name}, which isn't declared in {_display(self.dir)}")
        raise DataSource(f"data.{type_}.{name}")

    def var(self, name: str) -> Any:
        return self._once(("var", name), lambda: self._var(name))

    def local(self, name: str) -> Any:
        if name not in self.locals:
            raise Unsupported(f"local.{name}, which isn't defined in {_display(self.dir)}")
        return self._once(("local", name), lambda: evaluate(self.locals[name], self))

    def module_output(self, module: str, name: str) -> Any:
        child = self.children.get(module)
        if child is None:
            raise Unsupported(f"module.{module}, which isn't called in {_display(self.dir)}")
        if name not in child.outputs:
            raise Unsupported(f"module.{module}.{name}, which isn't an output of that module")
        return child._once(("output", name), lambda: evaluate(child.outputs[name], child))

    def resource(self, type_: str, name: str) -> str | None:
        # The address is always built; an undeclared name is refused when it
        # is read (expr._must_be_declared).
        return f"{self.prefix}{type_}.{name}"

    def count_of(self, type_: str, name: str) -> int | None:
        """How many copies `type_.name` has: None for a resource with no
        `count`, one that isn't declared, or one CloudVane doesn't draw
        (its count is not worked out)."""
        found = self.resource_bodies.get((type_, name))
        if found is None or "count" not in found[1] or type_ not in SUPPORTED_TYPES:
            return None
        file, body = found
        line = _decl_line(self._files, file, "resource", (type_, name))
        key = ("count", f"{type_}.{name}")
        self.where.setdefault(key, (file, line))
        return self._once(key, lambda: self._count(type_, name, body, Where(self.dir, file, line)))

    def declared(self, type_: str, name: str) -> bool:
        return (type_, name) in self.resource_bodies

    def uses_for_each(self, type_: str, name: str) -> bool:
        found = self.resource_bodies.get((type_, name))
        return found is not None and "for_each" in found[1]

    def module_display(self) -> str:
        return _display(self.dir)

    def count_index(self) -> int:
        raise Mistake("count.index outside a resource with count")

    def _count(self, type_: str, name: str, body: dict, where: Where) -> int:
        address = f"{self.prefix}{type_}.{name}"
        try:
            value = evaluate(body["count"], self)
            if isinstance(value, Ref):
                raise Unsupported("a resource reference")
            if isinstance(value, bool) or not isinstance(value, (int, float, str)):
                raise Mistake(f"the count isn't a number ({show(value)})")
            n = _as_whole(value, "the count")
        except Unsupported as e:
            if isinstance(e, Mistake):
                raise refused_mistake("count", address, e.what, where) from None
            if isinstance(e, Undeclared):
                raise unsupported(f'"count" on {address} uses {e.what}.', where, address) from None
            if isinstance(e, DataSource):
                raise unsupported(
                    f'"count" on {address} uses {e.what}, which CloudVane can\'t look up. '
                    "Write the number out.", where, address,
                ) from None
            if isinstance(e, MissingVar):
                raise unsupported(e.what, where, address) from None
            raise refused_value("count", address, e.what, where) from None
        if n < 0:
            raise refused_mistake("count", address, f"the count is negative ({n})", where)
        if n > _MAX_COPIES:
            raise refused_mistake(
                "count", address,
                f"the count is {n}; a map with more than {_MAX_COPIES} copies of one resource stops being readable",
                where,
            )
        return n

    # ---- internals ----
    def _once(self, key: tuple[str, str], compute):
        if key in self._cache:
            return self._cache[key]
        if key in self._busy:
            file, line = self.where.get(key, (None, None))
            label = {"output": f'output "{key[1]}"', "count": f"count on {key[1]}"}.get(
                key[0], f"{key[0]}.{key[1]}")
            raise HclError(
                "unsupported", f"`{label}` refers back to itself.", line=line, file=file, module=self.dir
            )
        self._busy.add(key)
        try:
            value = compute()
        finally:
            self._busy.discard(key)
        self._cache[key] = value
        return value

    def _var(self, name: str) -> Any:
        decl = self.variables.get(name)
        if decl is None:
            raise Unsupported(f"var.{name}, which isn't declared in {_display(self.dir)}")
        declared_type = decl.get("type")
        if self.caller is None:
            how = "terraform.tfvars"
            if name in self.tfvars:
                return self._not_null(name, _coerce(self.tfvars[name], declared_type), how)
        else:
            how = f"the module block in {self.call_file}"
            if name in self.call_body and name not in _MODULE_ARGS_IGNORED:
                value = _coerce(evaluate(self.call_body[name], self.caller), declared_type)
                return self._not_null(name, value, how)
        if "default" in decl:
            return self._not_null(name, _coerce(evaluate(decl["default"], self), declared_type), how)
        raise self._missing(name, how)

    def _missing(self, name: str, how: str) -> MissingVar:
        return MissingVar(
            f"`var.{name}` in {_display(self.dir)} has no value. "
            f"Give it a default, or set it in {how}."
        )

    def _not_null(self, name: str, value: Any, how: str) -> Any:
        """A null is no value: cosmetic attributes drop it, others refuse."""
        if value is None:
            raise self._missing(name, how)
        return value


def _locate(e: HclError, where: Where) -> HclError:
    """Fill in what a refusal raised deep inside an expression didn't know.
    A refusal that already knows its file keeps file, line and module as a
    set, so they never disagree."""
    if e.file is None:
        e.file, e.line, e.module = where.file, where.line, where.module
    return e


def model_from_files(files: dict[str, str]) -> HclResult:
    project = read_project(files)
    project.modules.setdefault("", ModuleSource(""))
    tfvars: dict[str, Any] = {}
    for path, doc in project.tfvars:
        for key, raw in doc.items():
            try:
                tfvars[key] = evaluate(raw, _EMPTY)
            except Unsupported as e:
                line = _decl_line(files, path, "attr", (key,)) or 1
                tail = f": {e.what}." if isinstance(e, Mistake) else f" uses {e.what}, which isn't supported yet."
                raise HclError(
                    "unsupported", f"`{key}` in {path}{tail}",
                    line=line, file=path, module="",
                ) from None

    root = _Instance("", project, None, None, None, "", tfvars, files)
    _build_children(root, project, files, [""])

    resources: dict[str, Resource] = {}
    ignored: list[str] = []
    spans: dict[str, tuple[str, int, int]] = {}
    pending: list[tuple[_Instance, str, str, str, dict, dict, Where]] = []
    _read_instance(root, project, files, pending, ignored, spans)

    wheres = {address: where for _, address, _, _, _, _, where in pending}
    by_address = {address: values for _, address, _, _, values, _, _ in pending}
    for inst, address, type_, name, values, refs, where in pending:
        resolved = {}
        for attr, value in values.items():
            try:
                resolved[attr] = resolve_attr_refs(value, by_address)
            except Unsupported as e:
                if attr in COSMETIC_ATTRS:
                    resolved[attr] = None
                    continue
                if isinstance(e, Mistake):
                    raise refused_mistake(attr, address, e.what, where) from None
                raise refused_value(attr, address, e.what, where) from None
        check_shapes(type_, address, resolved, where, files.get(where.file, ""))
        read_address_setting(type_, address, resolved, where)
        resources[address] = Resource(address=address, type=type_, name=name, values=resolved, refs=refs)

    try:
        model = fold_routes(Model(resources))
        elastic_ips(model)  # refuses an address given out twice
        check_gateway_vpcs(model)
    except (RouteError, PlanRefused) as e:
        where = wheres[e.address]
        raise unsupported(e.message, where, e.address) from None
    return HclResult(
        model=model, ignored=sorted(ignored), spans=spans, labels_clash=_labels_clash(model)
    )


def _labels_clash(model: Model) -> set[str]:
    def label(r: Resource) -> str:
        tags = r.values.get("tags")
        if isinstance(tags, dict) and tags.get("Name"):
            return str(tags["Name"])
        return r.name

    instances = model.of_type("aws_instance")
    counts = Counter(label(r) for r in instances)
    return {r.address for r in instances if counts[label(r)] > 1}


def _build_children(inst: _Instance, project: Project, files: dict[str, str], stack: list[str]) -> None:
    seen: dict[str, tuple[str, int | None]] = {}
    for file, entry in _blocks(inst.docs, "module"):
        for key, body in entry.items():
            if key == "__is_block__":
                continue
            name = _unquote(key)
            address = f"module.{name}"
            line = _decl_line(files, file, "module", (name,), 1 if name in seen and seen[name][0] == file else 0)
            where = Where(inst.dir, file, line)
            if name in seen:
                raise _duplicate(f"`{address}`", seen[name], (file, line), inst.dir)
            seen[name] = (file, line)
            for meta in ("count", "for_each"):
                if meta in body:
                    raise unsupported(
                        f'"{meta}" on {address} isn\'t supported yet. '
                        f"Write each copy out as its own module block.",
                        where, address,
                    )
            try:
                source = evaluate(body.get("source"), _EMPTY) if "source" in body else None
            except Unsupported:
                source = None
            if not isinstance(source, str):
                raise unsupported(f"`{address}` needs a `source` written out as plain text.", where, address)
            try:
                dir_ = resolve_source(inst.dir, source, address=address)
            except HclError as e:
                raise _locate(e, where) from None
            if dir_ not in project.modules:
                raise unsupported(
                    f"`{address}` has source \"{source}\", but there is no folder `{dir_ or '.'}` "
                    f"with Terraform files in your project.",
                    where, address,
                )
            if dir_ in stack:
                loop = stack[stack.index(dir_):]
                through = [d for d in loop[1:]]
                chain = f"{_display(dir_)} calls itself" + (
                    " through " + ", ".join(through) if through else ""
                )
                raise unsupported(f"Modules call each other in a loop: {chain}.", where, address)
            child = _Instance(dir_, project, inst, name, body, file, {}, files)
            inst.children[name] = child
            allowed = {"__is_block__", "count", "for_each", *_MODULE_ARGS_IGNORED, *child.variables}
            for arg in body:
                if arg not in allowed:
                    raise unsupported(
                        f"`{address}` sets `{arg}`, but {_display(dir_)} has no variable called `{arg}`.",
                        where, address,
                    )
            _build_children(child, project, files, stack + [dir_])


def _read_instance(
    inst: _Instance,
    project: Project,
    files: dict[str, str],
    pending: list,
    ignored: list[str],
    spans: dict[str, tuple[str, int, int]],
) -> None:
    first_seen: dict[str, tuple[str, int | None]] = {}
    for file, entry in _blocks(inst.docs, "resource"):
        for type_key, by_name in entry.items():
            if type_key == "__is_block__":
                continue
            type_ = _unquote(type_key)
            for name_key, body in by_name.items():
                if name_key == "__is_block__":
                    continue
                name = _unquote(name_key)
                local_address = f"{type_}.{name}"
                address = inst.prefix + local_address
                span = project.spans.get(file, {}).get(local_address)
                prior = first_seen.get(address)
                nth = 1 if prior and prior[0] == file else 0
                line = _decl_line(files, file, "resource", (type_, name), nth) or (span[0] if span else None)
                where = Where(inst.dir, file, line)
                if prior:
                    raise _duplicate(f"`{address}`", prior, (file, line), inst.dir)
                first_seen[address] = (file, line)
                if not screen_resource(type_, body, address, where):
                    ignored.append(address)
                    continue
                n = inst.count_of(type_, name)
                copies = [(address, name, inst)] if n is None else [
                    (f"{address}[{i}]", f"{name}[{i}]", _CopyScope(inst, i)) for i in range(n)
                ]
                for copy_address, copy_name, scope in copies:
                    try:
                        values, refs = _convert_resource(
                            type_, body, copy_address, where, lambda raw, _s=scope: evaluate(raw, _s)
                        )
                    except HclError as e:
                        raise _locate(e, where) from None
                    if span:
                        spans[copy_address] = (file, span[0], span[1])
                    pending.append((inst, copy_address, type_, copy_name, values, refs, where))

    for child in inst.children.values():
        _read_instance(child, project, files, pending, ignored, spans)

