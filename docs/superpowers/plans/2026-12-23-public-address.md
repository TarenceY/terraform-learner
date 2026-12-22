# Public address Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop saying "arrives" for a server with no public address, or for a `0.0.0.0/0` route that names no usable gateway.

**Architecture:** One new gate, `Public address`, runs after `Gateway` on internet gateway trips only. `default_route_target` reads only the `0.0.0.0/0` route. Values the engine can't be sure of are refused while loading, so gates only ever see true, false or unset.

**Tech Stack:** Python 3.11+, pytest; TypeScript, `node --test`; Terraform (`plan` only) for the fixtures.

**Spec:** `docs/superpowers/specs/2026-12-23-public-address-design.md`

## Global Constraints

- Start only once `25-first-lesson` is in `origin/master`: `git fetch && git rebase origin/master`.
- Exact or refused. A refusal names the construct and resource, plus file and line in the browser.
- Never run `terraform apply` or `destroy`; don't touch `tfsandbox/safety.py`.
- Tests assert the outcome and blocking gate, never a reason's wording.
- Visitor words: AWS term first, analogy in brackets; sentence case; contractions; never "tfsandbox".
- Gate name `Public address`; AWS term `public IP address`; analogy `return address`.
- `misplaced-blocks` also edits `hcl.py`, `unfold.py` and the README. If it merges first, rebase again.
- Python: `.venv/Scripts/python -m pytest -q`. Web: `npm test` in `web/`. Each worktree needs its own `.venv` with `pip install -e .`, or tests import another checkout's engine.

## Review Focus

1. The flag comes from a variable default or another resource's literal: same verdict as writing it out. (Task 2)
2. `count` servers with an Elastic IP on `aws_instance.web[0]`: only copy 0 arrives. (Task 4)
3. A server in a module with its Elastic IP in the root: arrives. (Task 4)
4. The `8.8.8.0/24` route written before or after the `0.0.0.0/0` one: same result. (Task 1)
5. A re-plan where the server already exists: the plan's own true or false is used. (Task 4)

---

### Task 1: The default route's own target

**Files:** Modify `tfsandbox/gates.py`, `tfsandbox/model.py`, `tfsandbox/challenge.py` (comment only). Test `tests/test_routes.py`, `tests/test_challenge.py`, `tests/test_gates.py`.

**Interfaces:** Produces `default_route_target(model, route_table) -> str | None`, same signature.

- [ ] **Step 1: Write failing tests** in `test_routes.py`, each inline and as `aws_route`, asserting `gate_gateway(...)` returns `(passed, kind)`:

| `0.0.0.0/0` route has | Table also has | Expect |
|---|---|---|
| no target | `8.8.8.0/24` → igw, written before; and after | `False, None` |
| `nat_gateway_id` = igw | – | `False, None` |
| `vpc_peering_connection_id` = igw | – | `False, None` |
| `gateway_id` = igw | – | `True, "two-way"` |
| `nat_gateway_id` = nat | – | `True, "outbound-only"` |
| `gateway_id` = nat | – | `True, "outbound-only"` |

Plan path, inline table whose `route` expression is `{"references": [...]}`:

  - `nat_gateway_id: ""`, `gateway_id` missing, refs `[nat, igw]` → igw.
  - `gateway_id: ""`, `nat_gateway_id` missing, refs `[igw, nat]` → nat.
  - `gateway_id: ""`, `nat_gateway_id` missing, refs `[igw]` → `False, None`.
  - both `""` → `False, None`.
  - `nat_gateway_id` missing, refs `[nat, nat2]` → `from_plan_dict` raises `PlanRefused`.

In `test_challenge.py`: `has_route` is not met for rows 1 and 2.

- [ ] **Step 2: Run them.** Expected: the blocked rows fail; the last three table rows already pass.
- [ ] **Step 3: Implement.** For a table not in `model.plan_inline_tables`: return `gateway_id` when it names an internet or NAT gateway, else `nat_gateway_id` when it names a NAT gateway, else `None`. For one that is: the attribute that is missing or non-empty says which kind to look for in `refs["route"]` (`gateway_id`: internet gateway first, then NAT; `nat_gateway_id`: NAT only). Raise the ambiguity `PlanRefused` in `from_plan_dict`, after `plan_inline_tables` is set. Correct the docstring and the `_leads_out` comment.
- [ ] **Step 4: Fix the three hand-built tests** in `test_gates.py` (`fails_private_nat`, `accepts_public_nat`, `seen_through_a_module_name`): give each a `0.0.0.0/0` route naming its gateway in the right attribute. Assertions stay.
- [ ] **Step 5: Run the whole Python suite.** Expected: all pass.
- [ ] **Step 6: Commit** `Engine: only the 0.0.0.0/0 route's own gateway counts as a way out`

### Task 2: Read the address settings exactly, or refuse

**Files:** Modify `tfsandbox/model.py`, `tfsandbox/hcl.py`, `tfsandbox/unfold.py`. Test: create `tests/test_public_address.py`.

**Interfaces:** Produces, in `model.py`: `ADDRESS_FLAGS = {"aws_instance": "associate_public_ip_address", "aws_subnet": "map_public_ip_on_launch"}` and `as_flag(value) -> bool | None` (raises `ValueError`). After loading, both flags are `True`, `False` or absent/`None`.

- [ ] **Step 1: Write failing tests.**
  - `as_flag`: `True`, `"true"` → `True`; `False`, `"false"` → `False`; `None` → `None`; `"yes"`, `1`, `[]` raise.
  - Browser path: a flag from `var.public` (default true), and from another subnet's literal flag, loads as `True`.
  - `"yes"` on either flag raises `HclError` kind `unsupported` with `address`, `file` and `line` set.
  - `launch_template` block with no flag raises the same way; with the flag set to true or false it loads.
  - `aws_eip_association` is in the model with `refs["instance_id"]`, not in `ignored`.
  - Plan path: a flag whose expression has `references` but no planned value raises `PlanRefused`; one with no expression loads. `launch_template` with no flag value raises `PlanRefused`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Add `aws_eip_association` to `SUPPORTED_TYPES`. Check in `unfold.py` after `resolve_attr_refs`, where `where` is at hand, so a borrowed literal is checked too. Mirror it in `from_plan_dict`.
- [ ] **Step 4: Run the whole Python suite.** Expected: all pass, and `SCORE.md` unchanged.
- [ ] **Step 5: Commit** `Engine: read a server's public address settings, or refuse them`

### Task 3: Give the examples' public servers an address

No verdict changes here, so a reviewer can check it alone.

**Files:** Modify `examples/{three-tier,guarded-db,broken-net,nacl-trap}/main.tf`, `examples/three-tier-modules/modules/network/main.tf`, `web/test/configs/{natpriv,twovpc}.tf`, `tests/_build.py`, `tests/fixtures/*.plan.json`, `web/test/*.scene.json`, and line numbers in tests that quote them.

- [ ] **Step 1: Save today's verdicts** (reachable and blocking gate for every car in every example, lesson and web config) to the scratchpad.
- [ ] **Step 2: Add `map_public_ip_on_launch = true`** to each subnet whose route table leads to an internet gateway. In `_build.py`: `public_net_tf`, `TWO_VPCS_TF` only if a test needs it, and `_NETWORK_TF`.
- [ ] **Step 3: Regenerate the three plan files** with `terraform plan` and `terraform show -json`. Diff each: only the flag, timestamps and version fields may change. If anything else does, edit the flag in by hand instead.
- [ ] **Step 4: Regenerate the six `scene.json` files** from their configs through `tfsandbox.web.run`, `indent=1`. Expected diff: line numbers only.
- [ ] **Step 5: Compare verdicts with Step 1.** Expected: identical. Run both suites. Expected: all pass.
- [ ] **Step 6: Commit** `Examples: give every public server a public address`

### Task 4: The public address check

**Files:** Modify `tfsandbox/gates.py`, `tfsandbox/reach.py`, `tfsandbox/scene.py`. Test `tests/test_public_address.py`, `tests/test_scene.py`, `tests/test_nat.py`.

**Interfaces:**
- Consumes `as_flag` guarantees from Task 2.
- Produces `gate_public_address(model: Model, instance: Resource, subnet: Resource) -> Gate`, name `"Public address"`, `subject=instance.address`.

- [ ] **Step 1: Write failing tests**, on `to_internet(model, server, 443)`:

| Server flag | Subnet flag | Elastic IP | Expect |
|---|---|---|---|
| unset | unset | none | blocked at `Public address` |
| unset | true | none | arrives |
| true | unset; false | none | arrives |
| false | true | none | blocked at `Public address` |
| false | false | `aws_eip.instance` | arrives |
| unset | unset | `aws_eip_association` | arrives |
| unset | unset | `aws_eip`, not attached | blocked at `Public address` |
| unset | unset | attached to another server | blocked at `Public address` |

Plus: a server behind a NAT gateway with no address arrives and never meets the gate; `between()` never meets it; the failing gate has a `fix` and the server as `subject`; Review Focus 2, 3 and 5. In `test_scene.py`, add the gate to `GATES` and `("public IP address", "return address")` to `AWS_THEN_ANALOGY`.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the gate in the spec's order, and call it in `to_internet` when `gateway_kind == "two-way"`. Fix text: `Set associate_public_ip_address = true on {instance}, or map_public_ip_on_launch = true on {subnet}.` When the server's own flag is false, name only the server. Explanation copy, exactly:
  - Reason: "This server has no public IP address. An internet gateway only carries traffic for servers that have one, because replies need a public address to come back to."
  - Analogy: "A public IP address is like the return address on a letter. The town gate is open, but with no return address the internet has nowhere to send the reply."
- [ ] **Step 4: Update `test_scene.py`'s list of the first gates' subjects** for broken-net `web`: the server now sits between the gateway and the security group.
- [ ] **Step 5: Run the Python suite and repeat Task 3's verdict comparison.** Expected: all pass, identical verdicts.
- [ ] **Step 6: Commit** `Engine: a server needs a public address to use an internet gateway`

### Task 5: Show the check on the page

**Files:** Modify `web/src/board.ts`, `web/src/panel.ts`, `web/src/layout.ts`, `README.md`, `web/test/*.scene.json`. Test `web/test/{board,panel,layout,copy}.test.mjs`.

- [ ] **Step 1: Write failing tests.**
  - `INTERNET_STATIONS` has `["Public address", "public IP address", "return address"]` right after `Gateway`.
  - An internet gateway trip passes it and skips the two NAT stations; a NAT trip skips it and passes both.
  - `GATE_STOP["Public address"] === "cityGate"`.
  - `verdictLine` gives `✕ Blocked: web has no public IP address (return address)`.
  - The panel for natpriv `app` → internet has no "Public IP address" step; for guarded-db `web` it does.
- [ ] **Step 2: Run `npm test`.** Expected: these fail.
- [ ] **Step 3: Implement** the three source changes and regenerate the scene files. Correct existing counts in `board.test.mjs` (the slices and `Array(5)`), and its NAT test, which now passes every station except the new one.
- [ ] **Step 4: Update the README:** the gate table (`gateway → (through an internet gateway only: public IP address)`), the analogy list, and the panel paragraph.
- [ ] **Step 5: Run both suites.** Expected: all pass.
- [ ] **Step 6: Look at it in the browser.** Build and serve `web/dist`. In Your Terraform, paste three-tier without its flag: web → internet : 443 shows the new step, a ✕ at the town gate, and the server's block highlighted. Put the flag back: it arrives. Finish the first lesson and its challenge.
- [ ] **Step 7: Commit** `Page: show the public address check`

### Task 6: Review and pull request

- [ ] **Step 1:** Fresh reviewer on the whole branch; fix what's real.
- [ ] **Step 2:** Rebase on `origin/master`, run both suites again, push, and open a pull request. It has no issue to close, so say it's a Lane A follow-up to #25. Never merge.
