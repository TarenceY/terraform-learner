"""Orchestrates the gate chain from gates.py into a single question:

    can this EC2 instance reach the internet, on this port?

Week 2 adds `between(model, src, dst, port)` for server-to-server
reachability here; week 1 only answers the internet-egress question.
"""

from __future__ import annotations

from . import gates
from .gates import Gate, Verdict
from .model import Model, Resource

DEFAULT_PORT = 443


def to_internet(
    model: Model,
    instance: Resource | str,
    port: int = DEFAULT_PORT,
    protocol: str = "tcp",
) -> Verdict:
    """Walk gates 1-6 for one instance's route to 0.0.0.0/0.

    `instance` may be a Resource or a resource address string, for
    convenience at the call site (`to_internet(model, "aws_instance.web")`).
    Gates evaluate in order and stop at the first failure -- the returned
    Verdict holds only the gates actually reached.
    """
    resolved = model.get(instance) if isinstance(instance, str) else instance
    if resolved is None:
        raise ValueError(f"no such resource in this plan: {instance!r}")

    verdict = Verdict(source=resolved.address, destination=gates.INTERNET, port=port, protocol=protocol)

    gate, subnet = gates.gate_subnet(model, resolved)
    verdict.gates.append(gate)
    if not gate.passed:
        return verdict

    gate, route_table = gates.gate_route_table(model, subnet)
    verdict.gates.append(gate)
    if not gate.passed:
        return verdict

    gate, _default_route = gates.gate_default_route(model, route_table)
    verdict.gates.append(gate)
    if not gate.passed:
        return verdict

    gate, _gateway_kind = gates.gate_gateway(model, route_table)
    verdict.gates.append(gate)
    if not gate.passed:
        return verdict

    gate = gates.gate_security_group(model, resolved, port, protocol)
    verdict.gates.append(gate)
    if not gate.passed:
        return verdict

    gate = gates.gate_nacl(model, subnet, port, protocol)
    verdict.gates.append(gate)
    return verdict


def between(
    model: Model,
    src: str,
    dst: str,
    port: int,
    protocol: str = "tcp",
) -> Verdict:
    """Can `src` reach `dst` on this port -- server to server, not to the
    internet. Week 2: implement this. See the project plan's "Week 2"
    section for the semantics to encode."""
    raise NotImplementedError("Week 2: implement server-to-server reachability")
