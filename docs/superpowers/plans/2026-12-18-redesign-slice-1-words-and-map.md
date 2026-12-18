# Redesign slice 1: words and the map — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every word on the site reads "AWS term (analogy word)" from one vocabulary, the map's hover info becomes a floating card, and the internet becomes a globe whose label never fades. The site header becomes "CloudVane".

**Architecture:** A new `web/src/words.ts` holds the vocabulary; every renderer and the panel take their words from it, and a test scans the built pages and compiled JS for leftover metro words. The engine's explanations (`tfsandbox/scene.py`) switch to the same vocabulary, and each building gains its private IP for the card. A new `web/src/card.ts` holds pure card builders plus one DOM helper that replaces the SVG `<title>` tooltips. Layout D, CodeMirror, the 3D restyle and the home page are later slices.

**Tech Stack:** TypeScript compiled by `tsc` (no bundler yet), `node --test` for web tests, Python 3 + pytest for the engine.

**Spec:** `docs/superpowers/specs/2026-12-18-site-redesign-design.md`

## Global Constraints

- Labels lead with the AWS term; the analogy goes in brackets after it: "Security group (turnstile)". Where space is tight the analogy may drop, never the AWS term.
- The vocabulary, exactly (spec, "The vocabulary"): VPC (town); Public subnet (neighbourhood with a road out); Private subnet (neighbourhood); EC2 instance (building); Security group (turnstile); Network ACL (fence); Route table (road signs); 0.0.0.0/0 route (road out of town); Internet gateway (town gate); NAT gateway (exit booth); Connection (trip).
- Leftover words that must not appear in the built pages, compiled JS string literals or the engine's output: metro, ticket gate, zone barrier, line map, mainline interchange, home station, station zone, guard post, line out of town, destination station.
- The site's name in the header and page titles is **CloudVane**. The Python package and the `tfsandbox` CLI keep their name.
- No new network requests and no new runtime dependencies in this slice.
- Hover card: appears after about 150 ms on pointer hover or keyboard focus; closes on leave, blur, Escape, pan or zoom; stays inside the map's box; clicks keep today's behaviour.
- Existing tests keep passing or are rewritten alongside the code they test; new behaviour gets its test first. Run `cd web && npm test` and `python -m pytest -q` (from the repo root, in the project venv).

## Review Focus

- A server that sits in no subnet: its card must say "Subnet: none" rather than crash or print "undefined" (test in Task 5).
- A server with several security groups, or a group with many rules: the turnstile card shows at most 3 rules per direction per group, then "+N more" (test in Task 5).
- A card near the map's edge or after zooming: it stays inside the box and flips below its target when there's no room above (test in Task 5).
- A server no connection is aimed at: "Reached by" reads "no connections aimed at it", not "0 of 0" (test in Task 5).
- The default network ACL: its fence card and label say it lets everything through both ways, and use "low fence" (tests in Tasks 4 and 5).

---

### Task 1: The vocabulary module

**Files:**
- Create: `web/src/words.ts`
- Test: `web/test/words.test.mjs`

**Interfaces:**
- Produces:
  - `export type Term = "vpc" | "subnet" | "publicSubnet" | "privateSubnet" | "instance" | "securityGroup" | "networkAcl" | "routeTable" | "defaultRoute" | "internetGateway" | "natGateway" | "connection" | "internet"`
  - `export const TERMS: Record<Term, { aws: string; analogy: string | null }>` — values exactly as Global Constraints; `subnet` is `{ aws: "Subnet", analogy: "neighbourhood" }`; `internet` is `{ aws: "Internet", analogy: null }`.
  - `export function named(term: Term): string` → `"Security group (turnstile)"`; `"Internet"` when the analogy is null.
  - `export const STALE_WORDS: RegExp` — case-insensitive, word-bounded, matching every leftover word in Global Constraints (plural forms too: "metros", "ticket gates", "zone barriers").

- [ ] **Step 1: Write the failing tests** in `web/test/words.test.mjs`, importing from `../dist/js/words.js`:
  - `named("securityGroup") === "Security group (turnstile)"`, `named("networkAcl") === "Network ACL (fence)"`, `named("internetGateway") === "Internet gateway (town gate)"`, `named("publicSubnet") === "Public subnet (neighbourhood with a road out)"`, `named("internet") === "Internet"`.
  - every `TERMS` entry's `aws` starts with a capital letter and contains no "(".
  - `STALE_WORDS` matches each of: "metro", "Metros", "ticket gate", "Zone barriers", "line map", "mainline interchange", "home station", "station zone", "guard post", "line out of town", "destination station"; and matches none of: `named(t)` for every term, "road out of town", "exit booth", "low fence".
- [ ] **Step 2: Run** `cd web && npm test` — expect the new tests to FAIL (module not found).
- [ ] **Step 3: Implement** `web/src/words.ts` with the interfaces above.
- [ ] **Step 4: Run** `cd web && npm test` — expect all PASS.
- [ ] **Step 5: Commit** `git add web/src/words.ts web/test/words.test.mjs && git commit -m "Words: one vocabulary, AWS term first, analogy in brackets"`

### Task 2: The engine speaks the same vocabulary, and buildings carry their private IP

**Files:**
- Modify: `tfsandbox/scene.py` (module docstring, `_EXPLANATIONS`, `explain()` docstring, `_building()`)
- Modify: `tests/test_scene.py` (replace `test_explanations_use_metro_words_only` and `test_explanations_name_the_aws_term`)
- Modify: `web/src/types.ts` (`Building`)
- Regenerate: `web/test/*.scene.json`

**Interfaces:**
- Produces: each building in the scene JSON gains `"private_ip": str | None` (the instance's literal `private_ip`, else `None`). `Building` in `types.ts` gains `private_ip: string | null`.

- [ ] **Step 1: Write the failing tests** in `tests/test_scene.py`:
  - `STALE = re.compile(r"\b(metros?|ticket gates?|zone barriers?|line map|mainline interchange|home station|station zone|guard posts?|line out of town|destination station)\b", re.I)`
  - `test_explanations_use_no_stale_words`: no `_EXPLANATIONS` value matches `STALE`.
  - `test_explanations_name_aws_term_then_analogy`: for each gate in this map, the text contains the AWS term and, after it, the analogy:
    `{"Route table": ("route table", "road signs"), "Default route": ("0.0.0.0/0 route", "road out of town"), "Gateway": ("internet gateway", "town gate"), "NAT subnet route": ("NAT gateway", "exit booth"), "NAT subnet NACL": ("network ACL", "fence"), "Same VPC": ("VPC", "town"), "Security group": ("security group", "turnstile"), "Security group (destination)": ("security group", "turnstile"), "NACL": ("network ACL", "fence"), "NACL (destination)": ("network ACL", "fence")}` (case-insensitive; `text.lower().index(aws) < text.lower().index(analogy)`).
  - `test_nacl_explanations_keep_the_reply_ports`: both NACL texts contain "1024-65535" and "picture bends".
  - `test_scene_output_has_no_stale_words`: for each of `three-tier`, `guarded-db`, `broken-net`, `nacl-trap`, `json.dumps(json.loads(run(example_tf(name))))` does not match `STALE`.
  - `test_building_private_ip`: a minimal HCL config (VPC, subnet, two instances, one with `private_ip = "10.0.3.10"`) gives that building `private_ip == "10.0.3.10"` and the other `None`.
- [ ] **Step 2: Run** `python -m pytest tests/test_scene.py -q` — expect the new tests to FAIL.
- [ ] **Step 3: Rewrite the explanations** in `_EXPLANATIONS` with the vocabulary: first mention is the AWS term with the analogy in brackets, for example "The server's security group (its turnstile) won't let this trip out: …. A turnstile remembers you, so …". Keep every fact the current text states. "Same VPC": two VPCs are two separate towns with no road between them unless you link them (VPC peering or a transit gateway), which tfsandbox can't check yet. The NACL texts keep "1024-65535" and say "This is where the town picture bends". Update the docstrings that describe "the metro picture".
- [ ] **Step 4: Add `private_ip`** to `_building()`: `instance.values.get("private_ip")` when it's a string, else `None`. Add `private_ip: string | null` to `Building` in `web/src/types.ts`.
- [ ] **Step 5: Regenerate the fixtures** so the web tests see the new output. From the repo root, in the venv:

```bash
python - <<'EOF'
import json
from pathlib import Path
from tfsandbox.web import run
src = {n: f"examples/{n}/main.tf" for n in ["three-tier", "guarded-db", "broken-net", "nacl-trap"]}
src |= {n: f"web/test/configs/{n}.tf" for n in ["natpriv", "twovpc"]}
for name, path in src.items():
    scene = json.loads(run(Path(path).read_text()))["scene"]
    Path(f"web/test/{name}.scene.json").write_text(json.dumps(scene, indent=1, ensure_ascii=False) + "\n")
EOF
```

  Run `git diff --stat web/test/` and `git diff web/test/three-tier.scene.json | head -40`: only `private_ip` lines and `explanation` strings change. If anything else changes, stop and find out why before going on.
- [ ] **Step 6: Run** `python -m pytest -q` and `cd web && npm test` — expect all PASS (web tests that asserted on old explanation text are updated to the new text in this step if any fail).
- [ ] **Step 7: Commit** `git add tfsandbox/scene.py tests/test_scene.py web/src/types.ts web/test/*.scene.json && git commit -m "Engine: explanations in the town vocabulary; buildings carry their private IP"`

### Task 3: Board, panel and server room take their words from the vocabulary

**Files:**
- Modify: `web/src/board.ts` (`Station`, `StationSpec`, `INTERNET_STATIONS`, `PAIR_STATIONS`, `stationFor`, the station title text)
- Modify: `web/src/panel.ts` (`SHORT_WHY`, the verdict and every-check lines)
- Modify: `web/src/roomScene.ts` (`HEADER_METRO` and the `" · server"` tspan)
- Test: `web/test/board.test.mjs`, `web/test/panel.test.mjs`, `web/test/room.test.mjs`

**Interfaces:**
- Consumes: `TERMS`, `named`, `STALE_WORDS` from Task 1.
- Produces: `Station` and `stationFor()` return `{ aws: string; analogy: string }` (the field `name` is renamed `analogy`). `StationSpec = [gate: string, aws: string, analogy: string]`.

- [ ] **Step 1: Write the failing tests:**
  - `board.test.mjs`: `INTERNET_STATIONS` equals
    `[["Subnet","subnet","neighbourhood"],["Route table","route table","road signs"],["Default route","0.0.0.0/0 route","road out of town"],["Gateway","internet gateway","town gate"],["NAT subnet route","NAT subnet route","exit booth's road out"],["NAT subnet NACL","NAT subnet network ACL","exit booth's fence"],["Security group","security group","turnstile"],["NACL","network ACL","fence"]]`
    and `PAIR_STATIONS` equals
    `[["Subnet","subnet","neighbourhood"],["Destination subnet","destination subnet","destination neighbourhood"],["Same VPC","same VPC","same town"],["Security group","security group out","turnstile out"],["NACL","network ACL out","fence out"],["NACL (destination)","network ACL in","fence in"],["Security group (destination)","security group in","turnstile in"]]`;
    `stationFor("Security group (destination)", "pair")` deep-equals `{ aws: "security group in", analogy: "turnstile in" }`.
  - `panel.test.mjs`: replace the `CITY_WORDS` checks with `STALE_WORDS`: no `SHORT_WHY` value matches it; the "Same VPC" sentence contains "town".
  - `room.test.mjs`: the wall header suffix reads " · security group (turnstile)".
- [ ] **Step 2: Run** `cd web && npm test` — expect these to FAIL.
- [ ] **Step 3: Implement:** the new station tables; `stationFor` returns `{ aws, analogy }`; every reader of `.name` reads `.analogy`. The board's station title becomes `` `${aws} (${analogy}): …` ``. The panel verdict becomes `✕ Stopped at the ${aws}` with the analogy in its `<small>`, as today. `SHORT_WHY["Same VPC"]` becomes "The servers are in different VPCs: two separate towns with no road between them."; reword any other sentence that uses a leftover word. In `roomScene.ts`, rename `HEADER_METRO` to `HEADER_ANALOGY = " · security group (turnstile)"` and the server tspan to `" · building"`.
- [ ] **Step 4: Run** `cd web && npm test` — expect all PASS.
- [ ] **Step 5: Commit** `git add web/src/board.ts web/src/panel.ts web/src/roomScene.ts web/test/board.test.mjs web/test/panel.test.mjs web/test/room.test.mjs && git commit -m "Board, panel and server room: AWS term first, analogy beside it"`

### Task 4: Map labels, the globe, the header and the legend

**Files:**
- Modify: `web/src/look.ts` (`fenceMetro` → `fenceAnalogy`, `LabelLine`, `fenceLabelLines`, `turnstileTitle`, `fenceTitle`)
- Modify: `web/src/city.ts` (`vpcWords`, `awsThenMetro` → `awsThenAnalogy`, subnet, building, NAT and gateway labels, the internet drawing)
- Modify: `web/src/plain.ts` (the same labels, the internet drawing, the `metro` class on its svg)
- Modify: `web/style.css` (rename `.metro`, `.metro-label`, `svg.metro`, `.aws-metro` selectors to `.analogy`, `.analogy-label`, `svg.flat`, `.aws-analogy`; style the globe)
- Modify: `web/page.html` (title, header, legend words), `web/test/pages.test.mjs`, `web/test/look.test.mjs`
- Modify: `README.md` (web section: the name, the new words)

**Interfaces:**
- Consumes: `TERMS`, `named`, `STALE_WORDS` (Task 1).
- Produces: `fenceAnalogy(district: District, guards: GuardRules[]): { aws: string; analogy: string } | null` with analogy `"fence"` for a metal fence and `"low fence"` for a picket one. `LabelLine = { aws: string; analogy: string | null }`. `fenceLabelLines(aws: string, analogy: string, maxPx: number): LabelLine[]` keeps today's fitting rule.

- [ ] **Step 1: Write the failing tests:**
  - `look.test.mjs`: update the fence-label tests to the `analogy` field; `fenceAnalogy` gives "low fence" for a default or allow-all NACL and "fence" for one with rules; `turnstileTitle` starts with "Security groups (turnstile) of "; `fenceTitle` for the default NACL is "Default network ACL (low fence): lets everything through both ways".
  - `pages.test.mjs`: replace the `CITY_WORDS` test with "pages use no leftover words": the built `index.html` and `examples.html` text (tags stripped) does not match `STALE_WORDS`; and "compiled scripts use no leftover words in their strings": for every `web/dist/js/*.js`, remove `/* … */` and `// …` comments, collect every string and template literal, and assert none matches `STALE_WORDS`.
  - `pages.test.mjs`: the `<title>` contains "CloudVane" and the header `<h1>` is "CloudVane"; the legend's five `<b>` phrases become "Two-way road", "One-way road (NAT gateway)", "Low fence", "Fence + guard", "Turnstile lights", and the "Fence + guard" row names "network ACL (fence)".
- [ ] **Step 2: Run** `cd web && npm test` — expect these to FAIL.
- [ ] **Step 3: Implement the labels.** Map labels use AWS term then analogy, with the analogy in the smaller second style as today: VPC `"<label>  <cidr>  VPC (town)"`; subnet kind `"public subnet"` / `"private subnet"` + `"neighbourhood"`; building `"EC2 instance"` + `"building"`; NAT `"NAT gateway"` + `"exit booth"`; gateway `"internet gateway"` + `"town gate"`, and with none `"no internet gateway"` + `"no town gate"`. Rename `metro` to `analogy` in identifiers, class names and CSS selectors as listed above, so no string literal carries the leftover word.
- [ ] **Step 4: Implement the globe.** In both views draw the internet as a globe: a circle (r 26 in city screen units, 22 in plain), one vertical meridian ellipse (rx ≈ 0.45 r) and one horizontal line through the centre, stroke `#38bdf8` on the dark ground. Its label reads "Internet" and is wrapped with `keep()` from `plain.ts`, so `fadeLabels` never fades it. Keep the `class="internet"` group and its id for the layout and train code.
- [ ] **Step 5: Header and page title.** `page.html`: `<title>{{TITLE_PREFIX}}CloudVane: see where your traffic stops</title>` and `<h1>CloudVane</h1>`. Legend rows reworded to the new words (the analogy follows its AWS term in brackets). README's web section: the name, and one line on the "AWS term (analogy)" labels.
- [ ] **Step 6: Run** `cd web && npm test` — expect all PASS.
- [ ] **Step 7: Commit** `git add web/src/look.ts web/src/city.ts web/src/plain.ts web/style.css web/page.html web/test/pages.test.mjs web/test/look.test.mjs README.md && git commit -m "Map: CloudVane, town-vocabulary labels and an always-labelled globe"`

### Task 5: The hover card

**Files:**
- Create: `web/src/card.ts`
- Modify: `web/src/city.ts`, `web/src/plain.ts`, `web/src/roomScene.ts` (replace every `title(...)` call with `setCard(...)`; delete the local `title` helpers)
- Modify: `web/src/main.ts` (call `attachHoverCard` once, on the map's `.map-scroll` box)
- Modify: `web/style.css` (`.hover-card`)
- Test: `web/test/card.test.mjs`

**Interfaces:**
- Consumes: `TERMS`, `named` (Task 1); `Building.private_ip` (Task 2); `Scene`, `Building`, `District`, `City`, `Gateway`, `GuardRules` from `types.ts`.
- Produces:
  - `export type CardContent = { title: string; rows: [label: string, value: string][]; hint: string | null }`
  - pure builders: `serverCard(scene: Scene, b: Building): CardContent`, `turnstileCard(b: Building): CardContent`, `fenceCard(d: District, guards: GuardRules[]): CardContent`, `subnetCard(d: District): CardContent`, `vpcCard(c: City): CardContent`, `internetGatewayCard(c: City): CardContent`, `natGatewayCard(g: Gateway): CardContent`, `internetCard(): CardContent`
  - `export function placeCard(target: { x: number; y: number; w: number; h: number }, card: { w: number; h: number }, box: { w: number; h: number }, gap?: number): { x: number; y: number; below: boolean }` — centred above the target `gap` (default 10) px away; below it when there is no room above; clamped so the card stays inside `box`.
  - DOM: `export function setCard(el: Element, content: CardContent): void` (stores the content in a module `WeakMap` and marks the element `data-card`); `export function attachHoverCard(svg: SVGSVGElement, host: HTMLElement): void` (one `div.hover-card` in `host`, `role="tooltip"`, `pointer-events: none`; delegated `pointerover`/`pointerout`/`focusin`/`focusout` on `[data-card]`; shows after 150 ms; hides on leave, blur, Escape, `pointerdown` and `wheel`).

- [ ] **Step 1: Write the failing tests** in `web/test/card.test.mjs` (pure builders and `placeCard` only), using `guarded-db.scene.json` and `three-tier.scene.json`:
  - `serverCard` for three-tier's `aws_instance.db`: title `"EC2 instance (building) · db"`-style (`named("instance")` + " · " + label); rows include `["Subnet", …]` with the subnet label and CIDR, `["Private IP", <its private_ip or "not set">]`, `["Security groups (turnstile)", …]` and `["Reached by", "<n> of <m> connections"]` where m counts cars whose destination is the server and n the reachable ones; hint `"Click its turnstile to look inside"`.
  - `serverCard` for a building whose `district` matches no district: the Subnet row is `"none"`.
  - `serverCard` for a server no car is aimed at: Reached by is `"no connections aimed at it"`.
  - `turnstileCard` on a building with one group of 5 inbound rules: that direction shows the first 3 rules and a fourth row value `"+2 more"`; title starts with `named("securityGroup")`; hint `"Click to look inside"`.
  - `fenceCard` for a district with `guard: null`: title `"Network ACL (low fence) · default"`, a row `["Rules", "lets everything through both ways"]`; for guarded-db's custom NACL: title starts `"Network ACL (fence) · "` and the Rules row reads `"<i> in, <o> out"`.
  - `subnetCard`: title starts with `named("publicSubnet")` or `named("privateSubnet")`; rows `["CIDR", …]`, `["Route table (road signs)", <route_table or "the VPC's main route table">]`, `["Road out", "two-way, through the internet gateway" | "one-way, through a NAT gateway" | "none"]` from `exit.kind`.
  - `internetGatewayCard` on a city with `gate: null`: title `"No internet gateway (town gate)"`.
  - `placeCard({x:100,y:200,w:40,h:40}, {w:200,h:80}, {w:800,h:600})` → `{x:20, y:110, below:false}`; with the target at `y:20` → `below:true`, `y:70`; with the target at `x:780` → `x:600` (clamped to the right edge).
- [ ] **Step 2: Run** `cd web && npm test` — expect these to FAIL.
- [ ] **Step 3: Implement** `card.ts` with the interfaces above. Rule rows are `["<group label> in" | "<group label> out", rule]`, using `rules_in` / `rules_out` as printed, "nothing" when a direction is empty.
- [ ] **Step 4: Wire it in.** In `city.ts`, `plain.ts` and `roomScene.ts`, replace each `title(g, …)` with `setCard(g, <builder>(…))` for the matching element (VPC, subnet, building, turnstile, fence, NAT booth, gateway or wall, internet). Room walls and doors: `{ title: "<In|Out> door: <symbol> <words>", rows: [], hint: null }` and the group id as title. Interactive elements keep their `aria-label`s. In `main.ts`, call `attachHoverCard(svg, mapScroll)` once after the svg is found. CSS: white card, 1px `#D0D5DD` border, radius 10px, shadow, 12px text, max-width 280px, `overflow-wrap: anywhere`, z-index above the zoom buttons.
- [ ] **Step 5: Run** `cd web && npm test` — expect all PASS. Then `grep -n '"title"' web/src/city.ts web/src/plain.ts web/src/roomScene.ts` — expect no SVG `title` elements left.
- [ ] **Step 6: Look at it.** Build, serve `web/dist` on port 8765, and with Playwright (launch with `proxy: { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" }` in this cloud box) open `examples.html`, wait for `svg .internet`, hover the db building, and screenshot at deviceScaleFactor 1: the card shows above db; the "Internet" label is visible at the fitted zoom; Tab to a turnstile shows its card; Escape hides it.
- [ ] **Step 7: Commit** `git add web/src/card.ts web/src/city.ts web/src/plain.ts web/src/roomScene.ts web/src/main.ts web/style.css web/test/card.test.mjs && git commit -m "Map: a floating hover card instead of the browser tooltip"`
