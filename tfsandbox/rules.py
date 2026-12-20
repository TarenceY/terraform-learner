"""Read security group and NACL rules from every Terraform shape, normalised.

Terraform can express the same firewall rule several ways: inline blocks on
the group or NACL, a separate `aws_security_group_rule` /
`aws_network_acl_rule` resource, or the newer
`aws_vpc_security_group_ingress_rule` / `_egress_rule` resources. The gates
should not care which one the author used, so everything here returns one
flat, normalised dict shape per rule.
"""

from __future__ import annotations

from typing import Any, Literal

from .model import Model, Resource, is_type

Direction = Literal["ingress", "egress"]

_PROTOCOLS = {
    "6": "tcp",
    "tcp": "tcp",
    "17": "udp",
    "udp": "udp",
    "1": "icmp",
    "icmp": "icmp",
    "-1": "all",
    "all": "all",
}


def normalize_protocol(p: str | int | None) -> str:
    """Map Terraform's protocol spellings to "tcp" | "udp" | "icmp" | "all".

    AWS accepts names or IANA numbers ("6" is TCP), and "-1" means every
    protocol. Anything unrecognised is returned lower-cased as-is, so it
    simply never matches "tcp"/"udp".
    """
    if p is None:
        return "all"
    key = str(p).strip().lower()
    return _PROTOCOLS.get(key, key)


def _port(value: Any) -> int:
    return int(value) if value not in (None, "") else 0


def _list(value: Any) -> list:
    return list(value) if value else []


def sg_rules(model: Model, sg: Resource, direction: Direction) -> list[dict]:
    """Every rule of one direction on a security group, from all sources.

    Each dict has exactly: protocol, from_port, to_port, cidr_blocks,
    security_groups (resource addresses) and self.
    """
    rules: list[dict] = []

    # 1. Inline `ingress { ... }` / `egress { ... }` blocks on the group.
    for rule in sg.values.get(direction) or []:
        if rule.get("security_groups") is None:
            # plan JSON leaves `security_groups` out when it's unknown
            # pre-apply (it holds ids); fall back to the attribute's refs.
            groups = [a for a in sg.refs.get(direction, []) if is_type(a, "aws_security_group")]
        else:
            groups = list(rule["security_groups"])
        rules.append(
            {
                "protocol": normalize_protocol(rule.get("protocol")),
                "from_port": _port(rule.get("from_port")),
                "to_port": _port(rule.get("to_port")),
                "cidr_blocks": _list(rule.get("cidr_blocks")),
                "security_groups": groups,
                "self": bool(rule.get("self")),
            }
        )

    # 2. Standalone aws_security_group_rule resources.
    for res in model.referrers(sg.address, of_type="aws_security_group_rule", via="security_group_id"):
        if res.values.get("type") != direction:
            continue
        source = model.ref(res.address, "source_security_group_id")
        rules.append(
            {
                "protocol": normalize_protocol(res.values.get("protocol")),
                "from_port": _port(res.values.get("from_port")),
                "to_port": _port(res.values.get("to_port")),
                "cidr_blocks": _list(res.values.get("cidr_blocks")),
                "security_groups": [source] if source else [],
                "self": bool(res.values.get("self")),
            }
        )

    # 3. The newer one-rule-per-resource types; the type picks the direction.
    for res in model.referrers(
        sg.address, of_type=f"aws_vpc_security_group_{direction}_rule", via="security_group_id"
    ):
        referenced = model.ref(res.address, "referenced_security_group_id")
        cidr = res.values.get("cidr_ipv4")
        rules.append(
            {
                "protocol": normalize_protocol(res.values.get("ip_protocol")),
                "from_port": _port(res.values.get("from_port")),
                "to_port": _port(res.values.get("to_port")),
                "cidr_blocks": [cidr] if cidr else [],
                "security_groups": [referenced] if referenced else [],
                "self": False,
            }
        )

    return rules


def nacl_rules(model: Model, nacl: Resource, direction: Direction) -> list[dict]:
    """Every rule of one direction on a NACL, sorted ascending by rule_no
    (the order AWS evaluates them in).

    Each dict has exactly: rule_no, action, protocol, from_port, to_port,
    cidr_block.
    """
    rules: list[dict] = []
    for rule in nacl.values.get(direction) or []:
        rules.append(
            {
                "rule_no": int(rule.get("rule_no", 0)),
                "action": str(rule.get("action", "deny")).lower(),
                "protocol": normalize_protocol(rule.get("protocol")),
                "from_port": _port(rule.get("from_port")),
                "to_port": _port(rule.get("to_port")),
                "cidr_block": rule.get("cidr_block") or "",
            }
        )

    want_egress = direction == "egress"
    for res in model.referrers(nacl.address, of_type="aws_network_acl_rule", via="network_acl_id"):
        if bool(res.values.get("egress")) != want_egress:
            continue
        rules.append(
            {
                "rule_no": int(res.values.get("rule_number", 0)),
                "action": str(res.values.get("rule_action", "deny")).lower(),
                "protocol": normalize_protocol(res.values.get("protocol")),
                "from_port": _port(res.values.get("from_port")),
                "to_port": _port(res.values.get("to_port")),
                "cidr_block": res.values.get("cidr_block") or "",
            }
        )

    rules.sort(key=lambda r: r["rule_no"])
    return rules


def find_nacl(model: Model, subnet: Resource) -> Resource | None:
    """The NACL guarding a subnet, or None when it uses the VPC's default
    NACL (which allows all traffic)."""
    for assoc in model.referrers(subnet.address, of_type="aws_network_acl_association", via="subnet_id"):
        nacl_address = model.ref(assoc.address, "network_acl_id")
        nacl = model.get(nacl_address) if nacl_address else None
        if nacl is not None:
            return nacl

    for nacl in model.referrers(subnet.address, of_type="aws_network_acl", via="subnet_ids"):
        return nacl

    return None
