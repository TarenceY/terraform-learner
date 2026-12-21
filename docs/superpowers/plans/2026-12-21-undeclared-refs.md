# Refuse Plain References to Undeclared Resources Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A plain reference such as `subnet_id = aws_subnet.nope.id` is refused by name,
with file and line, instead of drawing a misleading map (issue #12).

**Architecture:** `expr._resource` already calls `_must_be_declared` for indexed and splat
references. Call it for every reference, so every place the map reads is checked in
the module where the reference is written. Refusals keep the existing `unsupported`
kind, so the web panel doesn't change.

**Tech Stack:** Python 3 (`tfsandbox`, runs in Pyodide), pytest, python-hcl2 8.2.0, lark 1.3.1.

**Spec:** `docs/superpowers/specs/2026-12-21-undeclared-refs-design.md`

## Global Constraints

- Refuse, never guess: an undeclared resource reference must never be drawn.
- Message wording, exactly as #41 already produces it:
  `"<attr>" on <address> uses <type>.<name>, which isn't declared in <module display>.`
  (`the root module` for the root, the module folder otherwise.)
- Error kind stays `"unsupported"`. No change to `web/src/types.ts` or the panel.
- A declared resource that CloudVane doesn't draw (an `aws_s3_bucket`) is never refused.
- Only places the map reads are checked. Unused outputs, `depends_on` and unused locals are out of scope.
- The CLI over `terraform plan` JSON (`model.from_plan_dict`, `load_plan`) is unchanged.
- No model names in commits, PRs or code. Commit trailer is exactly `Co-Authored-By: Claude <noreply@anthropic.com>`.
- Setup: `pip install python-hcl2==8.2.0 lark==1.3.1 pytest`; `cd web && npm ci`.

## Review Focus

1. **An attribute the map ignores** (`tags = { B = aws_s3_bucket.nope.id }`): must still
   refuse, because `Undeclared` is checked before `COSMETIC_ATTRS` swallows errors in
   `hcl._convert_resource`. Pinned by `test_typo_in_tags_is_refused` (Task 1).
2. **A typo inside a child module's output, read by the root**: must refuse and name
   the module where the typo is (`which isn't declared in net.`). Pinned by
   `test_typo_in_module_output_names_that_module` (Task 1).
3. **A root resource referenced from inside a child module** (Terraform has no
   cross-module references): must refuse and name the child module. Pinned by
   `test_root_resource_used_in_child_module_is_refused` (Task 1).
4. **A plain reference to a `for_each` resource**: now refused with the existing
   `for_each on <type>.<name>` message, because `_must_be_declared` carries that check.
   Pinned by `test_plain_reference_to_for_each_resource_is_refused` (Task 1).
5. **A plan-JSON model with a dangling NAT reference**: the "isn't in this plan" gate
   must keep working on that path. Pinned by the rewritten NAT test (Task 1).

---

### Task 1: Check every resource reference is declared

**Files:**
- Modify: `tfsandbox/expr.py` (`_resource`)
- Modify: `tfsandbox/unfold.py` (comment on `_Instance.resource`, which says "the gates stop on it")
- Create: `tests/test_undeclared.py`
- Modify: `tests/test_nat.py` (`test_dangling_nat_reference_stops_instead_of_crashing`)
- Modify: `README.md` (both refusal paragraphs: the browser-page bullet near "naming the construct, file and line" and the "It refuses, with a "not supported yet" message" paragraph)

**Interfaces:**
- Consumes: `expr._must_be_declared(type_: str, name: str, scope: Scope) -> None` (raises
  `Undeclared` or `Unsupported("for_each on …")`); `tfsandbox.unfold.model_from_files(files: dict[str, str])`;
  `tfsandbox.web.run(files_json: str, probes_json: str = "[]") -> str`; `tfsandbox.model.Model(resources: dict[str, Resource])`.
- Produces: no new names. Behaviour: `_resource` raises `Undeclared` for any undeclared reference, plain or not.

- [ ] **Step 1: Write the failing tests in `tests/test_undeclared.py`**

Fixture (10 lines, so the server block starts on line 11):

```python
BASE = ('resource "aws_vpc" "v" {\n  cidr_block = "10.0.0.0/16"\n}\n'
        'resource "aws_subnet" "a" {\n  vpc_id     = aws_vpc.v.id\n  cidr_block = "10.0.1.0/24"\n}\n'
        'resource "aws_s3_bucket" "logs" {\n  bucket = "logs"\n}\n')

def server(lines):
    return BASE + ('resource "aws_instance" "app" {\n  ami           = "ami-1"\n'
                   '  instance_type = "t3.micro"\n' + lines + '}\n')

ROOT_MSG = '"{attr}" on aws_instance.app uses {ref}, which isn\'t declared in the root module.'
```

Use a `_refusal(files)` helper like `tests/test_unfold.py:273` (raises `HclError`,
asserts `kind == "unsupported"`). Tests and their assertions:

- `test_plain_typo_is_refused_with_its_line`: `server('  subnet_id = aws_subnet.nope.id\n')`
  → `e.message == ROOT_MSG.format(attr="subnet_id", ref="aws_subnet.nope")`, `e.file == "main.tf"`, `e.line == 11`,
  `e.address == "aws_instance.app"`.
- `test_typo_in_a_list_is_refused`: `subnet_id = aws_subnet.a.id` plus
  `vpc_security_group_ids = [aws_security_group.nope.id]` → message equals
  `ROOT_MSG.format(attr="vpc_security_group_ids", ref="aws_security_group.nope")`.
- `test_typo_in_literal_attribute_is_refused`: `subnet_id = aws_subnet.a.id` plus
  `availability_zone = aws_subnet.nope.availability_zone` → message equals
  `ROOT_MSG.format(attr="availability_zone", ref="aws_subnet.nope")`.
- `test_typo_in_tags_is_refused`: `subnet_id = aws_subnet.a.id` plus
  `tags = { B = aws_s3_bucket.nope.id }` → message equals `ROOT_MSG.format(attr="tags", ref="aws_s3_bucket.nope")`.
- `test_typo_through_a_local_is_refused`: `server('  subnet_id = local.s\n') + 'locals {\n  s = aws_subnet.nope.id\n}\n'`
  → message equals `ROOT_MSG.format(attr="subnet_id", ref="aws_subnet.nope")`.
- `test_typo_in_count_is_refused`: `count = length([aws_subnet.nope.id])`, with
  `subnet_id = aws_subnet.a.id` → `"aws_subnet.nope, which isn't declared in the root module" in e.message`
  and `'"count" on aws_instance.app' in e.message`.
- `test_typo_in_module_output_names_that_module`: files
  `{"main.tf": 'module "net" {\n  source = "./net"\n}\n' + server('  subnet_id = module.net.sid\n'),
  "net/main.tf": 'output "sid" {\n  value = aws_subnet.nope.id\n}\n'}` → message ends with
  `"uses aws_subnet.nope, which isn't declared in net."`.
- `test_root_resource_used_in_child_module_is_refused`: files
  `{"main.tf": BASE + 'module "web" {\n  source = "./web"\n}\n', "web/main.tf": 'resource "aws_instance" "app" {\n  ami = "a"\n  instance_type = "t3.micro"\n  subnet_id = aws_subnet.a.id\n}\n'}`
  → `e.message == '"subnet_id" on module.web.aws_instance.app uses aws_subnet.a, which isn\'t declared in web.'`,
  `e.file == "web/main.tf"`.
- `test_plain_reference_to_for_each_resource_is_refused`: add
  `resource "aws_subnet" "many" {\n  for_each = toset(["x"])\n  vpc_id = aws_vpc.v.id\n  cidr_block = "10.0.2.0/24"\n}\n`
  and `subnet_id = aws_subnet.many.id` → `"for_each on aws_subnet.many" in e.message`.
  (If `for_each` on the subnet is refused first for its own reasons, assert on whichever
  refusal comes and keep the test: what matters is that no map is drawn.)
- `test_declared_but_undrawn_resource_goes_through`: `subnet_id = aws_subnet.a.id` plus
  `tags = { B = aws_s3_bucket.logs.id }` → `model_from_files` returns, and
  `result.model.get("aws_instance.app")` is not None.
- `test_web_run_reports_kind_file_and_line`: `json.loads(web.run(json.dumps({"main.tf": server('  subnet_id = aws_subnet.nope.id\n')})))`
  → `ok is False`, `error["kind"] == "unsupported"`, `error["file"] == "main.tf"`, `error["line"] == 11`,
  `"aws_subnet.nope" in error["message"]`.

- [ ] **Step 2: Run them to make sure the new refusals fail**

Run: `python -m pytest -q tests/test_undeclared.py`
Expected: the plain, list, literal, tags, local, count, module-output, child-module and
web tests FAIL (no `HclError` raised, or `ok` is true). `test_declared_but_undrawn_resource_goes_through` passes.

- [ ] **Step 3: In `tfsandbox/expr.py` `_resource`, call `_must_be_declared(type_, name, scope)` for every reference**

Call it once, right after the `address is None` check, and drop the now-redundant call
inside the `idx`/`splat` branch. Nothing else in `_resource` changes. In
`tfsandbox/unfold.py`, rewrite the comment on `resource()`: the address is always
built, and an undeclared name is refused when it's read (`expr._must_be_declared`).

- [ ] **Step 4: Run the new tests**

Run: `python -m pytest -q tests/test_undeclared.py`
Expected: all PASS.

- [ ] **Step 5: Rewrite the NAT dangling test in `tests/test_nat.py`**

Keep the test name. Build the dangling model without HCL: take the guarded-db model
(`model`, already built at the top of the file) and remove the NAT gateway, e.g.
`Model({a: r for a, r in model.resources.items() if r.type != "aws_nat_gateway"})`.
That's the shape a plan can produce. Keep the existing assertions
(`not v.reachable`, `blocked_at.name == "NAT subnet route"`, `"isn't in this plan" in detail`,
`blocked_at.subject == "aws_route_table.app_nat"`), changing only the expected NAT
address in `detail` to the removed one. Add
`test_typo_in_nat_reference_is_refused`: `model_from_hcl` on the same `natt` swap raises
`HclError` with `"aws_nat_gateway.natt, which isn't declared in the root module" in message`.

- [ ] **Step 6: Run the full Python suite**

Run: `python -m pytest -q`
Expected: all pass (429 + the new tests). `tests/corpus` ratchet unchanged; if `SCORE.md` or
`passing.txt` would change, stop and report rather than editing them.

- [ ] **Step 7: Update the README**

In both refusal paragraphs, add one plain sentence: a reference to a resource that isn't
declared (a typo such as `aws_subnet.nope.id`) is refused, naming it, the file and the line.
A resource that is declared but not drawn (an S3 bucket) is still fine to reference.
No "coming soon".

- [ ] **Step 8: Run the web suite**

Run: `cd web && npm test`
Expected: 612 pass (nothing in `web/` changed; this guards against fixtures that embed engine output).

- [ ] **Step 9: Commit**

```bash
git add tfsandbox/expr.py tfsandbox/unfold.py tests/test_undeclared.py tests/test_nat.py README.md
git commit -m "Refuse plain references to undeclared resources (#12)

Co-Authored-By: Claude <noreply@anthropic.com>"
```

### Task 2: Browser check and ship

**Files:** none changed (screenshot goes in the scratchpad, not the repo).

- [ ] **Step 1: Browser check with the real engine, offline**

Serve the built page and open it with Playwright, routing
`https://cdn.jsdelivr.net/pyodide/v314.0.8/full/` to `web/node_modules/pyodide/` and answering
micropip's PyPI requests with locally `pip download`ed python-hcl2==8.2.0 and lark==1.3.1
wheels (correct sha256). Paste a project with `subnet_id = aws_subnet.nope.id`.
Expected: the error panel shows the message from Task 1 with `main.tf` and its line; no map.
Then fix the typo to `aws_subnet.a.id` and add `tags = { B = aws_s3_bucket.logs.id }`.
Expected: the map draws. Take one screenshot of each at deviceScaleFactor 2.

- [ ] **Step 2: Push and open the PR**

Push `claude/undeclared-refs`. Open a PR against `master` (mirror any PR template),
link #12, include both screenshots, end with the attribution lines.

- [ ] **Step 3: Update issues**

Comment on #12 with what shipped (plain references now refused; unused outputs and
`depends_on` remain out of scope) and tick item 1 in roadmap issue #52.
