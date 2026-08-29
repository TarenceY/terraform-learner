"""`tfsandbox watch` -- re-run the reachability check every time a *.tf file
is saved.

Two things this has to get right:

* Debounce. Editors fire several filesystem events per save (a temp file,
  a rename, the real write), so raw filesystem events would re-plan several
  times per keystroke of "save". Every event resets a 400ms timer; only the
  last one in a burst actually triggers a re-check.
* Never blank the screen. A config is often syntactically broken for a few
  seconds mid-edit -- that's normal, not a crisis. When a save leaves the
  HCL broken, the last good trace stays on screen with a one-line warning
  banner appended, instead of the screen going empty or showing a raw
  Terraform error where the trace used to be.
"""

from __future__ import annotations

import os
import sys
import threading
import time
from pathlib import Path
from typing import TextIO

from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

from . import report, runner
from .model import from_plan_dict
from .reach import to_internet

DEBOUNCE_SECONDS = 0.4

# Names/parts that never warrant a re-check even though they can appear
# inside (or right next to) a watched config directory.
_IGNORED_DIR_PARTS = {".terraform"}


def _is_ignored(path: Path) -> bool:
    if any(part in _IGNORED_DIR_PARTS for part in path.parts):
        return True
    name = path.name
    if "tfstate" in name:
        return True
    if name == "tf.plan":
        return True
    return False


class _DebouncedHandler(FileSystemEventHandler):
    """Coalesces a burst of filesystem events into one call to `on_change`,
    fired `DEBOUNCE_SECONDS` after the *last* event in the burst."""

    def __init__(self, on_change) -> None:
        self._on_change = on_change
        self._timer: threading.Timer | None = None
        self._lock = threading.Lock()

    def on_any_event(self, event) -> None:
        if event.is_directory:
            return
        src = Path(event.src_path)
        if src.suffix != ".tf":
            return
        if _is_ignored(src):
            return

        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
            self._timer = threading.Timer(DEBOUNCE_SECONDS, self._on_change)
            self._timer.daemon = True
            self._timer.start()

    def stop(self) -> None:
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()


def _clear_screen() -> None:
    if os.name == "nt":
        os.system("cls")
    else:
        sys.stdout.write("\033[2J\033[H")


def _colorize(text: str, code: str, *, stream: TextIO) -> str:
    if not getattr(stream, "isatty", lambda: False)():
        return text
    return f"\033[{code}m{text}\033[0m"


def _amber_banner(message: str, *, stream: TextIO) -> str:
    return _colorize(f"  [!] {message}", "33", stream=stream)


def _first_line(text: str) -> str:
    """The most useful single line to put on the banner.

    `TerraformCommandError` messages start with a generic "terraform plan
    failed:" wrapper line, with Terraform's actual diagnostic (e.g. "Error:
    Unclosed configuration block") on the next one -- skip the wrapper so
    the banner says something a person can act on.
    """
    lines = [line for line in text.strip().splitlines() if line.strip()]
    if not lines:
        return "unknown error"
    if lines[0].rstrip().endswith("failed:") and len(lines) > 1:
        return lines[1].strip()
    return lines[0]


def _trace_once(config_dir: Path, port: int) -> tuple[str, bool]:
    """Run the full check-and-render pipeline once. Never raises: any
    failure becomes `(message, False)` so the caller can decide whether to
    keep the previous good screen up rather than show nothing."""
    try:
        plan = runner.plan_json(config_dir)
        model = from_plan_dict(plan)
        instances = sorted(model.of_type("aws_instance"), key=lambda r: r.address)
        if not instances:
            return f"No aws_instance resources found in {config_dir}", True

        verdicts = [
            (report.instance_label(model, instance.address), to_internet(model, instance, port=port))
            for instance in instances
        ]
        return report.render_check(model, verdicts, verbose=True), True
    except (
        runner.DataSourceCredentialsError,
        runner.TerraformValidationError,
        runner.TerraformCommandError,
        runner.TerraformNotFoundError,
        ValueError,
    ) as exc:
        return str(exc), False


def run(config_dir: str | Path, *, port: int = 443, stream: TextIO = sys.stdout) -> None:
    """Watch config_dir and re-trace on every debounced save. Blocks until
    interrupted with Ctrl+C."""
    config_dir = Path(config_dir)
    state = {"last_good_text": None}

    def refresh() -> None:
        text, ok = _trace_once(config_dir, port)
        timestamp = time.strftime("%H:%M:%S")

        if ok:
            state["last_good_text"] = text

        _clear_screen()
        print(f"tfsandbox watch -- {config_dir}  (last check {timestamp})\n", file=stream)

        if ok:
            print(text, file=stream)
        elif state["last_good_text"] is not None:
            # The save broke the config, but there's a good trace to fall
            # back to -- show it, plus a banner, and nothing is ever blank.
            print(state["last_good_text"], file=stream)
            print(file=stream)
            print(_amber_banner(f"config broken, showing last good trace -- {_first_line(text)}", stream=stream), file=stream)
        else:
            # No good trace has ever been captured yet -- the best available
            # "not blank" screen is the error itself.
            print(_amber_banner(f"config broken -- {_first_line(text)}", stream=stream), file=stream)
            print(file=stream)
            print(text, file=stream)

        stream.flush()

    handler = _DebouncedHandler(refresh)
    observer = Observer()
    observer.schedule(handler, str(config_dir), recursive=True)
    observer.start()

    try:
        refresh()
        print("\nWatching for changes -- Ctrl+C to stop.", file=stream)
        stream.flush()
        while True:
            time.sleep(0.2)
    except KeyboardInterrupt:
        pass
    finally:
        handler.stop()
        observer.stop()
        observer.join()
