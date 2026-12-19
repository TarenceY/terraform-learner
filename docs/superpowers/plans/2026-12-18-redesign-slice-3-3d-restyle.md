# Redesign Slice 3: 3D Restyle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the map in AWS colours on a light ground, and redraw the internet gateway as a town gate (an archway the road out runs through) in both 3D and 2D.

**Architecture:**
- A new `web/src/palette.ts` holds every map colour that TypeScript paints: box faces, the VPC edge, the EC2 roof accent and the list of surfaces. `city.ts` and `roomScene.ts` import from it instead of keeping their own literals.
- The stylesheet's map rules flip from a dark ground with light text to a light, gridded ground with dark text on a white halo.
- The contrast test reads the surfaces from `palette.ts`, so the CSS and the TS share one list of what labels sit on.
- The gateway's shape is a pure geometry function per view: `cityGateArch` and `plainGateArch`. Tests can pin the shape without a browser.

**Tech Stack:** TypeScript compiled by tsc to `web/dist/js`, plain CSS, `node:test` with jsdom (`web/test/dom.mjs`), Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-18-site-redesign-design.md` (slice 3 and Goal 7)

## Global Constraints

- From the spec:
  - "AWS colours: VPC base with a purple edge, public subnets green, private subnets blue, buildings with an orange EC2 accent. A light background and grid, like the mockups."
  - "Turnstiles, fences, roads, booth and train keep their shapes."
  - "The internet gateway's tower is redrawn as a town gate, an archway at the edge of the town with the road out running through it … in both 3D and 2D; with no gateway, a closed wall as today."
  - "Red still means 'stopped here' and green 'arrived'. 2D gets the same colours and vocabulary."
  - "contrast at least 4.5:1 on the light background; reduced motion as today; each slice updates the README."
- AWS anchor colours, used exactly:
  - VPC edge `#8c4fff`
  - public subnet edge `#5b7d10` (the AWS `#7aa116` green, darkened to 3:1 on its own fill)
  - private subnet edge `#147eba`
  - EC2 accent `#ed7100`
- The map ground is `#f8fafc` with grid lines `#e2e8f0` every 24px. The label halo is `#ffffff`.
- Labels keep their words. "internet gateway" / "(town gate)" and "no internet gateway" / "(no town gate)" are unchanged.
- No change to layout points, `MapMode` values, which view opens by default (3D is already the default and tested in `web/test/pages.test.mjs` and `web/test/view.test.mjs`), animations, or `prefers-reduced-motion` handling.
- Web tests: `cd web && npm test` (289 pass at the start). Python: `source /tmp/claude-0/s/802531068061/scratchpad/venv/bin/activate && python -m pytest -q` from the repo root (230 pass). Neither may go down.

## Review Focus

1. **Labels drawn over dark faces.** Platform sides, orange roofs and road beds are dark. A label crossing them must stay readable: every map label has the white halo, at every zoom. Task 2 pins the halo in CSS, and Task 5's screenshots check it by eye.
2. **A scene with many ports.** Route trails, including palette colours past the fixed three, must stay visible on the light ground and on every subnet top. Task 1 tests every route colour at 3:1 against every surface.
3. **A VPC with no internet gateway.** It must still get the closed wall, distinct from the arch, with its hover card and its words. Tasks 3 and 4 render a gateway-less clone.
4. **A stopped trip at the gate.** The train halts `TRAIN_HALT` short of the gate and the red ✕ sits at the gate. Both must stay visible with the arch in place, and an arriving train must pass under the lintel. Task 3 tests the clearance; Task 5 checks it in the browser.
5. **Two VPCs.** Each gets its own arch, and the second VPC's gate words stay clear of the first VPC. Task 3 renders twovpc. The existing city tests keep the word placement.

---

### Task 1: The palette, and the TS-painted colours

**Files:**
- Create: `web/src/palette.ts`
- Modify:
  - `web/src/city.ts`: remove the face literals at about lines 395–406 and 807, and the local `Faces` type; `box` gains an edge.
  - `web/src/roomScene.ts`: remove its `WALLS`, `ROOF_FACES` and `TRAIN_FACES`.
  - `web/src/colours.ts`
- Test: `web/test/palette.test.mjs`

**Interfaces:**
- Produces, in `palette.ts`:
  - `export type Faces = { top: string; left: string; right: string; edge?: string }`
  - `export const VPC_FLOOR: Faces`, with `edge: "#8c4fff"`
  - `PUBLIC_TOP: Faces`, with `edge: "#5b7d10"`
  - `PRIVATE_TOP: Faces`, with `edge: "#147eba"`
  - `WALLS`, `EC2_ROOF`, `NAT_BOOTH`, `TOWN_GATE`, `CLOSED_WALL`, `GUARD_POST`, `GUARD_CAP` and `TRAIN`, all of type `Faces`
  - `export const MAP_GROUND = "#f8fafc"`
  - `export const SURFACES: Record<string, string>`, which is exactly `{ ground: MAP_GROUND, vpc: VPC_FLOOR.top, public: PUBLIC_TOP.top, private: PRIVATE_TOP.top, white: "#ffffff" }`
  - `export const ARRIVED = "#15803d"`
- Produces, in `colours.ts`: `export const PALETTE: string[]`. Its `#ca8a04` entry becomes `#a16207`, and `FIXED_COLOURS[80]` becomes `#15803d`.
- Produces, in `city.ts`: `box(parent, r, z, h, fill: Faces)` sets `stroke` = `fill.edge` and `stroke-width` = `2` on the top polygon when `edge` is given. The VPC floor's box group gets class `vpc-floor`.

**Values to use:**

| Name | top | left | right |
|---|---|---|---|
| VPC_FLOOR | `#f5f0ff` | `#c9b3ff` | `#ddd0ff` |
| PUBLIC_TOP | `#eef6e2` | `#6e9a14` | `#8db83a` |
| PRIVATE_TOP | `#e5f1fa` | `#147eba` | `#3d98cf` |
| WALLS | `#ffffff` | `#d0d5dd` | `#e4e7ec` |
| EC2_ROOF | `#ed7100` | `#a34e00` | `#c75f00` |
| TOWN_GATE | `#c4b5fd` | `#6d28d9` | `#8b5cf6` |
| CLOSED_WALL | `#cbd5e1` | `#64748b` | `#94a3b8` |

`NAT_BOOTH`, `GUARD_POST`, `GUARD_CAP` and `TRAIN` keep today's values from `city.ts`.

- [ ] **Step 1: Write the failing tests** in `web/test/palette.test.mjs`. Import from `../dist/js/palette.js` and `../dist/js/colours.js`, and reuse the `lum`/`ratio` helpers copied from `contrast.test.mjs`.
  - `test("the AWS anchors")`:
    - `VPC_FLOOR.edge === "#8c4fff"`
    - `PUBLIC_TOP.edge === "#5b7d10"`
    - `PRIVATE_TOP.edge === "#147eba"`
    - `EC2_ROOF.top === "#ed7100"`
    - `MAP_GROUND === "#f8fafc"`
  - `test("the ground and every floor top are light")`: for each value in `SURFACES`, `lum(v) > 0.8`.
  - `test("every route colour shows 3:1 on every surface")`: for each colour in `[...Object.values(FIXED_COLOURS), ...PALETTE, ARRIVED]`, and each surface in `SURFACES`, `ratio ≥ 3`. The message names both.
  - `test("each subnet's edge shows 3:1 on its own top")`:
    - `ratio(PUBLIC_TOP.edge, PUBLIC_TOP.top) ≥ 3`
    - `ratio(PRIVATE_TOP.edge, PRIVATE_TOP.top) ≥ 3`
    - `ratio(VPC_FLOOR.edge, VPC_FLOOR.top) ≥ 3`
  - `test("the 3D map paints the palette")`:
    - Run `useDom()`, then `renderCity` on three-tier. Use options `{ onBuildingClick() {}, onStopClick() {}, onInspect() {}, highlight: null, route: null }`.
    - `.vpc-floor polygon.top` has `stroke === VPC_FLOOR.edge`.
    - Some `.roof polygon.top` has `fill === EC2_ROOF.top`.
    - No polygon fill is the old dark floor `#1e293b`.

- [ ] **Step 2: Run it to make sure it fails**

  Run: `cd web && npm test 2>&1 | tail -20`

  Expected: FAIL. `dist/js/palette.js` can't be found.

- [ ] **Step 3: Implement**
  - Create `palette.ts` with the values above.
  - In `city.ts` and `roomScene.ts`, import the face sets in place of the local literals:
    - `FLOOR` → `VPC_FLOOR`
    - `PUBLIC` → `PUBLIC_TOP`
    - `PRIVATE` → `PRIVATE_TOP`
    - `ROOF_FACES` → `EC2_ROOF`
    - `IGW_TOWER` → `TOWN_GATE`
    - `WALL` → `CLOSED_WALL`
    - `TRAIN_FACES` → `TRAIN`
  - The tower keeps drawing until Task 3, now in `TOWN_GATE` colours.
  - Add the `edge` stroke to `box`, and the `vpc-floor` class on the VPC floor's group.
  - Export `PALETTE` from `colours.ts` and apply the two colour changes.

- [ ] **Step 4: Run the tests and make sure they pass**

  Run: `cd web && npm test 2>&1 | tail -5`

  Expected: all pass, 289 + 5.

- [ ] **Step 5: Commit**

  ```bash
  git add web/src/palette.ts web/src/city.ts web/src/roomScene.ts web/src/colours.ts web/test/palette.test.mjs
  git commit -m "Map palette: AWS colours for VPC, subnets, EC2 roofs; route colours read on light"
  ```

---

### Task 2: The light ground, and dark labels in CSS (3D, 2D and the server room)

**Files:**
- Modify:
  - `web/style.css`: the map rules at about lines 136–145, 174–347, 416–419 and 443–462, plus the `look-pulse` keyframe.
  - `web/page.html`: the legend swatches at lines 56–60.
- Test: `web/test/contrast.test.mjs`

**Interfaces:**
- Consumes: `SURFACES`, `MAP_GROUND`, `ARRIVED`, `PUBLIC_TOP`, `PRIVATE_TOP` and `VPC_FLOOR` from `../dist/js/palette.js`.
- Produces, as CSS custom properties in `:root`:
  - `--map-ground: #f8fafc`
  - `--map-grid: #e2e8f0`
  - `--map-halo: #ffffff`
  - `--map-focus: #2563eb`
  - `--arrived: #15803d` (must equal `ARRIVED`)

**Text colours:**

| Use | Colour |
|---|---|
| Names | `#0f172a` |
| AWS words | `#334155` |
| Analogy words | `#57534e` |
| CIDRs and small labels | `#475569` |
| Gate words | `#5b21b6` |
| Security group and fence words | `#92400e` |
| Booth words | `#9a3412` |
| Road labels: local | `#334155` |
| Road labels: internet gateway | `#0e7490` |
| Road labels: NAT | `#c2410c` |
| Room "in" title | `#166534` |
| Room "out" title | `#b91c1c` |
| Globe words | `#075985` |

**Graphics:**
- Road beds:
  - local `#64748b`, internet gateway `#0e7490`, NAT `#c2410c`
  - chevrons `#ffffff`, `#cffafe` and `#ffedd5`
- Streets `#94a3b8`.
- Fences:
  - picket posts `#a8a29e`, rail `#78716c`
  - metal posts `#64748b`, wire `#94a3b8`, rail `#475569`
- Turnstile box `#ffffff` with stroke `#334155`.
- The globe keeps its blue fill and stroke.
- Hover, focus and highlight use `var(--map-focus)` in place of `#facc15`. The `look-pulse` glow becomes `rgba(37, 99, 235, .9)`.
- 2D fills match the 3D tops:
  - `.city > rect` is `VPC_FLOOR.top` with stroke `#8c4fff`.
  - The district rects are the subnet tops with their edges.
  - `.building > rect` is white with a `#ed7100` 3px stroke.
- The server room:
  - floor `#e5f1fa` with stroke `#147eba`
  - walls `#e4e7ec` (in) and `#d0d5dd` (out) with stroke `#94a3b8`
  - `.header-strip` `#f59e0b`
  - `.plaque-mark` `#475569`
- Red stop styles and `.stop-mark` keep their colours.
- The arrived trail and station use `var(--arrived)`.

- [ ] **Step 1: Write the failing tests** in `contrast.test.mjs`:
  - `const MAP_TEXT = [...]`, listing every full selector below with `"fill"`. Each must reach `ratio ≥ 4.5` against every value in `SURFACES`, through a `test(\`${selector} reads on every map surface\`)` loop.
    - 3D:
      - `svg.iso .internet-label`, `svg.iso .city-label`, `svg.iso .city-label .aws`, `svg.iso .city-label .analogy`
      - `svg.iso .district-label`, `svg.iso .district-kind .aws`, `svg.iso .district-cidr`
      - `svg.iso .building-label`
      - `svg.iso .sg-label`, `svg.iso .gate-label` (split it from the security group rule: the gate words are purple), `svg.iso .booth-label`, `svg.iso .analogy-label`
      - `svg.iso .road-label.local`, `svg.iso .road-label.igw`, `svg.iso .road-label.nat`
    - 2D:
      - `svg.flat .internet-label`, `svg.flat .city-label`
      - `svg.flat .district-label`, `svg.flat .district-cidr`, `svg.flat .small-label`
      - `svg.flat .aws-analogy .aws`, `svg.flat .aws-analogy .analogy`
      - `svg.flat .booth-label`, `svg.flat .analogy-label`
      - `svg.flat .road-label.local`, `svg.flat .road-label.igw`, `svg.flat .road-label.nat`
      - `svg.flat .building-label`
    - The server room:
      - `svg.room .room-title.in .aws`, `svg.room .room-title.out .aws`, `svg.room .room-title .analogy`
      - `svg.room .room-header .aws`, `svg.room .room-header .analogy`
      - `svg.room .plaque-text`, `svg.room .room-empty`
  - `test("the map sits on a light, gridded ground")`:
    - `declared(".map-scroll", "background-color") === MAP_GROUND`
    - The `.map-scroll` rule contains `linear-gradient(var(--map-grid)`
    - The `.map-scroll` rule does not contain `var(--night)`
  - `test("every map label keeps a white halo")`:
    - `declared("svg.iso text", "stroke") === "#ffffff"`
    - `declared("svg.flat text", "stroke") === "#ffffff"`. Add the halo to all 2D text, not just the road labels.
  - `test("map focus rings, the arrived trail and road beds show 3:1 on the ground")`:
    - `--map-focus` and `--arrived`
    - `declared("svg.iso .road.local .road-bed", "stroke")`
    - `declared("svg.flat .road.local .road-bed", "stroke")`
    - Each must reach `ratio ≥ 3` against `MAP_GROUND`.
  - `test("--arrived is the palette's ARRIVED")`.
  - `test("no map rule still paints the old yellow ring")`: the CSS has no `#facc15`.

- [ ] **Step 2: Run it to make sure it fails**

  Run: `cd web && npm test 2>&1 | grep -c "^not ok"`

  Expected: a non-zero count. The light label fills fail (for example `#cbd5e1`), and so does the missing `--map-ground`.

- [ ] **Step 3: Implement** the CSS with the values above.
  - Use `background-color` and `background-image` on `.map-scroll`, with `background-size: 24px 24px`.
  - Replace every `stroke: var(--night)` halo and `stroke: #0b1220` halo with `var(--map-halo)`.
  - `.route-station` and `.stop-count` may keep `var(--night)`: they are fills of marks, not halos.
  - Update the legend swatches in `page.html` to the new road-bed, chevron and fence colours.

- [ ] **Step 4: Run the tests and make sure they pass**

  Run: `cd web && npm test 2>&1 | tail -5`

  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add web/style.css web/page.html web/test/contrast.test.mjs
  git commit -m "Light map: gridded ground, dark labels on a white halo, 2D and room matched"
  ```

---

### Task 3: The town gate in 3D

**Files:**
- Modify: `web/src/city.ts`: `drawGateway` at about line 671, `TOWER` at line 146, and the bounds code at lines 176–177.
- Test: `web/test/city.test.mjs`

**Interfaces:**
- Consumes: `TOWN_GATE` and `CLOSED_WALL` from `palette.ts`.
- Produces: `export type GateArch = { pillars: [Rect, Rect]; lintel: Rect; pillarH: number; lintelH: number }` and `export function cityGateArch(gate: Point): GateArch`. Both are ground-plan rects.
  - The road out leaves the gate along −x at `y = gate.y`, so the arch straddles that line.
  - Each pillar is 16 (x) by 6 (y), centred on `gate.x`.
  - The gap between the pillars is 24 (y), centred on `gate.y`.
  - `pillarH: 40`.
  - The lintel is 16 by 36, on top from z = 40, with `lintelH: 10`.
  - `TOWER` becomes `{ halfW: 8, halfD: 18 }`, the arch's footprint, so bounds and depth sorting follow it.

- [ ] **Step 1: Write the failing tests** in `city.test.mjs`:
  - `test("the town gate straddles the road out")`, with `a = cityGateArch({ x: 100, y: 200 })`:
    - One pillar's `y + h ≤ 200`, and the other pillar's `y ≥ 200`.
    - The gap between them is `≥ 22`: the train is 18 wide, plus room.
    - Both pillars span `x = 100`.
  - `test("the train fits under the lintel, and the gate is no taller than the tower was")`:
    - `a.pillarH ≥ HEIGHT.train + 10`
    - `a.pillarH + a.lintelH ≤ 56`
    - The lintel covers both pillars in x and in y.
  - `test(\`${name}: every corner of every town gate lies inside cityBounds\`)`, for each scene: project each pillar and lintel corner at its top z with `cityPoint`. It must fall inside `cityBounds(lay)`.
  - `test("3D: a VPC with a gateway gets an arch, one without gets the wall")`:
    - `renderCity` on three-tier: one `.city-gate`, holding two `g.gate-pillar` and one `g.gate-lintel`.
    - A clone with `cities[0].gate = null`: no `.city-gate`, one `.city-wall`. The labels text includes `"no internet gateway"` and `"(no town gate)"`.
    - twovpc: two `.city-gate`.

- [ ] **Step 2: Run it to make sure it fails**

  Run: `cd web && npm test 2>&1 | tail -20`

  Expected: FAIL, because `cityGateArch` is not exported.

- [ ] **Step 3: Implement**
  - Add `cityGateArch`.
  - In `drawGateway`'s gateway branch, draw the far pillar (smaller y), then the near pillar, then the lintel, each with `box(..., TOWN_GATE)` and classed `gate-pillar` / `gate-lintel`.
  - Keep `setCard` and the two labels.
  - The no-gateway branch is unchanged apart from `CLOSED_WALL`.
  - Bounds use the arch's top height (`pillarH + lintelH`) in place of `TOWER_H` for the footprint. `TOWER_H` stays for the words' room.

- [ ] **Step 4: Run the tests and make sure they pass**

  Run: `cd web && npm test 2>&1 | tail -5`

  Expected: all pass, including the existing gate-words and bounds tests.

- [ ] **Step 5: Commit**

  ```bash
  git add web/src/city.ts web/test/city.test.mjs
  git commit -m "3D: the internet gateway is a town gate the road out runs through"
  ```

---

### Task 4: The town gate in 2D, and in the legend

**Files:**
- Modify:
  - `web/src/plain.ts`: `drawGateways` at about line 291.
  - `web/style.css`: replace `svg.flat .city-gate rect` with the post and beam rules.
  - `web/page.html`: add a legend row.
- Test: `web/test/plain.test.mjs` (create)

**Interfaces:**
- Produces: `export function plainGateArch(gate: Point): { posts: [Rect, Rect]; beam: Rect }`, in plan units.
  - Each post is 8 (x) by 8 (y), centred on `gate.x`.
  - The gap between the posts is 12, centred on `gate.y`, more than the 2D road's width of 6.
  - The beam is 4 (x) by 28 (y), centred on the gate, joining the posts across the road.
  - Everything stays within `gate ± (12, 14)`, the old rect, so the words don't move.
- CSS:
  - `svg.flat .city-gate .gate-post { fill: #6d28d9 }`
  - `svg.flat .city-gate .gate-beam { fill: #8b5cf6 }`
  - `svg.flat .city-wall rect { fill: #64748b }` (unchanged)

- [ ] **Step 1: Write the failing tests** in `web/test/plain.test.mjs`:
  - `test("the 2D town gate straddles the road out")`, with `plainGateArch({ x: 50, y: 80 })`:
    - The posts lie on opposite sides of `y = 80`, with a gap `≥ 10`.
    - The beam spans from the first post's top to the second post's bottom.
    - Every rect lies inside `x 38..62`, `y 66..94`.
  - `test("2D: a gateway draws posts and a beam, no gateway draws the wall")`:
    - `renderPlain` on three-tier: `.city-gate rect.gate-post` ×2 and `rect.gate-beam` ×1.
    - The gateway-less clone: `.city-wall rect` ×1 and no `.city-gate`.
  - `test("the legend shows the town gate")`: `page.html` contains `<b>Internet gateway (town gate)</b>`.

- [ ] **Step 2: Run it to make sure it fails**

  Run: `cd web && npm test 2>&1 | tail -20`

  Expected: FAIL, because `plainGateArch` is not exported.

- [ ] **Step 3: Implement**
  - Add `plainGateArch`.
  - Draw the posts, then the beam, in the `.city-gate` group, in place of the single rect. Keep `awsThenAnalogy` and `setCard`.
  - Add a legend row before "Two-way road": a small purple arch glyph (two posts and a beam), then `<b>Internet gateway (town gate)</b>: where the VPC's road out meets the internet. With none, the town has a closed wall and nothing gets in or out.`

- [ ] **Step 4: Run the tests and make sure they pass**

  Run: `cd web && npm test 2>&1 | tail -5`

  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add web/src/plain.ts web/style.css web/page.html web/test/plain.test.mjs
  git commit -m "2D: the internet gateway is a town gate too; legend explains it"
  ```

---

### Task 5: README, and the browser check

**Files:**
- Modify: `README.md`, the "Explore" description at about lines 30–60.
- Check: build plus Playwright screenshots, saved to the plan's workspace (git-ignored).

- [ ] **Step 1: Update the README**
  - Say the map is drawn in AWS colours on a light ground: VPC purple edge, public subnets green, private subnets blue, EC2 roofs orange.
  - Say the internet gateway is a town gate the road out runs through, in both views, and that a VPC without one has a closed wall.
  - Remove any wording that calls the map dark.

- [ ] **Step 2: Build and run every test**

  Run: `cd web && npm run build && npm test 2>&1 | tail -3`, then the Python suite.

  Expected: all pass. Python stays at 230.

- [ ] **Step 3: Browser check**
  - Serve `web/dist` on port 8765 and open `explore.html` in Playwright, with the proxy bypass for localhost.
  - For three-tier, guarded-db, nacl-trap and natpriv, screenshot 3D and 2D.
  - Select one arriving trip and one stopped trip (click `button[data-trip=...]`, let the train finish) and screenshot both.
  - Expected:
    - The ground is light with a grid.
    - Every label is legible.
    - The arch is visible with the road passing through it.
    - The stopped train halts before the gate, with a red ✕.
    - The arrived trail is green.
    - Hovering the arch shows the internet gateway card.
    - Tab focus on a turnstile shows a blue ring.
  - With `reducedMotion: "reduce"`, the map draws without animation, as before.

- [ ] **Step 4: Commit**

  ```bash
  git add README.md
  git commit -m "README: the map's AWS colours and the town gate"
  ```
