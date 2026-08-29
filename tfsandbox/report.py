"""Terminal rendering for reachability verdicts.

Terminal output only -- no web server, no HTML, no graph layout. Week 1 is
about getting the networking logic right; the face comes in week 5.
"""

from __future__ import annotations

from .gates import Verdict
from .model import Model

# Width of the instance-name column in the one-line summary, e.g.:
#   web    REACHABLE
#   batch  BLOCKED at gate 5 (egress too narrow)
NAME_COLUMN_WIDTH = 7


def instance_label(model: Model, address: str) -> str:
    """A short human name for a resource: its Name tag if it has one,
    otherwise its address's own name segment."""
    resource = model.get(address)
    if resource is None:
        return address
    tags = resource.values.get("tags")
    if isinstance(tags, dict) and tags.get("Name"):
        return str(tags["Name"])
    return resource.name


def summary_line(verdict: Verdict, label: str) -> str:
    """The one-line-per-instance form:
    `  web    REACHABLE` / `  app    BLOCKED at gate 3 (no 0.0.0.0/0 route)`
    """
    if verdict.reachable:
        status = "REACHABLE"
    else:
        gate = verdict.blocked_at
        if gate is None:
            status = "BLOCKED"
        else:
            gate_no = verdict.gates.index(gate) + 1
            status = f"BLOCKED at gate {gate_no} ({gate.detail})"
    return f"  {label:<{NAME_COLUMN_WIDTH}}{status}"


def trace_lines(verdict: Verdict, label: str) -> list[str]:
    """The full [ok]/[FAIL] gate-by-gate trace for one verdict."""
    header = f"  {label.upper()}  {verdict.source} -> {verdict.destination}:{verdict.port}/{verdict.protocol}"
    lines = [header]
    for i, gate in enumerate(verdict.gates, start=1):
        mark = "[ok]  " if gate.passed else "[FAIL]"
        lines.append(f"      {mark} gate {i} {gate.name:<16} {gate.detail}")
        if not gate.passed and gate.fix:
            lines.append(f"             fix: {gate.fix}")
    return lines


def render_check(
    model: Model,
    verdicts: list[tuple[str, Verdict]],
    *,
    verbose: bool = False,
) -> str:
    """Render the output of `tfsandbox check`: one summary line per
    instance, plus (with verbose=True) the full gate-by-gate trace for each.
    """
    lines: list[str] = [summary_line(verdict, label) for label, verdict in verdicts]

    if verbose:
        lines.append("")
        for label, verdict in verdicts:
            lines.extend(trace_lines(verdict, label))
            lines.append("")

    return "\n".join(lines).rstrip("\n")
