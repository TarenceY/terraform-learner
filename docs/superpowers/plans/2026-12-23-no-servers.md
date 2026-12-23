# No servers yet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A project with a VPC or subnets but no `aws_instance` draws its map, and the page says why there are no connections.

**Architecture:** `web.run` returns `empty` only when there's no VPC, subnet or server. The page reads "no servers" from `scene.buildings.length === 0`; the scene JSON keeps its shape.

**Tech Stack:** Python 3.11+, pytest; TypeScript, `node --test`, jsdom.

**Spec:** `docs/superpowers/specs/2026-12-23-no-servers-design.md`

## Global Constraints

- Visitor words are exactly the spec's.
- Saved scenes of existing examples don't change.
- `scene.py`, `layout.ts`, `city.ts` and `plain.ts` shouldn't need changes. If a test says otherwise, fix the cause there.

## Review Focus

1. The last server is deleted while its connection is selected: the selection, filter and room all let go. (Task 2)
2. A subnet whose VPC isn't in the text, with no servers: drawn under "No VPC". (Task 1)
3. A lesson or challenge whose server was deleted: its goal is unmet and says the server is gone. (Task 1)
4. An added connection (extra probe) to a deleted server, with no servers left: skipped, not a crash. (Task 1)
5. A fence clicked on a map with no servers: its rules show, not "No connections yet". (Task 2)

---

### Task 1: The engine returns a scene

**Files:** Modify `tfsandbox/web.py`. Create `web/test/two-az.scene.json`. Test `tests/test_web.py`.

**Interfaces:** Produces `two-az.scene.json`, the scene of `tests/corpus/ai-two-az/main.tf`.

- [x] **Step 1: Write failing tests.**
  - `ai-two-az`: one city with gate `aws_internet_gateway.igw`; districts `aws_subnet.public[0]` and `[1]`, both `public`; `buildings == cars == []`; equal to the saved fixture.
  - A VPC alone: `ok`, one city, no districts.
  - A subnet with `vpc_id = "vpc-123"`: `ok`, district in city `(no VPC)`.
  - Extra probe from `aws_instance.gone`, network only: `ok`, no cars.
  - Trip goal for `aws_instance.gone`, network only: `met` is false, `note` is set.
  - `empty` for a lone `aws_security_group`, a lone `aws_s3_bucket` and blank text. Point the three existing `empty` tests at a security group.
- [x] **Step 2:** Run `pytest tests/test_web.py`. The new `ok` tests fail with `empty`.
- [x] **Step 3:** In `run`, return `empty` only if the model has none of `aws_vpc`, `aws_subnet`, `aws_instance`. Fix the module docstring. Save the fixture.
- [x] **Step 4:** Whole Python suite passes.
- [x] **Step 5:** Commit `Engine: draw a network that has no servers yet`.

### Task 2: The page says there are no servers

**Files:** Modify `web/src/connections.ts`, `web/src/panel.ts`, `web/src/main.ts`, `web/style.css`, `README.md`. Test `web/test/connections.test.mjs`, `panel.test.mjs`, `view.test.mjs`, `copy.test.mjs`, new `noServers.test.mjs`.

**Interfaces:** Consumes `two-az.scene.json`. `renderConnections` and `renderPanel` keep their signatures.

- [x] **Step 1: Write failing tests.**
  - `renderConnections` with two-az: the spec's sentence, no `table`, no `.count`.
  - `renderPanel(el, null, two-az, {})`: heading "No connections yet". With fence details: the fence's title instead. With `scene` null: still "Pick a connection".
- [x] **Step 2:** Run them; they fail on the old words.
- [x] **Step 3:** Implement both. In `main.ts`, hide `details.add` when the drawn scene has no buildings, and fix the comment on the `empty` branch.
- [x] **Step 4: Pin what already works.** `reconcile` against two-az clears selection, server filter, turnstile and room. Both views draw two-az (two subnets, one gate) and a VPC alone with finite coordinates. Add two-az to the copy test's map-label check.
- [x] **Step 5:** README: one sentence under the connections part.
- [x] **Step 6:** `npm test` passes. Check in a browser: two-az, three-tier, a VPC alone, a lone bucket, and deleting then restoring the last server.
- [x] **Step 7:** Commit `Page: say there are no servers yet instead of an empty table`.
