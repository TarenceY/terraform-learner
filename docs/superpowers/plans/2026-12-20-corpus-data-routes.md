# Beginner corpus, `data` blocks and `aws_route` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure how much beginner Terraform CloudVane accepts (a scored corpus), then accept `data` blocks and `aws_route` resources so that number goes up.

**Architecture:** A pytest runs every snippet folder in `tests/corpus/` through `unfold.model_from_files` and writes a scoreboard with a ratchet. `data` references become a dedicated `Unsupported` subclass that cosmetic attributes drop and other attributes refuse by name. A new `tfsandbox/routes.py` folds each `aws_route` into its route table on both the HCL path and the plan-JSON path. The gateway gate reads the 0.0.0.0/0 route's own target.

**Tech Stack:** Python 3 (runs under Pyodide in the browser), python-hcl2 8.2.0, pytest; web is TypeScript/Vite (only the README changes on the web side).

**Spec:** `docs/superpowers/specs/2026-12-20-corpus-data-routes-design.md`

## Global Constraints

- Rule: refuse, never guess. Every new refusal names the construct, and comes with file, line and module (`HclError(kind="unsupported", …)`).
- Conditionals, `count`, `for_each`, `dynamic`, `[ ]` indexing (outside a `data.` reference) and splats stay refused.
- No model names in commits, code or docs. The commit trailer is exactly `Co-Authored-By: Claude <noreply@anthropic.com>`.
- Corpus files are copied **unedited**. Only snippets whose licence allows copying (MPL-2.0, MIT, Apache-2.0, BSD, CC0, Unlicense) are used.
- The README and home page claim only what works today: no "coming soon".
- `python -m pytest -q` and `cd web && npm test` pass at every commit; the build works on Node ^20.19 || >=22.13.

## Review Focus

1. A `data` reference with an index or deeper attributes (`data.aws_availability_zones.az.names[0]`) in a traffic attribute must be refused as a *data source*, not as "an index expression". Owned by Task 3.
2. A `data` value passed through a module argument or a local must stay unknown: dropped if it lands in `ami` in the child, refused (child's file and line) if it lands in `subnet_id`. Owned by Task 3.
3. An `aws_route` inside a module, and one whose `route_table_id` comes from another module's output, must fold onto the right full address. Owned by Task 4.
4. A table whose first route is not 0.0.0.0/0 (e.g. a 10.1.0.0/16 route to a NAT, then 0.0.0.0/0 to an internet gateway) must be judged by the 0.0.0.0/0 route's target. This changes current behaviour on purpose. Owned by Task 4.
5. A corpus snippet that crashes the engine (any exception that isn't `HclError`) must fail the suite loudly, never be scored as a refusal. Owned by Task 2.

---

### Task 1: Collect fresh AI answers (controller, not a builder)

The controller does this itself, because a builder subagent can't start other sessions.

**Files:**
- Create: `tests/corpus/ai-<slug>/` × 6, each with the answer's files and a `SOURCE.md`

- [ ] **Step 1: Dispatch six fresh general-purpose subagents (one per prompt) with nothing but the prompt.** Give them no repo, no CloudVane context, and tell them not to use tools. Prompts:
  1. `ai-vpc-web`: "Write Terraform for AWS: a VPC with a public subnet and a web server I can reach over HTTP."
  2. `ai-ec2-ssh`: "Give me Terraform to launch an Ubuntu EC2 instance on AWS that I can SSH into."
  3. `ai-public-private`: "Terraform for an AWS VPC with a public and a private subnet, a NAT gateway, and an EC2 instance in each."
  4. `ai-three-tier`: "Write a beginner-friendly Terraform config for a 3-tier architecture on AWS (web, app, database subnets with security groups)."
  5. `ai-bastion`: "How do I set up a bastion host in AWS with Terraform so I can reach a private instance?"
  6. `ai-two-az`: "Terraform code for a VPC across two availability zones with public subnets and an internet gateway."
- [ ] **Step 2: Save each answer unedited.** Each fenced HCL block goes to the file the answer names (default `main.tf`; a block labelled `variables.tf` / `outputs.tf` / `terraform.tfvars` goes to that name). If the answer suggests running it with `-var`, save it as given; don't add a tfvars. `SOURCE.md` holds the prompt, "fresh AI answer, no project context", the date, and the answer's prose verbatim below a `---`.
- [ ] **Step 3: Commit**

```bash
git add tests/corpus/ai-*
git commit -m "Corpus: six fresh AI answers to beginner prompts" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

### Task 2: Real snippets, scoreboard and ratchet

**Files:**
- Create: `tests/corpus/<slug>/` × 10–14 (real sources), `tests/test_corpus.py`, `tests/corpus/SCORE.md`, `tests/corpus/passing.txt`, `tests/corpus/README.md` (5 lines: what this is and how to add a snippet)

**Interfaces:**
- Consumes: `tfsandbox.unfold.model_from_files(files: dict[str, str]) -> HclResult`, `tfsandbox.hcl.HclError` (`.kind`, `.message`, `.file`, `.line`)
- Produces: `tests/test_corpus.py::score_snippet(folder: Path) -> tuple[bool, str]` (went through, line text), `blocker_kind(err: HclError) -> str`; env var `UPDATE_CORPUS=1` rewrites SCORE.md

- [ ] **Step 1: Fetch 10–14 real snippets from raw.githubusercontent.com.** Reachable and checked: `hashicorp-education/learn-terraform-{resources,variables,count,for-each,modules-create}` (branch `main`) and `hashicorp-education/learn-terraform-get-started-aws`. Find more in beginner course repos and AWS/registry examples, aiming at the classic beginner shapes (EC2 + SG, VPC + public subnet, public/private + NAT, `aws_route` style). Check each repo's licence file (`LICENSE`, `LICENSE.md`, `LICENSE.txt`) before copying. Skip a repo with no allowed licence. Copy only the `.tf` / `.tfvars` files of the AWS networking/EC2 part, unedited, keeping their relative paths (module folders included). Write `SOURCE.md` with the URL at a commit SHA if you can see one (else the branch), the licence, today's date and one line on what it is.
- [ ] **Step 2: Write the failing test `tests/test_corpus.py`**

```python
def test_every_snippet_has_a_source():        # each folder has SOURCE.md and ≥1 .tf
def test_engine_never_crashes_on_corpus():    # model_from_files raises only HclError; any other exception fails naming the folder
def test_passing_snippets_still_pass():       # every name in passing.txt goes through
def test_new_passes_are_recorded():           # a snippet that goes through but isn't in passing.txt fails: "add <name> to tests/corpus/passing.txt"
def test_score_is_current():                  # rendered score == committed SCORE.md; with UPDATE_CORPUS=1 writes it and passes
def test_blocker_kind():                      # parametrized over messages → kinds below
```

The engine gets the folder's `.tf` and `.tfvars` files, keyed by their path relative to the snippet folder (never `SOURCE.md`). "Goes through" means no `HclError`. If the model has no `aws_instance`, the line reads `goes through (no servers to draw)`, and it still counts as going through.

`blocker_kind` checks in this order and returns the first match: kind `parse` → `parse`; message contains `"data"` block / `data source` → `data`; `aws_route ` → `aws_route`; `"count"` → `count`; `"for_each"` → `for_each`; `"dynamic"` → `dynamic`; `conditional` → `conditional`; `the function` → `function`; `Registry` or `can't download` → `remote module`; otherwise `other`.

SCORE.md layout:

```
# Corpus score

**7 / 18 go through**

| Blocker | Snippets |
|---|---|
| data | 5 |
...

| Snippet | Result |
|---|---|
| ai-ec2-ssh | refused (main.tf line 12): "data" blocks (data.aws_ami.ubuntu) aren't supported yet. … |
| learn-terraform-resources | goes through |
```

Rows are sorted by snippet name; blockers by count, highest first, then by name.

- [ ] **Step 3: Run it to verify it fails.** Run `python -m pytest tests/test_corpus.py -q`. Expected: FAIL (no SCORE.md / passing.txt yet).
- [ ] **Step 4: Implement the helpers, then generate:** `UPDATE_CORPUS=1 python -m pytest tests/test_corpus.py -q`. Then put the passing names into `passing.txt`, one per line, sorted.
- [ ] **Step 5: Run the full suite.** Run `python -m pytest -q`. Expected: all pass. If `test_engine_never_crashes_on_corpus` fails, **stop and report the crash** to the controller. Don't fix the engine in this task, and don't drop the snippet.
- [ ] **Step 6: Commit** (this is the "before" score)

```bash
git add tests/corpus tests/test_corpus.py
git commit -m "Corpus: real beginner snippets and a scoreboard with a ratchet" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

### Task 3: Accept `data` blocks

**Files:**
- Modify: `tfsandbox/expr.py`, `tfsandbox/unfold.py`, `tfsandbox/hcl.py`
- Test: `tests/test_expr.py`, `tests/test_unfold.py`, `tests/test_hcl.py`

**Interfaces:**
- Produces (expr.py): `class DataSource(Unsupported)` with `.address: str` (e.g. `"data.aws_vpc.default"`) and `.what == f"a data source ({address})"`; `class Undeclared(Unsupported)`, a refusal that cosmetic attributes must **not** swallow; `Scope.data(type_: str, name: str) -> None`, which raises one of the two.
- Produces (unfold.py): `_Instance.data_blocks: set[tuple[str, str]]`

- [ ] **Step 1: Write failing tests**

```python
# test_expr.py: the parser accepts data traversals with attrs and [ ] after them
@pytest.mark.parametrize("src", ["${data.aws_ami.x.id}", "${data.aws_availability_zones.az.names[0]}",
                                 '"${data.aws_ami.x.id}-tag"'])
def test_data_reference_raises_data_source(src):   # scope.data raises DataSource("data.<t>.<n>"); assert e.address == "data.aws_ami.x" / "data.aws_availability_zones.az"

# test_unfold.py
def test_data_in_cosmetic_attr_is_dropped():         # data "aws_ami" "u" {...}; instance ami = data.aws_ami.u.id; availability_zone = data.aws_availability_zones.az.names[0] → values["ami"] is None, values["availability_zone"] is None, model builds
def test_data_in_traffic_attr_is_refused_by_name():  # subnet vpc_id = data.aws_vpc.default.id → HclError unsupported; message == '"vpc_id" on aws_subnet.a uses a data source (data.aws_vpc.default), which CloudVane can\'t look up. Write the value out, or create the resource yourself.'; file/line of the subnet
def test_data_index_in_traffic_attr_names_data_source():  # subnet_id = data.aws_subnets.x.ids[0] → message contains "data source (data.aws_subnets.x)"
def test_undeclared_data_is_refused_even_in_cosmetic():   # ami = data.aws_ami.nope.id with no data block → refused; message contains "data.aws_ami.nope" and "isn't declared"
def test_data_through_module_arg():                  # root passes ami = data.aws_ami.u.id and subnet_id = data.aws_subnet.s.id to ./web; child ami → None; child subnet_id → refused with file "web/main.tf" and the child's line
def test_data_through_local():                       # local.ami = data.aws_ami.u.id used in ami → None
def test_duplicate_data_block_is_refused():          # two data "aws_ami" "u" → "declared twice"
```

Remove the `data` case from `test_module_and_data_unsupported` in `tests/test_hcl.py` (keep the module case), and update the `data` row in `tests/test_expr.py:82` to the new behaviour.

- [ ] **Step 2: Run the tests to verify they fail.** Run `python -m pytest tests/test_expr.py tests/test_unfold.py tests/test_hcl.py -q`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**
  - expr.py `ident()`: when `parts[0] == "data"`, after `data.<type>.<name>` consume any further `.attr` and `[ <expr> ]` steps (skip the index expression's tokens without evaluating them), then return node `("data", type, name)`. `_eval` calls `scope.data(type, name)`. `data` with fewer than 3 parts → `Unsupported("a data source")`.
  - `_Instance.data(type_, name)`: if `(type_, name)` isn't in `data_blocks`, raise `Undeclared(f"data.{type_}.{name}, which isn't declared in {_display(self.dir)}")`; otherwise raise `DataSource(f"data.{type_}.{name}")`. `_EmptyScope.data` raises `Unsupported("a data source")`.
  - `_declare_all` records data blocks through `_declare("data", f"{type}.{name}", …)` (add `"data": f"`data.{name}`"` to the `what` map); `_read_instance` no longer refuses them, and their bodies are never evaluated.
  - hcl.py `_convert_resource`: in the cosmetic branch, re-raise `Undeclared` as a refusal (`refused_value`-style, `"isn't declared"` wording kept). A `DataSource` in a non-cosmetic attr raises the exact message in the test above.
- [ ] **Step 4: Run the tests to verify they pass.** Run `python -m pytest -q`. Expected: all pass, except `test_corpus.py::test_new_passes_are_recorded` / `test_score_is_current` if snippets now go through. Then run `UPDATE_CORPUS=1 python -m pytest tests/test_corpus.py -q`, add the new names to `passing.txt`, and re-run everything until it is green.
- [ ] **Step 5: Update README** (`README.md` "What it understands" and the Your Terraform bullet): `data` blocks are read but never looked up. A `data.` value is fine in names, tags, `ami`, `instance_type`, `availability_zone` and similar, and is refused anywhere it would change how traffic flows. Remove `data` blocks from the refused lists.
- [ ] **Step 6: Commit**

```bash
git add tfsandbox tests README.md
git commit -m "Accept data blocks: unknown in cosmetic attributes, refused by name elsewhere" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

### Task 4: Fold `aws_route` into its route table

**Files:**
- Create: `tfsandbox/routes.py`
- Modify: `tfsandbox/hcl.py` (types), `tfsandbox/unfold.py`, `tfsandbox/model.py`, `tfsandbox/cli.py`, `tfsandbox/watch.py` (if it builds models from plans), `tfsandbox/gates.py`, `tfsandbox/scene.py`
- Test: `tests/test_routes.py` (new), `tests/test_hcl.py`, `tests/test_gates.py`

**Interfaces:**
- Produces (routes.py): `class RouteError(ValueError)` with `.message: str`, `.address: str` (the `aws_route` to point at); `fold_routes(model: Model) -> Model`
- Produces (gates.py): `default_route_target(model: Model, route_table: Resource) -> str | None`

- [ ] **Step 1: Write failing tests** (`tests/test_routes.py` builds HCL with `model_from_hcl` / `model_from_files`; the plan-path cases use `_build.model_of` and `from_plan_dict` on a small hand-written plan dict)

```python
def test_aws_route_and_inline_route_give_same_verdict():  # same network written both ways → identical to_internet() verdicts for every instance/port 443,80,22
def test_folded_route_shape():          # aws_route r: route_table_id=rt.id, destination_cidr_block="0.0.0.0/0", gateway_id=igw.id → model.get("aws_route_table.rt").values["route"] == [{"cidr_block": "0.0.0.0/0", "gateway_id": "aws_internet_gateway.igw"}]; "aws_internet_gateway.igw" in refs["route"]; model.get("aws_route.r") is None
def test_two_aws_routes_one_table():    # 10.1.0.0/16 → nat, 0.0.0.0/0 → igw (in that order) → gateway gate says internet gateway (two-way)
def test_mixing_styles_is_refused():    # rt has route {} and aws_route.r points at it → HclError unsupported; message == "aws_route_table.rt has route blocks inside it, and aws_route.r adds a route to it too. Terraform says not to mix the two styles: use one or the other."; address "aws_route.r"; file/line of aws_route.r
def test_route_to_missing_table_is_refused():  # route_table_id = "rtb-123" → message == "aws_route.r doesn't point at a route table in your project. Set route_table_id to an aws_route_table, like aws_route_table.public.id."
def test_aws_route_in_module():         # ./net has rt + aws_route → folds onto "module.net.aws_route_table.rt"
def test_aws_route_table_from_module_output():  # root aws_route route_table_id = module.net.rt_id → folds onto module.net.aws_route_table.rt
def test_fold_on_plan_path():           # plan dict with aws_route (values: destination_cidr_block; configuration refs: route_table_id → aws_route_table.rt, gateway_id → aws_internet_gateway.igw) → from_plan_dict model has route [{"cidr_block": "0.0.0.0/0", "gateway_id": "aws_internet_gateway.igw"}]
# test_gates.py
def test_gateway_gate_reads_default_routes_own_target():  # inline routes: first 10.1.0.0/16 → nat, then 0.0.0.0/0 → igw → passes as two-way (today it says NAT)
```

Remove the `AWS_ROUTE_TF` row from `test_unsupported_is_named` in `tests/test_hcl.py`.

- [ ] **Step 2: Run the tests to verify they fail.** Run `python -m pytest tests/test_routes.py tests/test_gates.py tests/test_hcl.py -q`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**
  - hcl.py: move `aws_route` from `UNSUPPORTED_TYPES` to `SUPPORTED_TYPES`.
  - routes.py `fold_routes`: for each `aws_route` in address order, the table is `refs["route_table_id"][0]` and must be an `aws_route_table` in the model, else raise `RouteError`. If the table's own `values["route"]` is a non-empty list and the table hasn't received folded routes, raise the mixing `RouteError`. Build the route dict: `destination_cidr_block` → `cidr_block`, `destination_ipv6_cidr_block` → `ipv6_cidr_block`, every other attr except `route_table_id` copied. Where the aws_route has `refs[attr]` and the value isn't already that address, set the value to `refs[attr][0]` (the plan path has no addresses in values). Append it to the table's `route` and add the target refs to the table's `refs["route"]` without duplicates. Return a new `Model` without the `aws_route`s (`Resource` is frozen: build new ones).
  - unfold.py `model_from_files`: call `fold_routes` on the built model; turn a `RouteError` into `HclError("unsupported", e.message, address=e.address)` with the file/line/module of that `aws_route` (keep the `Where` of each pending resource by address). `spans` keeps the `aws_route`'s entry.
  - model.py `from_plan_dict`: return `fold_routes(model)` (import inside the function if needed to avoid a cycle). cli.py `_load_model_or_explain` (and watch.py, if it calls `from_plan_dict`): catch `RouteError`, print `e.message` to stderr and return exit code 1, as the other branches do.
  - gates.py `default_route_target`: take the 0.0.0.0/0 route dict. If its `gateway_id` or `nat_gateway_id` is a str naming an `aws_internet_gateway` / `aws_nat_gateway` (`is_type`), return it; otherwise fall back to `model.ref(route_table.address, "route")`. Use it in `gate_gateway` and in scene.py `_exit` (`via`).
- [ ] **Step 4: Run the tests to verify they pass.** Run `python -m pytest -q`, including `tests/test_parity.py` (unchanged, still green). Then run `UPDATE_CORPUS=1 python -m pytest tests/test_corpus.py -q`, update `passing.txt`, and re-run until green.
- [ ] **Step 5: Update README:** `aws_route` joins the supported list ("a separate `aws_route` is read as a route on its table; a table can't use both styles"), and leaves the refused examples.
- [ ] **Step 6: Commit**

```bash
git add tfsandbox tests README.md
git commit -m "Fold aws_route into its route table; judge the gateway by the 0.0.0.0/0 route's own target" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

### Task 5: Check it in the browser and finish (controller)

- [ ] **Step 1:** Run `cd web && npm test && npm run build`. Expected: all pass and the build succeeds.
- [ ] **Step 2: Browser check with the real engine, offline.** Playwright routes `https://cdn.jsdelivr.net/pyodide/v314.0.8/full/` to `web/node_modules/pyodide/`, and answers micropip's PyPI simple-API requests with locally `pip download`ed python-hcl2==8.2.0 and lark==1.3.1 wheels (correct sha256). Paste a corpus snippet that uses `data "aws_ami"` and one that uses `aws_route` into Your Terraform, then take screenshots of the map at deviceScaleFactor 2. Also screenshot a mixed-style table to show the refusal.
- [ ] **Step 3:** Check the home page text claims nothing new that doesn't work. Change it only if it lists refused constructs.
- [ ] **Step 4:** Do a whole-branch review (Opus reviewer). Then superpowers:finishing-a-development-branch. The PR description shows the before/after SCORE.md line and the screenshots.
