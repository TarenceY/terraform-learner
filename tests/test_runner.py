"""Tests for the parts of runner.py that don't need a Terraform binary: the
data-source pre-scan regex and Terraform-location logic. Actually shelling
out to Terraform is exercised manually (see examples/broken-net's committed
fixture, which is how it was generated) but never from the test suite --
pytest must stay green with Terraform uninstalled.
"""

from pathlib import Path

import pytest

from tfsandbox import runner


def test_check_for_data_sources_detects_a_data_block(tmp_path):
    (tmp_path / "main.tf").write_text('data "aws_ami" "x" {\n  most_recent = true\n}\n')
    hits = runner.check_for_data_sources(tmp_path)
    assert [p.name for p in hits] == ["main.tf"]


def test_check_for_data_sources_ignores_resource_blocks(tmp_path):
    (tmp_path / "main.tf").write_text('resource "aws_vpc" "main" {\n  cidr_block = "10.0.0.0/16"\n}\n')
    assert runner.check_for_data_sources(tmp_path) == []


def test_check_for_data_sources_matches_indented_blocks(tmp_path):
    (tmp_path / "main.tf").write_text('  data "aws_ami" "x" {}\n')
    assert len(runner.check_for_data_sources(tmp_path)) == 1


def test_check_for_data_sources_does_not_match_a_variable_named_data(tmp_path):
    (tmp_path / "main.tf").write_text('variable "database_name" {\n  default = "x"\n}\n')
    assert runner.check_for_data_sources(tmp_path) == []


def test_check_for_data_sources_scans_every_tf_file(tmp_path):
    (tmp_path / "main.tf").write_text('resource "aws_vpc" "main" {}\n')
    (tmp_path / "extra.tf").write_text('data "aws_ami" "x" {}\n')
    hits = runner.check_for_data_sources(tmp_path)
    assert [p.name for p in hits] == ["extra.tf"]


def test_find_terraform_honours_the_env_var_override(tmp_path, monkeypatch):
    fake_binary = tmp_path / "terraform.exe"
    fake_binary.write_text("not a real binary, just needs to exist")
    monkeypatch.setenv("TFSANDBOX_TERRAFORM", str(fake_binary))

    assert runner.find_terraform() == fake_binary


def test_find_terraform_rejects_a_nonexistent_override(monkeypatch):
    monkeypatch.setenv("TFSANDBOX_TERRAFORM", "Z:\\nowhere\\terraform.exe")
    with pytest.raises(runner.TerraformNotFoundError):
        runner.find_terraform()


def test_find_terraform_falls_back_to_path(monkeypatch, tmp_path):
    monkeypatch.delenv("TFSANDBOX_TERRAFORM", raising=False)
    fake_on_path = tmp_path / "terraform"
    fake_on_path.write_text("not a real binary")
    monkeypatch.setattr(runner.shutil, "which", lambda name: str(fake_on_path))

    assert runner.find_terraform() == fake_on_path


def test_find_terraform_raises_actionable_error_when_nothing_is_available(monkeypatch):
    # This is the scenario the "pytest must pass without Terraform" acceptance
    # criterion is really about: no env var, nothing on PATH.
    monkeypatch.delenv("TFSANDBOX_TERRAFORM", raising=False)
    monkeypatch.setattr(runner.shutil, "which", lambda name: None)

    with pytest.raises(runner.TerraformNotFoundError) as excinfo:
        runner.find_terraform()

    message = str(excinfo.value)
    assert "TFSANDBOX_TERRAFORM" in message
    assert "PATH" in message or "install" in message.lower()


def test_data_source_explanation_does_not_look_like_a_stack_trace():
    # Guards the "friendly explanation, not a raw 401" acceptance criterion
    # at the message-content level.
    assert "Traceback" not in runner.DATA_SOURCE_EXPLANATION
    assert "credentials" in runner.DATA_SOURCE_EXPLANATION.lower()
