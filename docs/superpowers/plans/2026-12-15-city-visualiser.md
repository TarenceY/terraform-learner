# City Visualiser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static web page where someone pastes Terraform and sees a read-only top-down "city" of their AWS network. Cars (connection attempts) stop where traffic is blocked, and clicking one explains why.

**Architecture:** The existing Python engine (`tfsandbox/`) gains gate 6 (NACLs), `between()`, an HCL-to-`Model` adapter, and a scene builder that emits JSON. The browser runs that Python unchanged in Pyodide. TypeScript only lays out and draws the scene JSON. All verdicts come from Python.

**Tech Stack:** Python ≥3.11, pytest, `python-hcl2==8.2.0`, `lark==1.3.1`, Pyodide 314.0.8 (CDN), TypeScript compiled by `tsc` (no bundler), SVG, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-15-city-visualiser-design.md`

**Order change from the spec:** the spec builds gate 6 and `between()` first. This plan puts `between()` after the HCL adapter (Task 4), so its new edge-case tests can be written as short inline Terraform, not hand-built models.

## Global Constraints

- Verdicts come only from the Python engine; TypeScript never decides reachability.
- Pins: `python-hcl2==8.2.0`, `lark==1.3.1`, Pyodide `https://cdn.jsdelivr.net/pyodide/v314.0.8/full/`.
- Static files only: no backend. The pasted config never leaves the page. The only network fetches are Pyodide's CDN and PyPI (for micropip).
- Engine tests assert the outcome and the blocking gate's name, never reason text and never gate count or position.
- Unsupported Terraform gets a named "not supported yet" message (construct, resource address, line), never a guess.
- No load, latency or cost figures anywhere in the UI.
- Where the city metaphor breaks (the NACL return trip), the explanation says so.
- A security group with no `egress` rules allows no outbound traffic. The Terraform AWS provider deletes AWS's default allow-all egress.
- The existing 59 passing tests stay green throughout. The terminal CLI is kept, not extended.

## Review Focus

1. **Half-typed config mid-edit.** A parse error must keep the last good city on screen, with a banner naming the line. Tests: Task 5 `test_run_parse_error`; manual check in Task 7.
2. **Tutorial-style Terraform** (`var.x`, `cidrsubnet()`, `count`, `aws_route`). Must give a named "not supported yet" message, never a wrong city. Tests: Task 3 unsupported tests.
3. **Modern standalone security group rules** (`aws_vpc_security_group_egress_rule`). Must be honoured, not ignored. Tests: Task 1 `test_vpc_security_group_rule_resource_is_merged`, Task 3 `test_standalone_egress_rule_counts`.
4. **Large configs.** Car count is capped at 60, with "showing 60 of N". Test: Task 5 `test_max_cars_cap`.
5. **Two VPCs in one config.** Must draw two cities, and a cross-VPC car stops at "Same VPC". Tests: Task 4 `test_cross_vpc_blocked_at_same_vpc`, Task 5 `test_scene_two_vpcs`.

---

### Task 1: Rule helpers (`tfsandbox/rules.py`)

One place that reads security group and NACL rules from every Terraform shape, normalised. Gate 5 is refactored onto it.

**Files:**
- Create: `tfsandbox/rules.py`, `tests/_build.py`, `tests/test_rules.py`
- Modify: `tfsandbox/gates.py` (gate 5 uses `sg_rules`)

**Interfaces:**
- Consumes: `Model`, `Resource`, `Model.ref`, `Model.referrers` (`tfsandbox/model.py`).
- Produces:
  - `normalize_protocol(p: str | int | None) -> str`: returns `"tcp" | "udp" | "icmp" | "all"`. Maps `"6"`, `6` and `"TCP"` to `"tcp"`; `"17"` to `"udp"`; `"1"` to `"icmp"`; and `"-1"`, `-1`, `"all"` and `None` to `"all"`.
  - `sg_rules(model: Model, sg: Resource, direction: Literal["ingress", "egress"]) -> list[dict]`. Each dict has exactly: `protocol: str` (normalised), `from_port: int`, `to_port: int`, `cidr_blocks: list[str]`, `security_groups: list[str]` (resource addresses), `self: bool`.
  - `nacl_rules(model: Model, nacl: Resource, direction: Literal["ingress", "egress"]) -> list[dict]`, sorted ascending by `rule_no`. Each dict has exactly: `rule_no: int`, `action: "allow" | "deny"`, `protocol: str` (normalised), `from_port: int`, `to_port: int`, `cidr_block: str`.
  - `find_nacl(model: Model, subnet: Resource) -> Resource | None`.
  - `tests/_build.py`: `model_of(spec: dict[str, tuple[dict, dict]]) -> Model`, mapping address to `(values, refs)`. Type and name are split from the address. Tests import it as `from _build import model_of`.

**Rule sources `sg_rules` merges:**

| Source | Linked by | Field mapping |
|---|---|---|
| inline `values[direction]` on the group | itself | as-is. If the rule has **no** `security_groups` key (plan-JSON leaves it out when unknown), use `[a for a in sg.refs.get(direction, []) if a.startswith("aws_security_group.")]` |
| `aws_security_group_rule` | ref `security_group_id` = sg, `values["type"] == direction` | `source_security_group_id` ref goes to `security_groups` |
| `aws_vpc_security_group_ingress_rule` / `_egress_rule` | ref `security_group_id` = sg (type picks direction) | `ip_protocol` goes to `protocol`; `cidr_ipv4` becomes `[cidr_ipv4]`; `referenced_security_group_id` ref goes to `security_groups` |

**`nacl_rules` merges:** inline `values[direction]`, plus `aws_network_acl_rule` resources whose `network_acl_id` ref is the NACL and whose `egress` is `True` for `"egress"` (`False`/missing for `"ingress"`). Map `rule_number` to `rule_no` and `rule_action` to `action`.

**`find_nacl`:** first `aws_network_acl_association` referring to the subnet via `subnet_id`, followed through its `network_acl_id` ref. Otherwise the first `aws_network_acl` referring to it via `subnet_ids`. Otherwise `None`.

- [ ] **Step 1: Write `tests/_build.py` and the failing tests in `tests/test_rules.py`**

```python
def test_normalize_protocol():
    assert [normalize_protocol(p) for p in ("6", 6, "TCP", "17", "1", "-1", -1, "all", None)] == \
        ["tcp", "tcp", "tcp", "udp", "icmp", "all", "all", "all", "all"]

def test_plan_json_sg_rule_falls_back_to_attribute_refs():  # three-tier fixture
    rules = sg_rules(m, m.get("aws_security_group.app_sg"), "ingress")
    assert rules[0]["security_groups"] == ["aws_security_group.web_sg"]
    assert (rules[0]["protocol"], rules[0]["from_port"], rules[0]["to_port"]) == ("tcp", 8080, 8080)

def test_inline_rule_level_security_groups_win():  # model_of: rule has security_groups=["aws_security_group.a"], refs list .b
    assert sg_rules(m, sg, "ingress")[0]["security_groups"] == ["aws_security_group.a"]

def test_security_group_rule_resource_is_merged():  # aws_security_group_rule type=egress tcp 443 0.0.0.0/0
    assert {"protocol": "tcp", "from_port": 443, "to_port": 443, "cidr_blocks": ["0.0.0.0/0"],
            "security_groups": [], "self": False} in sg_rules(m, sg, "egress")

def test_vpc_security_group_rule_resource_is_merged():  # aws_vpc_security_group_egress_rule ip_protocol="-1" cidr_ipv4="0.0.0.0/0"
    assert sg_rules(m, sg, "egress")[0]["protocol"] == "all"
    assert sg_rules(m, sg, "egress")[0]["cidr_blocks"] == ["0.0.0.0/0"]

def test_nacl_rules_sorted_by_rule_no():  # nacl-trap fixture
    assert [r["rule_no"] for r in nacl_rules(m, m.get("aws_network_acl.shadowed"), "ingress")] == [80, 90, 100]

def test_network_acl_rule_resource_is_merged():  # inline ingress rule_no 100 allow + aws_network_acl_rule rule_number 50 deny
    rules = nacl_rules(m, nacl, "ingress")
    assert [(r["rule_no"], r["action"]) for r in rules] == [(50, "deny"), (100, "allow")]

def test_find_nacl_via_association():  # nacl-trap
    assert find_nacl(m, m.get("aws_subnet.trapped")).address == "aws_network_acl.trapped"

def test_find_nacl_none_means_default():  # three-tier
    assert find_nacl(m, m.get("aws_subnet.public")) is None
```

- [ ] **Step 2: Run `pytest tests/test_rules.py -v`.** Expected: FAIL (`ModuleNotFoundError: tfsandbox.rules`).

- [ ] **Step 3: Implement the four functions in `tfsandbox/rules.py`** per the Interfaces block and the tables above. Missing ports default to `0`; missing lists default to `[]`.

- [ ] **Step 4: Refactor `gate_security_group` in `tfsandbox/gates.py`** to iterate `sg_rules(model, sg, "egress")`, and change `_rule_allows` to take a normalised rule (protocol `"all"` matches any port). Behaviour and gate strings are unchanged.

- [ ] **Step 5: Run `pytest -q`.** Expected: all new rules tests pass, and the totals are the baseline plus the new tests. The only failures are the same 9 gate 6 / `between()` tests.

- [ ] **Step 6: Commit**

```bash
git add tfsandbox/rules.py tfsandbox/gates.py tests/_build.py tests/test_rules.py
git commit -m "Add normalised SG/NACL rule helpers; gate 5 reads through them"
```

---

### Task 2: Gate 6, NACLs

**Files:**
- Modify: `tfsandbox/gates.py` (add `subject` to `Gate`, add `gate_nacl`), `tfsandbox/reach.py` (call it after gate 5), `tests/test_nacl.py` (docstring and new tests)

**Interfaces:**
- Consumes: `find_nacl`, `nacl_rules` (Task 1); `INTERNET`, `_reaches_internet` (`gates.py`).
- Produces:
  - `Gate` gains a last field `subject: str | None = None`: the address of the resource that decided this gate. It keeps the default, so existing constructors are unchanged.
  - `EPHEMERAL: tuple[int, int] = (1024, 65535)`.
  - `gate_nacl(model: Model, subnet: Resource, port: int, protocol: str = "tcp", peer: str = INTERNET, *, initiator: bool = True, name: str = "NACL") -> Gate`.

**Semantics (stateless, checked in both directions):**
- `initiator=True` (this subnet sends the request). Egress must allow `port` to `peer`, and ingress must allow the whole `EPHEMERAL` range from `peer`.
- `initiator=False` (this subnet receives). Ingress must allow `port` from `peer`, and egress must allow `EPHEMERAL` to `peer`.
- **Peer match:** if `peer == INTERNET`, use `_reaches_internet(rule cidr_block)`. Otherwise `ip_network(peer).subnet_of(ip_network(rule cidr_block))`. A rule with a different IP version or an unparsable CIDR doesn't match.
- **No NACL found:** pass with `subject=None`. The detail says it's the VPC default NACL, which allows all traffic.
- **On failure:** `subject` is the NACL address. The fix names the direction. For a return-direction failure, it says AWS recommends allowing 1024-65535 because the reply port depends on the client's operating system. Requiring the whole range is a deliberate conservative call.

**First-match over a port range** (the one algorithm the signature doesn't determine):

```python
def _first_match_allows(rules, protocol, lo, hi, peer) -> tuple[bool, dict | None]:
    undecided = [(lo, hi)]
    for rule in rules:  # already ascending rule_no
        if not (_protocol_matches(rule, protocol) and _peer_matches(rule, peer)):
            continue
        r_lo, r_hi = (0, 65535) if rule["protocol"] == "all" else (rule["from_port"], rule["to_port"])
        if not any(a <= r_hi and r_lo <= b for a, b in undecided):
            continue
        if rule["action"] == "deny":
            return False, rule
        undecided = _subtract(undecided, (r_lo, r_hi))
        if not undecided:
            return True, rule
    return False, None  # implicit final deny ("*")
```

- [ ] **Step 1: Add tests to `tests/test_nacl.py`.** Rewrite its module docstring to drop "gate 6 is the user's to implement". Add:

```python
def test_no_nacl_uses_default_and_passes():  # broken-net fixture, aws_instance.web
    v = to_internet(load_plan(BROKEN_NET), "aws_instance.web", 443)
    assert any(g.name == "NACL" and g.passed for g in v.gates)

def test_all_protocol_rules_allow():  # model_of: public net + NACL egress/ingress protocol "-1" allow 0.0.0.0/0
    assert to_internet(m, "aws_instance.i", 443).reachable

def test_network_acl_rule_resource_deny_shadows_inline_allow():
    # inline ingress 100 allow 1024-65535; aws_network_acl_rule rule_number 50 deny 1024-65535
    v = to_internet(m, "aws_instance.i", 443)
    assert v.blocked_at.name == "NACL"

def test_partial_ephemeral_range_is_blocked():  # ingress allows only 32768-65535
    assert to_internet(m, "aws_instance.i", 443).blocked_at.name == "NACL"

def test_nacl_gate_subject_is_the_nacl():  # nacl-trap
    v = to_internet(model, "aws_instance.trapped", 443)
    assert v.blocked_at.subject == "aws_network_acl.trapped"
```

The `model_of` public-network models need a VPC, subnet, route table with a `0.0.0.0/0` route ref to an internet gateway, an association, a security group with allow-all egress, the instance, and the NACL with its association. Build them once as a helper in the test file.

- [ ] **Step 2: Run `pytest tests/test_nacl.py -v`.** Expected: the 5 original tests and the new ones FAIL, except `test_no_nacl_uses_default_and_passes`, which fails because there is no NACL gate yet.

- [ ] **Step 3: Implement `subject`, `EPHEMERAL` and `gate_nacl`** in `gates.py`. Add `_protocol_matches`, `_peer_matches` and `_subtract` as private helpers. In `to_internet()`, after gate 5 passes, append `gates.gate_nacl(model, subnet, port, protocol)`. Update the `reach.py` docstring from "gates 1-5" to "gates 1-6".

- [ ] **Step 4: Run `pytest -q`.** Expected: every test in `test_nacl.py` passes. The only failures left are the 4 in `test_between.py`.

- [ ] **Step 5: Commit**

```bash
git add tfsandbox/gates.py tfsandbox/reach.py tests/test_nacl.py
git commit -m "Gate 6: stateless NACL check with first-match rule order and ephemeral return path"
```

---

### Task 3: HCL to `Model` adapter (`tfsandbox/hcl.py`)

**Files:**
- Create: `tfsandbox/hcl.py`, `tests/test_hcl.py`, `tests/test_parity.py`
- Modify: `pyproject.toml` (dependencies: add `"python-hcl2==8.2.0"`, `"lark==1.3.1"`)

**Interfaces:**
- Consumes: `Model`, `Resource`, `_NON_RESOURCE_PREFIXES` (`model.py`); `to_internet` (`reach.py`).
- Produces:
  - `class HclError(ValueError)` with attributes `kind: Literal["parse", "unsupported"]`, `message: str`, `line: int | None`, `address: str | None`.
  - `@dataclass(frozen=True) class HclResult` with fields `model: Model`, `ignored: list[str]` (addresses of resource types not drawn, sorted) and `spans: dict[str, tuple[int, int]]`.
  - `model_from_hcl(text: str) -> HclResult`.
  - `resource_spans(text: str) -> dict[str, tuple[int, int]]`: 1-based, inclusive, from the `resource "t" "n" {` line to its matching `}`. Brace-count, skipping braces inside string literals and `#` / `//` comments.
  - Constants `SUPPORTED_TYPES`, `UNSUPPORTED_TYPES` and `COSMETIC_ATTRS` (frozensets, values below).

**What `python-hcl2` 8.2.0 returns (checked in the spike):**
- `hcl2.load(file, *, serialization_options=None)`. There is no line-number metadata (`with_meta` emits none), hence `resource_spans`.
- Resource type and name keys keep their quotes (`'"aws_vpc"'`).
- Blocks are lists of dicts carrying `"__is_block__": True`.
- Numbers are `int` and booleans are `bool`.
- String literals keep their quotes (`'"10.0.1.0/24"'`).
- References are `"${aws_subnet.public.id}"`. Parse failures raise lark exceptions with `.line`.

**Conversion rules:**
- **Top-level blocks:** `module` or `data` raises `unsupported`. `variable`, `locals`, `output`, `provider`, `terraform` and `__comments__` are skipped.
- **Per resource:** strip quotes from the type and name. A `count` or `for_each` key, or any `dynamic` block, raises `unsupported` (with the address and the span start line).
  - A type in `UNSUPPORTED_TYPES` raises `unsupported`, naming the type.
  - A type in `SUPPORTED_TYPES` goes into the model.
  - Any other type goes into `ignored`.
- `SUPPORTED_TYPES` = `aws_vpc`, `aws_subnet`, `aws_internet_gateway`, `aws_nat_gateway`, `aws_eip`, `aws_route_table`, `aws_route_table_association`, `aws_security_group`, `aws_security_group_rule`, `aws_vpc_security_group_ingress_rule`, `aws_vpc_security_group_egress_rule`, `aws_network_acl`, `aws_network_acl_rule`, `aws_network_acl_association`, `aws_instance`.
- `UNSUPPORTED_TYPES` (these change reachability but aren't modelled) = `aws_route`, `aws_default_route_table`, `aws_main_route_table_association`, `aws_default_network_acl`, `aws_default_security_group`, `aws_network_interface`, `aws_network_interface_sg_attachment`, `aws_vpc_peering_connection`, `aws_ec2_transit_gateway`, `aws_ec2_transit_gateway_vpc_attachment`, `aws_vpc_endpoint`.
- **Values:** strip `__is_block__` and string-literal quotes. A pure single reference (`^\$\{(aws_[a-z0-9_]+)\.([A-Za-z0-9_-]+)(\.[^}]*)?\}$`) becomes the address string `type.name`, also inside lists and blocks. So `security_groups` in an inline rule becomes `["aws_security_group.web_sg"]`.
- **Expressions:** any other `${...}` (functions, `var.`, `local.`, interpolation) raises `unsupported` naming the attribute. The exception is attributes in `COSMETIC_ATTRS` = `tags`, `tags_all`, `name`, `name_prefix`, `description`, `ami`, `instance_type`, `availability_zone`, `key_name`, `user_data`, where the value becomes `None`.
- **refs:** per top-level attribute, the de-duplicated, in-order addresses of every pure reference found anywhere inside it, filtered by `_NON_RESOURCE_PREFIXES`. This is the same shape `from_plan_dict` builds.
- **Parse failure:** raise `HclError("parse", <lark message first line>, line=getattr(e, "line", None), address=None)`.

- [ ] **Step 1: Add the dependencies and install them.** Run `pip install -e .`. Expected: installs `python-hcl2-8.2.0` and `lark-1.3.1`.

- [ ] **Step 2: Write `tests/test_hcl.py`.** Read the example files with `Path(...).read_text()`.

```python
@pytest.mark.parametrize("ex", ["broken-net", "nacl-trap", "three-tier"])
def test_same_addresses_as_plan(ex):
    assert set(model_from_hcl(tf(ex)).model.resources) == set(load_plan(fixture(ex)).resources)

def test_string_literals_are_unquoted():
    assert three_tier().model.get("aws_subnet.public").values["cidr_block"] == "10.0.1.0/24"

def test_references_become_refs():
    web = three_tier().model.get("aws_instance.web")
    assert web.refs["subnet_id"] == ["aws_subnet.public"]
    assert web.refs["vpc_security_group_ids"] == ["aws_security_group.web_sg"]

def test_inline_block_refs_collected():
    assert three_tier().model.get("aws_route_table.public").refs["route"] == ["aws_internet_gateway.igw"]

def test_sg_rule_keeps_per_rule_security_groups():
    assert three_tier().model.get("aws_security_group.app_sg").values["ingress"][0]["security_groups"] == ["aws_security_group.web_sg"]

def test_block_markers_stripped():
    assert "__is_block__" not in json.dumps({a: r.values for a, r in three_tier().model.resources.items()})

def test_spans_cover_resource_blocks():
    assert three_tier().spans["aws_instance.web"] == (130, 136)
    assert three_tier().spans["aws_security_group.db_sg"] == (118, 127)

@pytest.mark.parametrize("snippet, construct, address", [
    (COUNT_TF, "count", "aws_instance.y"),
    (FOR_EACH_TF, "for_each", "aws_subnet.s"),
    (DYNAMIC_TF, "dynamic", "aws_security_group.g"),
    (VAR_CIDR_TF, "cidr_block", "aws_subnet.s"),      # cidr_block = var.cidr
    (CIDRSUBNET_TF, "cidr_block", "aws_subnet.s"),    # cidrsubnet(aws_vpc.main.cidr_block, 8, 1)
    (AWS_ROUTE_TF, "aws_route", "aws_route.r"),
])
def test_unsupported_is_named(snippet, construct, address):
    with pytest.raises(HclError) as e:
        model_from_hcl(snippet)
    assert e.value.kind == "unsupported" and construct in e.value.message and e.value.address == address
    assert isinstance(e.value.line, int)

def test_module_and_data_unsupported():  # each raises kind "unsupported" naming "module" / "data"

def test_cosmetic_expression_tolerated():  # tags = { Name = "${var.env}-web" } parses; values["tags"] is None

def test_ignored_types_listed():  # adds aws_s3_bucket.logs
    assert model_from_hcl(src).ignored == ["aws_s3_bucket.logs"]

def test_parse_error_has_line():  # three-tier text with its last "}" removed
    with pytest.raises(HclError) as e:
        model_from_hcl(broken)
    assert e.value.kind == "parse" and isinstance(e.value.line, int)

def test_standalone_egress_rule_counts():
    # public network; SG with no inline egress + aws_vpc_security_group_egress_rule tcp 443 0.0.0.0/0
    m = model_from_hcl(src).model
    assert to_internet(m, "aws_instance.i", 443).reachable
    assert to_internet(m, "aws_instance.i", 22).blocked_at.name == "Security group"
```

- [ ] **Step 3: Write `tests/test_parity.py`.** For each of the three examples, each `aws_instance`, and each port in `(443, 80, 22)`, assert that the HCL model and the plan model give equal `(reachable, [g.name for g in gates], blocked_at.name if blocked_at else None)` from `to_internet`.

- [ ] **Step 4: Run `pytest tests/test_hcl.py tests/test_parity.py -v`.** Expected: FAIL (`ModuleNotFoundError: tfsandbox.hcl`).

- [ ] **Step 5: Implement `tfsandbox/hcl.py`** per the Interfaces block and the rules above.

- [ ] **Step 6: Run `pytest -q`.** Expected: all pass except the 4 `between()` tests.

- [ ] **Step 7: Commit**

```bash
git add pyproject.toml tfsandbox/hcl.py tests/test_hcl.py tests/test_parity.py
git commit -m "HCL adapter: build the engine Model straight from Terraform text, with plan-parity tests"
```

---

### Task 4: `between()`, server to server

**Files:**
- Modify: `tfsandbox/gates.py` (new gates), `tfsandbox/reach.py` (`between`), `tests/test_between.py` (docstring and new tests), `tests/test_parity.py` (between parity)

**Interfaces:**
- Consumes: `gate_subnet`, `gate_nacl`, `Gate.subject` (Task 2); `sg_rules` (Task 1); `model_from_hcl` (Task 3).
- Produces:
  - `between(model: Model, src: Resource | str, dst: Resource | str, port: int, protocol: str = "tcp") -> Verdict` with `destination = dst.address`. It raises `ValueError` for an unknown address, matching `to_internet`.
  - `gate_same_vpc(model: Model, src_subnet: Resource, dst_subnet: Resource) -> Gate`, named `"Same VPC"`. It compares each subnet's `vpc_id` ref. On failure, the fix says traffic between VPCs needs peering or a transit gateway, which aren't supported yet.
  - `gate_sg_egress_to(model, src: Resource, dst: Resource, dst_cidr: str | None, port: int, protocol: str) -> Gate`, named `"Security group"`.
  - `gate_sg_ingress_from(model, dst: Resource, src: Resource, src_cidr: str | None, port: int, protocol: str) -> Gate`, named `"Security group (destination)"`.

**Gate order** (stop at the first failure). Every gate sets `subject`:

| # | Gate name | Check | subject |
|---|---|---|---|
| 1 | `Subnet` | `gate_subnet(src)` | src |
| 2 | `Destination subnet` | `gate_subnet(dst)`, renamed with `dataclasses.replace` | dst |
| 3 | `Same VPC` | `gate_same_vpc` | dst subnet |
| 4 | `Security group` | a src egress rule allows the port and protocol, and one of: a `cidr_blocks` entry contains dst's subnet CIDR; `security_groups` meets dst's attached groups; or `self` with this group also attached to dst | the first src group |
| 5 | `NACL` | `gate_nacl(src_subnet, peer=dst_cidr, initiator=True)` | that NACL |
| 6 | `NACL (destination)` | `gate_nacl(dst_subnet, peer=src_cidr, initiator=False, name="NACL (destination)")` | that NACL |
| 7 | `Security group (destination)` | the mirror of 4 over dst ingress, from src | the first dst group |

- **Same subnet:** gates 5 and 6 still appear, but they pass with the detail that NACLs only check traffic crossing a subnet boundary.
- **Missing subnet CIDR:** a `None` CIDR matches no CIDR rule (only group references can match), and the detail says the CIDR is unknown.
- **No route-table gates:** traffic inside one VPC uses the implicit local route.

- [ ] **Step 1: Extend `tests/test_between.py`.** Drop the "stub" wording from the docstring. Add inline-HCL tests built with `model_from_hcl`:

```python
def test_same_subnet_ignores_nacl():      # a, b in one subnet; its NACL denies everything; SGs allow 80
    v = between(m, "aws_instance.a", "aws_instance.b", 80)
    assert v.reachable and [g.passed for g in v.gates if g.name.startswith("NACL")] == [True, True]

def test_different_subnets_respect_nacl():  # same, but b in a second subnet; source subnet's NACL denies all
    assert between(m, "aws_instance.a", "aws_instance.b", 80).blocked_at.name == "NACL"

def test_destination_nacl_return_path():  # dst NACL ingress allows 5432 from src cidr, egress has no ephemeral rule
    assert between(m, "aws_instance.a", "aws_instance.b", 5432).blocked_at.name == "NACL (destination)"

def test_self_referencing_sg():           # both instances share sg with ingress self = true on 80, egress all
    assert between(m, "aws_instance.a", "aws_instance.b", 80).reachable

def test_cross_vpc_blocked_at_same_vpc(): # two VPCs, one instance in each
    assert between(m, "aws_instance.a", "aws_instance.b", 80).blocked_at.name == "Same VPC"

def test_between_raises_for_unknown():
    with pytest.raises(ValueError):
        between(model, "aws_instance.nope", "aws_instance.db", 5432)
```

- [ ] **Step 2: Add between-parity to `tests/test_parity.py`.** For three-tier, every ordered pair of instances, and ports `(8080, 5432, 22)`, compare HCL and plan verdicts the same way as Task 3.

- [ ] **Step 3: Run `pytest tests/test_between.py tests/test_parity.py -v`.** Expected: FAIL (`NotImplementedError`).

- [ ] **Step 4: Implement the three gate functions and `between()`.** Replace the gate-5 module-docstring note ("week 2's `between()` should replace it") with a line saying `between()` uses real CIDR containment while `to_internet` keeps the size heuristic.

- [ ] **Step 5: Run `pytest -q`.** Expected: **all tests pass, 0 failed.**

- [ ] **Step 6: Commit**

```bash
git add tfsandbox/gates.py tfsandbox/reach.py tests/test_between.py tests/test_parity.py
git commit -m "between(): server-to-server reachability through both SGs and both NACLs"
```

---

### Task 5: Scene model and browser entry point

**Files:**
- Create: `tfsandbox/scene.py`, `tfsandbox/web.py`, `tests/test_scene.py`, `tests/test_web.py`
- Modify: `tfsandbox/gates.py` (gates 1-5 set `subject`)

**Interfaces:**
- Consumes: `HclResult`, `HclError`, `model_from_hcl` (Task 3); `to_internet`, `between` (Tasks 2 and 4); `gate_route_table`, `gate_default_route`, `gate_gateway`.
- Produces:
  - **subject for existing gates:**
    - `Subnet` → the instance.
    - `Route table` → the subnet when no association exists, otherwise the route table.
    - `Default route` and `Gateway` → the route table.
    - `Security group` → the first attached group, or the instance if it has none.
  - `INTERNET_PROBE_PORTS = (443, 80, 22)`; `MAX_CARS = 60`.
  - `probes_for(model: Model) -> list[tuple[str, str, int]]`: `(source, destination, port)` with `destination` either `"internet"` or an instance address. Each instance gets internet probes on 443, 80 and 22, in that order. Each ordered pair `(a, b)` with `a != b` gets one probe per distinct `from_port` of `b`'s ingress `sg_rules` where `protocol != "all"` and `from_port > 0`. Sort by source, then destination, then port.
  - `explain(gate: Gate) -> str`: plain English in the city metaphor. The `NACL` and `NACL (destination)` text must mention that the guard has no memory and that the **reply** trip needs its own rule. The wording is otherwise the builder's.
  - `build_scene(result: HclResult, extra_probes: list[dict] | None = None, max_cars: int = MAX_CARS) -> dict`. `extra_probes` items are `{"source", "destination", "port"}`; they go first and count toward the cap.
  - `run(text: str, extra_probes_json: str = "[]") -> str` in `tfsandbox/web.py`: the only function the browser calls. It always returns JSON and never raises.

**Scene JSON** (exact keys; the TypeScript types mirror this):

```json
{
  "cities":    [{"id": "aws_vpc.main", "label": "main", "cidr": "10.0.0.0/16", "gate": "aws_internet_gateway.igw"}],
  "districts": [{"id": "aws_subnet.public", "city": "aws_vpc.main", "label": "public", "cidr": "10.0.1.0/24",
                 "public": true, "guard": null}],
  "buildings": [{"id": "aws_instance.web", "district": "aws_subnet.public", "label": "web",
                 "doors": ["aws_security_group.web_sg"]}],
  "cars": [{"id": "aws_instance.web>internet:443", "source": "aws_instance.web", "destination": "internet",
            "port": 443, "protocol": "tcp", "reachable": true,
            "checks": [{"gate": "Subnet", "passed": true, "detail": "..."}],
            "blocked": null}],
  "ignored": [],
  "truncated": null
}
```

**Field rules:**
- `label`: `tags.Name` if it's a plain string, otherwise the resource name.
- `gate`: the city's internet gateway, if any.
- `public`: `gate_route_table`, then `gate_default_route`, then `gate_gateway` pass, with kind `"two-way"`.
- `guard`: `find_nacl(...).address` or `null`.
- `blocked`: `{"gate", "subject", "explanation", "detail", "fix", "lines"}`, where `lines` is `result.spans[subject]` as a two-item list, or `null`.
- `truncated`: `{"shown", "total"}` when probes exceed the cap.

**`run` envelope:** `{"ok": true, "scene": {...}}` or `{"ok": false, "error": {"kind", "message", "line", "address"}}`. `kind` is one of:
- `"parse"` or `"unsupported"`, from `HclError`;
- `"empty"`, when the model has no `aws_instance` (message: add an `aws_instance` to see buildings);
- `"internal"`, for any other exception (message: `str(e)`).

- [ ] **Step 1: Write `tests/test_scene.py`.** Build the three-tier scene with `build_scene(model_from_hcl(text))`.

```python
def test_three_tier_counts(): assert (len(s["cities"]), len(s["districts"]), len(s["buildings"])) == (1, 3, 3)
def test_district_public_flag(): assert {d["id"]: d["public"] for d in s["districts"]} == {
    "aws_subnet.public": True, "aws_subnet.app": False, "aws_subnet.db": False}
def test_internet_probes(): assert {c["id"] for c in s["cars"]} >= {
    "aws_instance.web>internet:443", "aws_instance.web>internet:80", "aws_instance.web>internet:22"}
def test_blocked_pair_car():
    car = cars["aws_instance.web>aws_instance.db:5432"]
    assert car["reachable"] is False
    assert car["blocked"]["gate"] == "Security group (destination)"
    assert car["blocked"]["subject"] == "aws_security_group.db_sg" and car["blocked"]["lines"] == [118, 127]
def test_car_ids_unique_and_deterministic(): ids = [c["id"] for c in s["cars"]]; assert len(ids) == len(set(ids)) and ids == [c["id"] for c in build_scene(model_from_hcl(text))["cars"]]
def test_nacl_explanation_mentions_reply():  # nacl-trap, aws_instance.trapped>internet:443
    assert "reply" in car["blocked"]["explanation"].lower()
def test_extra_probe_first(): assert build_scene(r, [{"source": "aws_instance.db", "destination": "internet", "port": 8443}])["cars"][0]["id"] == "aws_instance.db>internet:8443"
def test_max_cars_cap():  # generated HCL: 12 instances in one subnet, one SG opening 80
    s = build_scene(model_from_hcl(big)); assert len(s["cars"]) == 60 and s["truncated"]["shown"] == 60 and s["truncated"]["total"] > 60
def test_scene_two_vpcs(): assert len(build_scene(model_from_hcl(two_vpcs))["cities"]) == 2
```

- [ ] **Step 2: Write `tests/test_web.py`.**

```python
def test_run_ok(): assert json.loads(run(three_tier_text))["ok"] is True
def test_run_parse_error(): e = json.loads(run(three_tier_text[:-3]))["error"]; assert e["kind"] == "parse" and isinstance(e["line"], int)
def test_run_unsupported(): e = json.loads(run(COUNT_TF))["error"]; assert e["kind"] == "unsupported" and e["address"] == "aws_instance.y"
def test_run_empty(): assert json.loads(run('resource "aws_vpc" "v" { cidr_block = "10.0.0.0/16" }'))["error"]["kind"] == "empty"
def test_run_never_raises(): assert json.loads(run(three_tier_text, "not json"))["error"]["kind"] == "internal"
```

- [ ] **Step 3: Run `pytest tests/test_scene.py tests/test_web.py -v`.** Expected: FAIL (`ModuleNotFoundError`).

- [ ] **Step 4: Set `subject` in gates 1-5**, then implement `scene.py` and `web.py` per the Interfaces block.

- [ ] **Step 5: Run `pytest -q`.** Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add tfsandbox/gates.py tfsandbox/scene.py tfsandbox/web.py tests/test_scene.py tests/test_web.py
git commit -m "Scene model: turn a config into districts, buildings and cars as JSON"
```

---

### Task 6: Engine in the browser (build and Pyodide bridge)

**Files:**
- Create: `web/package.json`, `web/tsconfig.json`, `web/build.mjs`, `web/src/types.ts`, `web/src/engine.ts`, `web/test/engine.smoke.mjs`
- Modify: `.gitignore` (add `node_modules/` and `.superpowers/`)

**Interfaces:**
- Consumes: `tfsandbox.web.run` (Task 5) and the scene JSON shape.
- Produces:
  - `web/src/types.ts`: `Scene`, `City`, `District`, `Building`, `Car`, `Check`, `Blocked`, `Truncated`, `EngineError`, `EngineResult = {ok: true; scene: Scene} | {ok: false; error: EngineError}`, and `Probe = {source: string; destination: string; port: number}`. These mirror the Task 5 JSON exactly.
  - `web/src/engine.ts`:
    - `PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/"`
    - `PY_PACKAGES = ["python-hcl2==8.2.0", "lark==1.3.1"]`
    - `interface Engine { run(text: string, extraProbes?: Probe[]): EngineResult }`
    - `loadEngine(onStatus: (msg: string) => void): Promise<Engine>`
  - **Build output `web/dist/`:**
    - `js/*.js` (from `tsc`, `outDir: dist/js`, `module`/`target: ES2022`, `strict: true`)
    - `py/tfsandbox/{__init__,model,gates,rules,reach,hcl,scene,web}.py`
    - `py/manifest.json` (an array of those relative paths)
    - `examples/{broken-net,nacl-trap,three-tier}.tf`
    - `index.html` and `style.css` once Task 7 creates them. `build.mjs` copies them if present.

**`loadEngine` steps, each reported via `onStatus`:**
1. `import(PYODIDE_URL + "pyodide.mjs")` and `loadPyodide({indexURL: PYODIDE_URL})`.
2. `loadPackage("micropip")`, then `micropip.install(PY_PACKAGES)`.
3. Fetch `py/manifest.json` and write each file under `/app/`, then `sys.path.insert(0, "/app")` and `import tfsandbox.web`.
4. Do one warm-up `run` on a one-resource config. This hides the roughly 8s first-parse grammar build seen in the spike.

- [ ] **Step 1: Write `web/package.json`.** It has `"type": "module"`, devDependencies `typescript` (latest 5.x) and `pyodide` pinned `"314.0.8"`, and scripts `"build": "tsc && node build.mjs"` and `"test": "npm run build && node --test test/"`. Write `tsconfig.json` too. Run `npm install` in `web/`. Expected: completes, and the lockfile is created.

- [ ] **Step 2: Write `web/test/engine.smoke.mjs` (`node:test`).** Using the npm `pyodide` package, mirror `loadEngine` steps 2-3 with the files from `dist/py`, then call `tfsandbox.web.run`:

```js
test("three-tier renders", () => { const r = JSON.parse(run(threeTier)); assert.equal(r.ok, true); assert.equal(r.scene.buildings.length, 3); });
test("trapped stops at NACL", () => { const car = cars(nacl)["aws_instance.trapped>internet:443"]; assert.equal(car.blocked.gate, "NACL"); });
test("warm run is fast", () => { const t = performance.now(); run(threeTier); assert.ok(performance.now() - t < 2000); });
```

- [ ] **Step 3: Run `npm test` in `web/`.** Expected: FAIL, because `build.mjs` doesn't exist yet.

- [ ] **Step 4: Implement `build.mjs`, `types.ts` and `engine.ts`.**

- [ ] **Step 5: Run `npm test` in `web/`.** Expected: the 3 smoke tests pass. Also run `pytest -q` from the repo root and confirm it still passes.

- [ ] **Step 6: Commit**

```bash
git add .gitignore web/package.json web/package-lock.json web/tsconfig.json web/build.mjs web/src/types.ts web/src/engine.ts web/test/engine.smoke.mjs
git commit -m "Run the Python engine in Pyodide: build pipeline, loader and smoke test"
```

---

### Task 7: The city page

**Files:**
- Create: `web/index.html`, `web/style.css`, `web/src/layout.ts`, `web/src/city.ts`, `web/src/panel.ts`, `web/src/main.ts`, `web/test/layout.test.mjs`, `web/test/three-tier.scene.json`, `README.md`

**Interfaces:**
- Consumes: the `types.ts` types, `loadEngine` and `Engine` (Task 6).
- Produces:
  - `layout.ts`:
    - `type Point = {x: number; y: number}`
    - `type Rect = {id: string; x: number; y: number; w: number; h: number}`
    - `type Layout = {width: number; height: number; cities: Rect[]; districts: Rect[]; buildings: Rect[]; cityGates: Record<string, Point>; guards: Record<string, Point>; doors: Record<string, Point>; internet: Point; paths: Record<string, {points: Point[]; roles: Role[]; stopAt: number | null}>}`
    - `layout(scene: Scene): Layout`, which is pure and deterministic.
    - `GATE_STOP: Record<string, Role>`
  - `city.ts`: `renderCity(svg: SVGSVGElement, scene: Scene, lay: Layout, onCarClick: (carId: string) => void): void`.
  - `panel.ts`: `renderPanel(el: HTMLElement, car: Car | null, sourceText: string): void`.

**Car paths and where they stop** (`Role` is the union of the waypoint names):
- **Internet car:** `["building", "door", "guard", "junction", "cityGate", "internet"]`.
- **Pair car:** `["building", "door", "guard", "junction", "destGuard", "destDoor", "destBuilding"]`.
- `stopAt` is the index of `GATE_STOP[blocked.gate]` in that car's roles, or `null` if the car gets through.

| Gate | Stops at |
|---|---|
| `Subnet` | `building` |
| `Security group` | `door` |
| `NACL` | `guard` |
| `Route table`, `Default route`, `Destination subnet`, `Same VPC` | `junction` |
| `Gateway` | `cityGate` |
| `NACL (destination)` | `destGuard` |
| `Security group (destination)` | `destDoor` |

**Layout rules:**
- Cities sit side by side.
- Within a city, public districts come first (nearest its gate, on the left edge), then the others, in scene order.
- Buildings stack inside their district.
- One horizontal main road per city. Each district's guard sits where its exit meets the road.

**Page (`main.ts`):**
- **Left:** a monospace textarea and an examples menu (loads `examples/*.tf`).
- **Centre:** the SVG city.
- **Right:** the panel. It shows source → destination:port, the outcome, the explanation, the fix, the code lines `lines[0]..lines[1]` cut from the textarea text, and `checks` as a ✓/✗ list.
- **Running the engine:** re-runs 300 ms after the last keystroke.
- **Errors:** on `ok: false`, keep the last good city and show a banner by `kind`:
  - `parse`: "Can't read line N yet, showing your last working city".
  - `unsupported`: the message, plus "not supported yet".
  - `empty`: the message.
  - `internal`: "The engine hit a problem:", plus the message.
- **Notes:** show `ignored` and `truncated` ("showing 60 of N connections").
- **Custom connection form:** source (buildings), destination (buildings plus "internet") and port. It re-runs with `extraProbes`.
- **Footer (exact copy):** "Shows only what your Terraform can prove: whether traffic is allowed, and where it stops. It doesn't measure load, speed or cost."
- **Car colours by port:** 443 blue, 80 green, 22 orange; other ports come from a fixed 8-colour palette indexed by `port % 8`. A blocked car halts at its stop point with a red ✕. A legend shows the ports present. The exact look is the builder's, within the city metaphor.

- [ ] **Step 1: Generate the layout fixture.** Run `python -c "import json,pathlib; from tfsandbox.web import run; pathlib.Path('web/test/three-tier.scene.json').write_text(json.dumps(json.loads(run(pathlib.Path('examples/three-tier/main.tf').read_text()))['scene'], indent=1))"`. Expected: the file exists with 3 buildings.

- [ ] **Step 2: Write `web/test/layout.test.mjs`** against `dist/js/layout.js`:

```js
test("deterministic", () => assert.deepEqual(layout(scene), layout(scene)));
test("districts inside their city and not overlapping", () => { /* rect containment + pairwise non-overlap */ });
test("paths start at the source building centre", () => { /* every car: points[0] is inside its source building rect */ });
test("blocked car stops at its gate's waypoint", () => {
  const p = layout(scene).paths["aws_instance.web>aws_instance.db:5432"];
  assert.equal(p.roles[p.stopAt], "destDoor"); });
test("reachable car has no stop", () => assert.equal(layout(scene).paths["aws_instance.web>internet:443"].stopAt, null));
```

- [ ] **Step 3: Run `npm test` in `web/`.** Expected: the layout tests FAIL (no `layout.js`), and the smoke tests pass.

- [ ] **Step 4: Implement `layout.ts`**, then run `npm test`. Expected: all pass.

- [ ] **Step 5: Implement `city.ts`, `panel.ts`, `main.ts`, `index.html` and `style.css`.** Run `npm run build`. Expected: no `tsc` errors.

- [ ] **Step 6: Check it in a browser.** Run `python -m http.server 8000 -d web/dist` and open `http://localhost:8000` in the browser pane. Confirm each item and take a screenshot:
  - (a) Each of the three examples renders.
  - (b) In `nacl-trap`, the `trapped` car halts at the border guard, and clicking it shows the NACL explanation mentioning the reply, plus `aws_network_acl.trapped`'s lines.
  - (c) In `three-tier`, web → db:5432 halts at db's door.
  - (d) Deleting a closing `}` keeps the city and shows the line banner.
  - (e) Adding `count = 2` to an instance shows "not supported yet".
  - (f) A custom web → app:8080 connection appears and gets through.

- [ ] **Step 7: Write `README.md`.** Cover what tfsandbox is, the web visualiser (`cd web && npm install && npm run build`, then serve `web/dist` with any static server), the terminal CLI as it is, and the honest-limits sentence. Hosting is left open: any static host serving `web/dist` works.

- [ ] **Step 8: Commit**

```bash
git add web/index.html web/style.css web/src/layout.ts web/src/city.ts web/src/panel.ts web/src/main.ts web/test/layout.test.mjs web/test/three-tier.scene.json README.md
git commit -m "City page: top-down districts, animated cars, click-to-explain panel"
```
