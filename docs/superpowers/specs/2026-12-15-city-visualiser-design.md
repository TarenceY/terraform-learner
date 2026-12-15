# tfsandbox city visualiser: design

Date: 2026-12-15. Status: approved.

## Intent and the why

Turn the existing terminal reachability engine into a **web page where someone pastes Terraform and sees their AWS network as a top-down "city"**. Cars (connection attempts) drive along roads and stop where something blocks them; clicking a stopped car explains why in plain English and shows the Terraform that caused it.

The point is teaching. Networking rules (route tables, security groups, NACLs) are invisible in code, and a beginner can't see why traffic stops. A picture of the traffic stopping, tied back to the code, makes it concrete.

Audience order: the owner first (to learn and test their own configs), then beginners learning Terraform. Beginners must be able to use it with **nothing installed**.

## Goals

- Paste Terraform into a web page and get a city within a few seconds of the page being ready.
- Show, for each connection attempt, whether it gets through and exactly where it stops.
- Click a blocked car to see the reason in plain English, the fix, and the source lines behind the blocking piece.
- Work entirely in the browser. No backend, no accounts, and no uploaded configs.
- Finish the engine: gate 6 (NACLs) and `between()` (server-to-server), so the picture is true.
- Be honest about limits: show only what a static config can prove.

## Non-goals

- Editing infrastructure from the picture. The city is a **read-only picture** of the Terraform.
- Load, latency, cost or any other runtime metric. A static plan can't provide them, so no meters.
- Running real `terraform plan` (no server, no provider download).
- Supporting all of Terraform or AWS. v1 covers the networking resources listed under "Scope".
- Isometric or 3D art, accounts, saving, sharing links.

## Anti-goals (a failure even if it technically works)

- The picture says "reachable" where real AWS would block (or the reverse). Correctness beats polish.
- A construct the tool doesn't understand is silently guessed at. It must say "not supported yet" and name the construct.
- Invented numbers presented as measurements.
- An analogy that teaches something false. Where the city metaphor breaks down (for example the ephemeral return-port rule), say so in the explanation.

## Constraints

- Beginners install nothing: the site is static files, with Python running in the browser via Pyodide.
- The existing Python engine (`tfsandbox/model.py`, `gates.py`, `reach.py`) and its 59 passing tests are kept. Verdicts come only from this engine; the front end only draws them.
- Gates must stay structural and ordered: evaluate in order, stop at the first failure, name the blocking gate.
- The user's pasted config never leaves the page.

## Approaches considered

| | How | Trade-off |
|---|---|---|
| A | Port the engine to TypeScript and parse HCL with a JS library | Small and fast, but throws away the Python engine and 59 tests |
| **B (chosen)** | Keep the Python engine; run it in the browser with Pyodide; parse HCL with `python-hcl2` | Keeps engine and tests. About 10 MB first load, plus a slow first parse (see below) |
| C | A server runs `terraform plan` | Most faithful, but untrusted input, a 686 MB provider and about 18s per run. Rejected |

**Spike result (2026-12-15), which supports B:** `python-hcl2` installs in Pyodide (about 1.2s) and parses all three example configs (`broken-net`, `nacl-trap`, `three-tier`). `model`, `gates` and `reach` run there unchanged. The first parse took about 8.3s and later ones 0.1-0.3s. The 8.3s is probably a one-time grammar build; hide it behind a loading screen or a warm-up parse. Cross-resource references arrive as strings like `"${aws_subnet.public.id}"`, and string literals keep their quote marks. If Pyodide ever proves unworkable, fall back to A.

## Decisions made by the owner

- Read-only picture; the owner edits code elsewhere.
- Bird's-eye "city" metaphor (Cities: Skylines style), not a house. VPC = city, subnet = district, route table = roads, internet gateway = city gate, security group = building door, NACL = border guard. Cars are connection attempts, coloured by port.
- A guided lesson layer in the style of the owner's reference screenshot (steps, replay, "what changed"), a later toggle to a real AWS-style diagram, and a later "developer mode" with code beside the picture.
- Web page, nothing installed.
- Approach B.
- Claude implements gate 6 and `between()`.

## Design

### 1. Engine completion (Python)

Both behaviours already have red tests; the tests are the spec.

- **Gate 6, network ACLs** (`gates.py`, wired into `to_internet()` after gate 5). Stateless: evaluate the NACL on the instance's subnet in **both directions**. For an outbound connection, egress must allow the request and ingress must allow the **return traffic on the ephemeral port range (1024-65535)**. Within a direction, rules are checked lowest `rule_no` first and the **first match wins** (allow or deny), with an implicit final deny. A subnet with no explicit NACL uses the VPC's default NACL, which allows everything. Fixtures: `examples/nacl-trap` (five cases: `trapped`, `correct`, `shadowed`, `precedence`, `egress_blocked`).
- **`between(model, src, dst, port)`** (`reach.py`). Source security group egress must allow the port to the destination; destination security group ingress must allow it from the source, including by **security group reference** (not only CIDR); NACLs on both subnets, request and ephemeral return, in each direction (reusing gate 6 logic); same-VPC routing via the implicit local route. Security groups are stateful, so return traffic needs no rule there. When source and destination are in the **same subnet**, NACLs don't apply at all (they only filter traffic crossing a subnet boundary); the tests don't cover this yet, so add one. Fixture: `examples/three-tier` (web to app on 8080 passes; web to db on 5432 blocked at the db's security group; web to app on port 22 blocked).
- Tests assert the outcome and the blocking gate's family name, never the reason text and never the gate count or position.

### 2. HCL to model adapter (new, Python)

A new module reads Terraform text with `python-hcl2` and builds the same `Model` that `from_plan_dict` builds from plan JSON. It must:

- strip the quote marks from string literals;
- turn `"${type.name.attr}"` strings into the model's reference links (by resource name, never by id);
- fill in the AWS defaults that `terraform plan` normally supplies (the VPC main route table, the default NACL, and so on), and document each default in code. Note: a security group gets **no** default egress. AWS adds an allow-all egress rule to new groups, but the Terraform AWS provider deletes it, so a group with no `egress` block allows no outbound traffic (corrected 2026-12-15 while planning);
- reject unsupported constructs (modules, `count`, `for_each`, `dynamic` blocks, data sources, variables whose values can't be resolved) with a clear named message and no guessing. Plain `variable` defaults and `locals` are a stretch goal.

**Parity test:** for each of the three examples, the adapter's model must produce the same verdicts as the plan-JSON model from the committed fixtures. This is the main guard against the "reads Terraform wrongly" anti-goal.

**Two things the spike did not check:**
- **Line numbers.** Click-to-explain needs the source lines of the blocking resource. I did not verify whether `python-hcl2` can report line numbers. If it can't, the fallback is to find the `resource "type" "name"` header in the pasted text and take the block from there.
- **Version pinning.** The spike installed the latest `python-hcl2`. Pin the version (and its `lark` and `regex` dependencies) in the page so a release can't break it.

### 3. Scene model (new, Python, no drawing)

A pure function turns a model plus a list of probes into a JSON scene that the front end can draw:

- **Places:** the city, districts (subnets) with public or private flavour, buildings (instances) and their doors (security groups), the city gate (internet gateway), border guards (NACLs), and roads (routes).
- **Cars:** one per probe, each with source, destination, port, the path it takes, whether it is blocked, and the blocking gate (with plain-English reason, suggested fix, and the source lines of the resource that blocked it).
- **Probes in v1 (my call):** for each instance, to-internet on 443, 80 and 22; for each pair of instances, one probe per port that the destination's security group opens. Plus a custom probe box (source, destination, port).

### 4. Front end

- Plain TypeScript, with 2D top-down drawing on SVG or canvas (my call; the builder may choose the bundler). No framework unless the builder finds one necessary.
- Loads Pyodide, installs `python-hcl2`, loads the engine, then calls one function: Terraform text in, scene JSON out. Re-runs on edit with a short debounce.
- Left: a text area for the Terraform. Centre: the city with animated cars. Right: the selected car's explanation, fix and code lines.
- Clear states for: loading, parse error (keep the last good city on screen), unsupported construct, and no instances found.
- The three built-in examples are loadable from a menu: `broken-net`, `nacl-trap` and `three-tier`.

### 5. Hosting

Static files only. The host is left to the builder (GitHub Pages or similar). No server code.

## Scope

**v1:** engine completion, the adapter, the scene model, the city page with click-to-explain, the three examples, and the honest-limits and unsupported messages.

**Later (not v1):** guided lesson steps with replay and "what changed", the real-AWS-diagram toggle, developer mode, more resource types, variables and locals.

**Existing terminal CLI:** kept working as it is, with no new investment (my call).

## Supported resources in v1

`aws_vpc`, `aws_subnet`, `aws_internet_gateway`, `aws_route_table` and its association, `aws_security_group` and its rule resources, `aws_network_acl` and `aws_network_acl_rule`, and `aws_instance`. The builder should confirm against what `gates.py` already handles (for example whether NAT gateways are in or out) and list anything unsupported in the user-facing message.

## Build order

1. Gate 6 and `between()`, making the nine red tests pass.
2. The HCL adapter with parity tests.
3. The scene model, with tests on the JSON.
4. The front end in Pyodide.
5. Packaging and hosting.

## Left to the builder

Bundler and exact drawing library, the visual design details within the city metaphor, the animation style, the wording of the plain-English reasons (subject to the "metaphor breaks down" rule), and the hosting choice.

## My calls for you to check

- Probes in v1 (internet on 443/80/22 and the ports each security group opens).
- TypeScript with 2D SVG or canvas.
- The CLI is kept but not extended.
- The v1 resource list, and variables and locals as a stretch goal.
- The gate 6 and `between()` semantics above, written from the AWS rules and the existing tests.
