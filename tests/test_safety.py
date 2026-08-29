"""safety.py is the structural guardrail: apply/destroy must be unreachable,
and no AWS credential ever survives into a Terraform subprocess. None of
this touches the network or a real Terraform binary, so it runs anywhere.
"""

import os

import pytest

from tfsandbox import safety


def test_guard_subcommand_allows_the_documented_allowlist():
    for cmd in ("init", "validate", "plan", "show", "version"):
        safety.guard_subcommand(cmd)  # must not raise


def test_guard_subcommand_rejects_apply():
    with pytest.raises(safety.DisallowedSubcommandError):
        safety.guard_subcommand("apply")


def test_guard_subcommand_rejects_destroy():
    with pytest.raises(safety.DisallowedSubcommandError):
        safety.guard_subcommand("destroy")


def test_guard_subcommand_rejects_nonsense():
    with pytest.raises(safety.DisallowedSubcommandError):
        safety.guard_subcommand("import")


def test_apply_and_destroy_are_not_in_the_allowlist():
    assert "apply" not in safety.ALLOWED_SUBCOMMANDS
    assert "destroy" not in safety.ALLOWED_SUBCOMMANDS
    assert safety.ALLOWED_SUBCOMMANDS == {"init", "validate", "plan", "show", "version"}


def test_scrubbed_env_contains_no_aws_access_key_id():
    base = dict(os.environ)
    base["AWS_ACCESS_KEY_ID"] = "AKIAFAKEFAKEFAKEFAKE"
    base["AWS_SECRET_ACCESS_KEY"] = "not-a-real-secret"
    base["AWS_SESSION_TOKEN"] = "not-a-real-token"
    base["AWS_PROFILE"] = "default"
    base["aws_access_key_id"] = "lowercase-should-also-go"

    env = safety.scrubbed_env(base)

    assert "AWS_ACCESS_KEY_ID" not in env
    assert "AWS_SECRET_ACCESS_KEY" not in env
    assert "AWS_SESSION_TOKEN" not in env
    assert "AWS_PROFILE" not in env
    assert "aws_access_key_id" not in env
    for key in env:
        assert key in ("AWS_SHARED_CREDENTIALS_FILE", "AWS_CONFIG_FILE") or not key.upper().startswith("AWS_")


def test_scrubbed_env_redirects_credentials_files_to_nonexistent_paths():
    env = safety.scrubbed_env(dict(os.environ))
    assert not os.path.exists(env["AWS_SHARED_CREDENTIALS_FILE"])
    assert not os.path.exists(env["AWS_CONFIG_FILE"])


def test_scrubbed_env_does_not_mutate_its_input():
    base = dict(os.environ)
    base["AWS_ACCESS_KEY_ID"] = "AKIAFAKEFAKEFAKEFAKE"
    snapshot = dict(base)

    safety.scrubbed_env(base)

    assert base == snapshot


def test_build_terraform_env_sets_data_dir_outside_onedrive(tmp_path):
    env = safety.build_terraform_env(tmp_path)
    data_dir = env["TF_DATA_DIR"]
    assert "OneDrive" not in data_dir
    assert os.path.isdir(data_dir)


def test_build_terraform_env_sets_shared_plugin_cache(tmp_path):
    env = safety.build_terraform_env(tmp_path)
    assert "OneDrive" not in env["TF_PLUGIN_CACHE_DIR"]
    assert os.path.isdir(env["TF_PLUGIN_CACHE_DIR"])


def test_data_dir_for_is_stable_and_unique_per_config(tmp_path):
    dir_a = tmp_path / "example-a"
    dir_b = tmp_path / "example-b"
    dir_a.mkdir()
    dir_b.mkdir()

    assert safety.data_dir_for(dir_a) == safety.data_dir_for(dir_a)
    assert safety.data_dir_for(dir_a) != safety.data_dir_for(dir_b)
