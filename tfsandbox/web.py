"""The one function the browser page calls (through Pyodide).

    run(files_json, extra_probes_json) -> JSON string

It always returns JSON and never raises, so the page has exactly one shape
to handle:

    {"ok": true,  "scene": {...}}                       -- see scene.py
    {"ok": false, "error": {"kind", "message", "line", "address", "file"}}

`kind` is "parse" or "unsupported" (from the HCL adapter), "empty" (no
instances to draw) or "internal" (anything else).
"""

from __future__ import annotations

import json

from .hcl import HclError
from .unfold import model_from_files
from .scene import build_scene


def _error(
    kind: str, message: str, line: int | None = None, address: str | None = None, file: str | None = None
) -> str:
    return json.dumps(
        {"ok": False, "error": {"kind": kind, "message": message, "line": line, "address": address, "file": file}}
    )


def run(files_json: str, extra_probes_json: str = "[]") -> str:
    try:
        extra_probes = json.loads(extra_probes_json or "[]")
        if not isinstance(extra_probes, list):
            raise ValueError("extra probes must be a JSON list")
        files = json.loads(files_json)
        if not isinstance(files, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in files.items()):
            raise ValueError("files must be a JSON object of path to text")
        result = model_from_files(files)
        if not result.model.of_type("aws_instance"):
            return _error("empty", "No servers yet. Add an aws_instance to see its connections.")
        scene = build_scene(result, extra_probes)
        return json.dumps({"ok": True, "scene": scene})
    except HclError as e:
        return _error(e.kind, e.message, e.line, e.address, e.file)
    except Exception as e:  # never let an exception escape into the page
        return _error("internal", str(e) or type(e).__name__)
