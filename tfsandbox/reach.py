"""Orchestrates the gate chain from gates.py into two questions:

    to_internet: can this EC2 instance reach the internet, on this port?
    between:     can this instance reach that one, on this port?
"""

from __future__ import annotations

from dataclasses import replace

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
    """Walk the gates for one instance's route to 0.0.0.0/0.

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

    gate, gateway_kind = gates.gate_gateway(model, route_table)
    verdict.gates.append(gate)
    if not gate.passed:
        return verdict

    if gateway_kind == "two-way":
        gate = gates.gate_public_address(model, resolved, subnet)
        verdict.gates.append(gate)
        if not gate.passed:
            return verdict

    if gateway_kind == "outbound-only":
        # The NAT gateway is a booth inside another subnet: that subnet needs
        # its own road out and a NACL that lets the trip through.
        nat_address = gates.default_route_target(model, route_table)
        nat = model.get(nat_address)
        if nat is None:
            verdict.gates.append(
                Gate(
                    "NAT subnet route",
                    False,
                    f"{nat_address} isn't in this plan",
                    fix=f"Fix the 0.0.0.0/0 route on {gates.table_name(route_table)}, or add {nat_address}.",
                    subject=gates.table_subject(route_table),
                )
            )
            return verdict
        gate = gates.gate_nat_subnet_route(model, nat)
        verdict.gates.append(gate)
        if not gate.passed:
            return verdict

        source_cidr = subnet.values.get("cidr_block") or None
        gate = gates.gate_nat_subnet_nacl(model, nat, source_cidr, port, protocol)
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
    src: Resource | str,
    dst: Resource | str,
    port: int,
    protocol: str = "tcp",
) -> Verdict:
    """Can `src` reach `dst` on this port -- server to server, inside AWS.

    Gates, in order, stopping at the first failure:

    1. Subnet                       -- src sits in a subnet
    2. Destination subnet           -- dst sits in a subnet
    3. Same VPC                     -- both subnets share a VPC (the local
                                       route then connects them; no
                                       route-table gates)
    4. Security group               -- a src egress rule allows the port to dst
    5. NACL                         -- src subnet's NACL: request out, reply in
    6. NACL (destination)           -- dst subnet's NACL: request in, reply out
    7. Security group (destination) -- a dst ingress rule allows it from src

    NACLs only filter traffic crossing a subnet boundary, so when both
    instances share a subnet gates 5 and 6 pass without checking rules.
    """
    resolved_src = model.get(src) if isinstance(src, str) else src
    resolved_dst = model.get(dst) if isinstance(dst, str) else dst
    if resolved_src is None:
        raise ValueError(f"no such resource in this plan: {src!r}")
    if resolved_dst is None:
        raise ValueError(f"no such resource in this plan: {dst!r}")

    verdict = Verdict(
        source=resolved_src.address, destination=resolved_dst.address, port=port, protocol=protocol
    )

    def add(gate: Gate) -> bool:
        verdict.gates.append(gate)
        return gate.passed

    gate, src_subnet = gates.gate_subnet(model, resolved_src)
    if not add(replace(gate, subject=resolved_src.address)):
        return verdict

    gate, dst_subnet = gates.gate_subnet(model, resolved_dst)
    if not add(replace(gate, name="Destination subnet", subject=resolved_dst.address)):
        return verdict

    if not add(gates.gate_same_vpc(model, src_subnet, dst_subnet)):
        return verdict

    src_cidr = src_subnet.values.get("cidr_block") or None
    dst_cidr = dst_subnet.values.get("cidr_block") or None

    if not add(gates.gate_sg_egress_to(model, resolved_src, resolved_dst, dst_cidr, port, protocol)):
        return verdict

    if src_subnet.address == dst_subnet.address:
        note = (
            f"both instances are in {src_subnet.address}; NACLs only check traffic "
            f"crossing a subnet boundary"
        )
        add(gates.Gate("NACL", True, note))
        add(gates.Gate("NACL (destination)", True, note))
    else:
        if not add(gates.gate_nacl(model, src_subnet, port, protocol, peer=dst_cidr, initiator=True)):
            return verdict
        if not add(
            gates.gate_nacl(
                model,
                dst_subnet,
                port,
                protocol,
                peer=src_cidr,
                initiator=False,
                name="NACL (destination)",
            )
        ):
            return verdict

    add(gates.gate_sg_ingress_from(model, resolved_dst, resolved_src, src_cidr, port, protocol))
    return verdict
