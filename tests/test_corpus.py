"""Score CloudVane against the beginner corpus in tests/corpus/.

Each folder is one snippet. A snippet "goes through" when the engine builds a
model from it without an HclError. Anything else the engine raises is a bug and
fails the suite, never a score. SCORE.md is the committed scoreboard;
passing.txt is the ratchet (names that must keep going through).
"""

from __future__ import annotations

import os
from collections import Counter
from pathlib import Path

import pytest

from tfsandbox.hcl import HclError
from tfsandbox.unfold import model_from_files

CORPUS = Path(__file__).parent / "corpus"
SCORE = CORPUS / "SCORE.md"
PASSING = CORPUS / "passing.txt"


def snippet_folders() -> list[Path]:
    return sorted(p for p in CORPUS.iterdir() if p.is_dir())


def snippet_files(folder: Path) -> dict[str, str]:
    paths = [p for p in folder.rglob("*") if p.is_file() and p.suffix in (".tf", ".tfvars")]
    return {p.relative_to(folder).as_posix(): p.read_text() for p in sorted(paths)}


def blocker_kind(err: HclError) -> str:
    msg = err.message
    if err.kind == "parse":
        return "parse"
    if '"data" block' in msg or "data source" in msg:
        return "data"
    if "aws_route " in msg:
        return "aws_route"
    if "isn't declared" in msg:
        return "undeclared"
    if '"count"' in msg:
        return "count"
    if '"for_each"' in msg:
        return "for_each"
    if '"dynamic"' in msg:
        return "dynamic"
    if "conditional" in msg:
        return "conditional"
    if "the function" in msg:
        return "function"
    if "Registry" in msg or "can't download" in msg:
        return "remote module"
    return "other"


def _attempt(folder: Path):
    """The HclResult, or the HclError. Any other exception is an engine crash."""
    try:
        return model_from_files(snippet_files(folder))
    except HclError as err:
        return err
    except Exception as exc:  # noqa: BLE001 - a crash must name its snippet
        pytest.fail(f"engine crashed on corpus snippet {folder.name}: {type(exc).__name__}: {exc}")


def score_snippet(folder: Path) -> tuple[bool, str]:
    """(went through, the line for SCORE.md)."""
    out = _attempt(folder)
    if isinstance(out, HclError):
        where = f" ({out.file} line {out.line})" if out.file and out.line else ""
        return False, f"refused{where}: {' '.join(out.message.split())}"
    if not out.model.of_type("aws_instance"):
        return True, "goes through (no servers to draw)"
    return True, "goes through"


def _blocker(folder: Path) -> str | None:
    out = _attempt(folder)
    return blocker_kind(out) if isinstance(out, HclError) else None


def render_score() -> str:
    folders = snippet_folders()
    scored = {f.name: score_snippet(f) for f in folders}
    passed = sum(1 for ok, _ in scored.values() if ok)
    blockers = Counter(b for f in folders if (b := _blocker(f)))
    lines = ["# Corpus score", "", f"**{passed} / {len(folders)} go through**", ""]
    lines += ["| Blocker | Snippets |", "|---|---|"]
    for name, n in sorted(blockers.items(), key=lambda kv: (-kv[1], kv[0])):
        lines.append(f"| {name} | {n} |")
    lines += ["", "| Snippet | Result |", "|---|---|"]
    for name in sorted(scored):
        lines.append(f"| {name} | {scored[name][1].replace('|', chr(92) + '|')} |")
    return "\n".join(lines) + "\n"


def _passing_names() -> list[str]:
    return [n for n in PASSING.read_text().split() if n]


def test_every_snippet_has_a_source():
    for folder in snippet_folders():
        assert (folder / "SOURCE.md").is_file(), f"{folder.name} has no SOURCE.md"
        assert snippet_files(folder), f"{folder.name} has no .tf file"
        assert any(n.endswith(".tf") for n in snippet_files(folder)), f"{folder.name} has no .tf file"


def test_engine_never_crashes_on_corpus():
    for folder in snippet_folders():
        _attempt(folder)  # fails, naming the folder, on anything but HclError


def check_passing(name: str) -> None:
    folder = CORPUS / name
    assert folder.is_dir(), f"{name} is in passing.txt but tests/corpus/{name} doesn't exist"
    assert snippet_files(folder), f"{name} is in passing.txt but has no .tf or .tfvars files"
    ok, line = score_snippet(folder)
    assert ok, f"{name} used to go through and now {line}"


def test_passing_snippets_still_pass():
    for name in _passing_names():
        check_passing(name)


def test_passing_guard_rejects_missing_snippet(tmp_path):
    with pytest.raises(AssertionError, match="doesn't exist"):
        check_passing("no-such-snippet")


def test_new_passes_are_recorded():
    recorded = set(_passing_names())
    for folder in snippet_folders():
        if score_snippet(folder)[0]:
            assert folder.name in recorded, f"add {folder.name} to tests/corpus/passing.txt"


def test_score_is_current():
    text = render_score()
    if os.environ.get("UPDATE_CORPUS") == "1":
        SCORE.write_text(text)
        return
    assert SCORE.read_text() == text, "SCORE.md is stale: run UPDATE_CORPUS=1 python -m pytest tests/test_corpus.py"


@pytest.mark.parametrize(
    "kind, message, expected",
    [
        ("parse", "Unexpected token", "parse"),
        ("unsupported", '"data" blocks (data.aws_ami.ubuntu) aren\'t supported yet.', "data"),
        ("unsupported", "data source data.aws_ami.x has no value", "data"),
        ("unsupported", "aws_route resources aren't supported yet.", "aws_route"),
        ("unsupported", '"count" on aws_instance.web', "count"),
        ("unsupported", '"for_each" on aws_instance.web', "for_each"),
        ("unsupported", '"dynamic" blocks', "dynamic"),
        ("unsupported", "a conditional expression", "conditional"),
        ("unsupported", "the function lookup() isn't supported", "function"),
        ("unsupported", "module source from the Terraform Registry", "remote module"),
        ("unsupported", "can't download git::https://x", "remote module"),
        ("unsupported", "something else entirely", "other"),
        ("parse", '"data" block', "parse"),
    ],
)
def test_blocker_kind(kind, message, expected):
    assert blocker_kind(HclError(kind, message)) == expected
