"""Runs Terraform and turns its output into plain dicts.

Every subprocess this module starts goes through `safety.guard_subcommand()`
first and `safety.build_terraform_env()` for its environment -- there is no
path here that can reach `apply` or `destroy`, or that can see a real AWS
credential.

Terraform itself is never bundled or hardcoded: `find_terraform()` looks
for `TFSANDBOX_TERRAFORM` first, then PATH, then raises a clear, actionable
error. Tests never exercise this module's subprocess calls -- they load the
committed fixture in tests/fixtures/ directly through model.load_plan().
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

from . import safety

# Matches a top-level `data "..."` block, allowing for leading indentation.
# Deliberately does not try to parse HCL properly -- this is a cheap,
# fast pre-scan, not a validator.
_DATA_SOURCE_RE = re.compile(r'^\s*data\s+"', re.MULTILINE)

DATA_SOURCE_EXPLANATION = (
    "This configuration reads from a `data` source, which Terraform "
    "resolves by calling out to AWS *during planning* -- unlike `resource` "
    "blocks, which stay purely local until you `apply`. That means it needs "
    "real AWS credentials, and this sandbox deliberately never holds any.\n"
    "\n"
    "Remove the data block, or replace its result with a hardcoded value, "
    "to keep this configuration plannable offline."
)

DEFAULT_TIMEOUT_SECONDS = 120


class TerraformNotFoundError(RuntimeError):
    """No usable Terraform binary could be located."""


class TerraformCommandError(RuntimeError):
    """A Terraform invocation exited non-zero."""

    def __init__(self, subcommand: str, returncode: int, stdout: str, stderr: str) -> None:
        self.subcommand = subcommand
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr
        message = stderr.strip() or stdout.strip() or f"terraform {subcommand} exited {returncode}"
        super().__init__(f"terraform {subcommand} failed:\n{message}")


class TerraformValidationError(RuntimeError):
    """`terraform validate` reported the configuration is invalid -- most
    often a syntax error, e.g. from an HCL file mid-edit."""

    def __init__(self, diagnostics: list[dict[str, Any]]) -> None:
        self.diagnostics = diagnostics
        summaries = [d.get("summary", "unknown error") for d in diagnostics] or ["invalid configuration"]
        super().__init__("; ".join(summaries))


class DataSourceCredentialsError(RuntimeError):
    """Raised by the data-source pre-scan before Terraform is even invoked."""


def find_terraform() -> Path:
    """Locate a Terraform binary without ever hardcoding a machine-specific
    path: (1) TFSANDBOX_TERRAFORM env var, (2) PATH, (3) a clear error."""
    override = os.environ.get("TFSANDBOX_TERRAFORM")
    if override:
        candidate = Path(override)
        if candidate.is_file():
            return candidate
        raise TerraformNotFoundError(
            f"TFSANDBOX_TERRAFORM is set to {override!r}, but that file doesn't exist."
        )

    found = shutil.which("terraform")
    if found:
        return Path(found)

    raise TerraformNotFoundError(
        "Could not find a Terraform binary.\n"
        "Install it (e.g. `winget install Hashicorp.Terraform`) so `terraform` "
        "is on PATH, or point the TFSANDBOX_TERRAFORM environment variable at "
        "a terraform executable."
    )


def check_for_data_sources(config_dir: str | Path) -> list[Path]:
    """Return every *.tf file in config_dir containing a top-level `data`
    block. Run before planning -- data sources need live AWS credentials
    to resolve, and this sandbox would rather explain that than let the
    user hit a raw AuthFailure/401 from the AWS API."""
    config_dir = Path(config_dir)
    hits = []
    for tf_file in sorted(config_dir.glob("*.tf")):
        text = tf_file.read_text(encoding="utf-8", errors="replace")
        if _DATA_SOURCE_RE.search(text):
            hits.append(tf_file)
    return hits


def _run(args: list[str], *, cwd: Path, env: dict[str, str], timeout: int = DEFAULT_TIMEOUT_SECONDS) -> subprocess.CompletedProcess:
    """The single choke point every Terraform subprocess passes through.
    `args[0]` is always guarded against the subcommand allowlist first."""
    safety.guard_subcommand(args[0])
    terraform = find_terraform()
    return subprocess.run(
        [str(terraform), *args],
        cwd=str(cwd),
        env=env,
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def _already_initialized(config_dir: Path) -> bool:
    """Best-effort check for "has `init` already populated this config's
    TF_DATA_DIR". Skipping a redundant `init` matters a lot in practice --
    an uncached one re-verifies/re-copies the provider plugin (~686 MB for
    the AWS provider) into that data dir, and `watch.py` calls `plan_json`
    (which calls this) again on every single debounced save.
    """
    data_dir = safety.data_dir_for(config_dir)
    try:
        return any(data_dir.iterdir())
    except FileNotFoundError:
        return False


def ensure_init(config_dir: str | Path, *, force: bool = False) -> None:
    """Run `terraform init` for config_dir, unless its TF_DATA_DIR already
    looks populated from a previous run. Pass force=True to always re-run
    it (e.g. after changing which providers/modules a config needs)."""
    config_dir = Path(config_dir)
    if not force and _already_initialized(config_dir):
        return
    env = safety.build_terraform_env(config_dir)
    result = _run(["init", "-input=false", "-no-color"], cwd=config_dir, env=env)
    if result.returncode != 0:
        raise TerraformCommandError("init", result.returncode, result.stdout, result.stderr)


def validate(config_dir: str | Path) -> dict[str, Any]:
    """Run `terraform validate -json` and return the parsed result. Faster
    than a full plan for catching syntax/type errors -- exactly the check
    `watch.py` leans on to detect HCL that's mid-edit and currently broken.
    """
    config_dir = Path(config_dir)
    ensure_init(config_dir)
    env = safety.build_terraform_env(config_dir)
    result = _run(["validate", "-no-color", "-json"], cwd=config_dir, env=env)
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError:
        return {
            "valid": result.returncode == 0,
            "diagnostics": [],
            "raw_stdout": result.stdout,
            "raw_stderr": result.stderr,
        }


def plan_json(config_dir: str | Path) -> dict[str, Any]:
    """Run the full plan pipeline for config_dir and return the parsed
    `terraform show -json` output: `init` (if needed) -> data-source
    pre-scan -> `plan` to a scratch file -> `show -json` -> parse -> delete
    the scratch file.

    This deliberately does *not* run a separate `validate` pass first.
    Every Terraform invocation that touches a provider (`validate` or
    `plan`) pays a real subprocess-spawn cost for that provider plugin --
    running both back to back roughly doubles that tax for every single
    check, which `watch.py` cannot afford to pay on every debounced save.
    `plan` reports broken HCL exactly as clearly as `validate` would (same
    underlying diagnostics engine), so a failed `plan` alone is enough to
    raise a `TerraformCommandError` with Terraform's own explanation.
    `validate()` is still available standalone for callers who want it.
    """
    config_dir = Path(config_dir)

    data_source_hits = check_for_data_sources(config_dir)
    if data_source_hits:
        names = ", ".join(f.name for f in data_source_hits)
        raise DataSourceCredentialsError(f"{DATA_SOURCE_EXPLANATION}\n\nFound in: {names}")

    ensure_init(config_dir)

    env = safety.build_terraform_env(config_dir)
    plan_path = config_dir / "tf.plan"
    try:
        plan_result = _run(
            ["plan", "-input=false", "-no-color", f"-out={plan_path.name}"],
            cwd=config_dir,
            env=env,
        )
        if plan_result.returncode != 0:
            raise TerraformCommandError("plan", plan_result.returncode, plan_result.stdout, plan_result.stderr)

        show_result = _run(
            ["show", "-no-color", "-json", plan_path.name],
            cwd=config_dir,
            env=env,
        )
        if show_result.returncode != 0:
            raise TerraformCommandError("show", show_result.returncode, show_result.stdout, show_result.stderr)

        return json.loads(show_result.stdout)
    finally:
        # This is scratch output, not a state file -- never left behind for
        # OneDrive to sync or the next run to trip over.
        plan_path.unlink(missing_ok=True)
