"""The one function the browser page calls (through Pyodide).

    run(terraform_text, extra_probes_json) -> JSON string

It always returns JSON and never raises, so the page has exactly one shape
to handle:

    {"ok": true,  "scene": {...}}                       -- see scene.py
    {"ok": false, "error": {"kind", "message", "line", "address"}}

`kind` is "parse" or "unsupported" (from the HCL adapter), "empty" (no
instances to draw) or "internal" (anything else).
"""

from __future__ import annotations

import json

from .hcl import HclError, model_from_hcl
from .scene import build_scene


def _error(kind: str, message: str, line: int | None = None, address: str | None = None) -> str:
    return json.dumps(
        {"ok": False, "error": {"kind": kind, "message": message, "line": line, "address": address}}
    )


def run(text: str, extra_probes_json: str = "[]") -> str:
    try:
        extra_probes = json.loads(extra_probes_json or "[]")
        if not isinstance(extra_probes, list):
            raise ValueError("extra probes must be a JSON list")
        result = model_from_hcl(text)
        if not result.model.of_type("aws_instance"):
            return _error("empty", "No buildings yet: add an aws_instance to see buildings and cars.")
        scene = build_scene(result, extra_probes)
        return json.dumps({"ok": True, "scene": scene})
    except HclError as e:
        return _error(e.kind, e.message, e.line, e.address)
    except Exception as e:  # never let an exception escape into the page
        return _error("internal", str(e) or type(e).__name__)
