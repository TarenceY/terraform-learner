"""The one function the browser page calls (through Pyodide).

    run(files_json, extra_probes_json, goals_json) -> JSON string

It always returns JSON and never raises, so the page has exactly one shape
to handle:

    {"ok": true,  "scene": {...}}                       -- see scene.py
                                                        (and "goals": [...] when
                                                        goals were given: challenge.py)
    {"ok": false, "error": {"kind", "message", "line", "address", "file"}}

`kind` is "parse" or "unsupported" (from the HCL adapter), "empty" (no
VPC, subnet or server to draw) or "internal" (anything else).
"""

from __future__ import annotations

import json

from .challenge import check_goals, goal_probes
from .hcl import HclError
from .unfold import model_from_files
from .scene import build_scene


# Any one of these is enough for a map. With no servers there are no
# connections, and the page says so.
_DRAWN = ("aws_vpc", "aws_subnet", "aws_instance")


def _error(
    kind: str, message: str, line: int | None = None, address: str | None = None, file: str | None = None
) -> str:
    return json.dumps(
        {"ok": False, "error": {"kind": kind, "message": message, "line": line, "address": address, "file": file}}
    )


def run(files_json: str, extra_probes_json: str = "[]", goals_json: str = "[]") -> str:
    try:
        extra_probes = json.loads(extra_probes_json or "[]")
        if not isinstance(extra_probes, list):
            raise ValueError("extra probes must be a JSON list")
        files = json.loads(files_json)
        if not isinstance(files, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in files.items()):
            raise ValueError("files must be a JSON object of path to text")
        result = model_from_files(files)
        if not any(result.model.of_type(t) for t in _DRAWN):
            return _error("empty", "Nothing to draw yet. Add a VPC (town) to start your map.")
        goals = json.loads(goals_json or "[]")
        out = {"ok": True, "scene": build_scene(result, goal_probes(goals) + extra_probes)}
        if goals:
            out["goals"] = check_goals(result.model, goals)
        return json.dumps(out)
    except HclError as e:
        return _error(e.kind, e.message, e.line, e.address, e.file)
    except Exception as e:  # never let an exception escape into the page
        return _error("internal", str(e) or type(e).__name__)
