"""Structural safety rails -- not disciplinary ones.

`apply` and `destroy` are not merely "unused"; there is no code path in this
package that can build a subprocess argv containing either word.
`guard_subcommand()` is the single choke point every Terraform invocation in
`runner.py` passes through before a subprocess is ever started.

This module also keeps AWS credentials out of every Terraform invocation
(`scrubbed_env`) and keeps Terraform's working data outside OneDrive
(`data_dir_for`, `plugin_cache_dir`) -- each `.terraform/` is ~686 MB of
provider binaries, and OneDrive would otherwise try to sync every one of
them for every example.
"""

from __future__ import annotations

import os
from pathlib import Path

# The only Terraform subcommands this tool will ever run. `apply` and
# `destroy` are deliberately absent -- this is a read-only planning tool.
ALLOWED_SUBCOMMANDS = frozenset({"init", "validate", "plan", "show", "version"})

# Any environment variable starting with one of these prefixes is stripped
# by scrubbed_env(), regardless of casing.
_SENSITIVE_ENV_PREFIXES = ("AWS_",)

# These two variables get pointed at paths that cannot exist, rather than
# merely being deleted -- that neutralises a real ~/.aws/credentials or
# ~/.aws/config file for this subprocess even if the environment on the
# host machine still has AWS_PROFILE or similar set globally, and even for
# a Terraform config that forgot the provider's mock keys.
_REDIRECTED_ENV_VARS = ("AWS_SHARED_CREDENTIALS_FILE", "AWS_CONFIG_FILE")


class DisallowedSubcommandError(RuntimeError):
    """Raised when code tries to run a Terraform subcommand outside the allowlist."""


def guard_subcommand(subcommand: str) -> None:
    """Raise unless `subcommand` is one of ALLOWED_SUBCOMMANDS.

    Every function in runner.py that shells out to Terraform calls this
    first. It is the only place `apply`/`destroy` are mentioned by name in
    this codebase, and only ever to reject them.
    """
    if subcommand not in ALLOWED_SUBCOMMANDS:
        raise DisallowedSubcommandError(
            f"refusing to run `terraform {subcommand}` -- tfsandbox only ever "
            f"runs {sorted(ALLOWED_SUBCOMMANDS)}. This tool never applies or "
            f"destroys infrastructure, by design."
        )


def _local_appdata() -> Path:
    """%LOCALAPPDATA% on Windows, with a sane fallback elsewhere."""
    raw = os.environ.get("LOCALAPPDATA")
    if raw:
        return Path(raw)
    return Path.home() / "AppData" / "Local"


def tfsandbox_state_dir() -> Path:
    """Root directory for everything tfsandbox keeps outside the repo --
    always outside OneDrive, regardless of where the repo itself lives."""
    return _local_appdata() / "tfsandbox"


def plugin_cache_dir() -> Path:
    """Shared provider plugin cache. Every example downloads `hashicorp/aws`
    into this *one* place instead of once per example -- that's the
    difference between one provider download and five 686 MB ones."""
    path = tfsandbox_state_dir() / "plugin-cache"
    path.mkdir(parents=True, exist_ok=True)
    return path


def data_dir_for(config_dir: str | Path) -> Path:
    """A per-config TF_DATA_DIR, outside OneDrive.

    Terraform stores everything that would normally live in `<config>/.terraform`
    here instead -- provider install records, module manifests, etc. Keyed by
    the resolved absolute path of the config directory so two examples never
    collide, even if they share a directory name.
    """
    resolved = Path(config_dir).resolve()
    # A short hash keeps the directory name collision-proof; the readable
    # prefix keeps it debuggable when you're staring at %LOCALAPPDATA%.
    import hashlib

    digest = hashlib.sha1(str(resolved).encode("utf-8")).hexdigest()[:12]
    slug = f"{resolved.name}-{digest}"
    path = tfsandbox_state_dir() / "tfdata" / slug
    path.mkdir(parents=True, exist_ok=True)
    return path


def scrubbed_env(base_env: dict[str, str] | None = None) -> dict[str, str]:
    """A copy of the environment with every AWS_* variable removed, and the
    credentials/config file variables pointed at paths that don't exist.

    This never touches the real `~/.aws/credentials` or `~/.aws/config` on
    disk -- it only changes what *this* subprocess can see, so even a
    config missing the provider's mock keys has nothing real to reach for.
    """
    source = os.environ if base_env is None else base_env
    env = dict(source)

    for key in list(env):
        if key.upper().startswith(_SENSITIVE_ENV_PREFIXES):
            del env[key]

    unreachable_dir = tfsandbox_state_dir() / "no-such-aws-config"
    for var, filename in zip(_REDIRECTED_ENV_VARS, ("credentials", "config")):
        env[var] = str(unreachable_dir / filename)

    return env


def build_terraform_env(config_dir: str | Path, base_env: dict[str, str] | None = None) -> dict[str, str]:
    """The complete environment for a Terraform subprocess: AWS-scrubbed,
    with TF_DATA_DIR and TF_PLUGIN_CACHE_DIR both pointed outside OneDrive.

    `TF_PLUGIN_CACHE_DIR` is only set if not already present in the base
    environment, so a user who has set their own cache dir is respected.
    """
    env = scrubbed_env(base_env)
    env["TF_DATA_DIR"] = str(data_dir_for(config_dir))
    env.setdefault("TF_PLUGIN_CACHE_DIR", str(plugin_cache_dir()))
    env["TF_IN_AUTOMATION"] = "1"
    return env
