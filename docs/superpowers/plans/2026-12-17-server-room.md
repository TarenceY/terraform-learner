# Zoom and the server room — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the map fit-and-zoom instead of scroll, then add the room inside a server where a stopped trip's story plays out, plus the self-building city and gates that act.

**Architecture:**
- **Zoom:** works by changing the SVG `viewBox`, through one pure camera module (`camera.ts`) that City, Plain and the room share.
- **The engine:** names the security group rule that let a trip through. The scene's `checks` grow `subject` and `rule`.
- **The room's model:** `room.ts` holds the pure model (walls, plaques, the story beats for a trip). Its tests use the scene fixtures.
- **The room's drawing:** `roomScene.ts` draws it in the city's tilted style.
- **View state:** `view.ts` gains `room` and `leftRoomFor`. `main.ts` wires the zoom-in after the map run.

**Tech Stack:** Python 3 engine (pytest); TypeScript to ES modules (`tsc` + `web/build.mjs`); `node --test` over `web/test/*.mjs` importing `../dist/js`; Playwright (preinstalled) for screenshots.

**Spec:** `docs/superpowers/specs/2026-12-17-server-room-design.md` (mockup: `docs/superpowers/specs/mockups/2026-12-17-server-room-mockup.png`). The city view spec `2026-12-17-city-view-design.md` still binds everything this plan doesn't change.

## Global Constraints

- **Static site.** Every verdict, and which rule matched, comes from the Python engine. TypeScript only draws.
- **The scene JSON may only grow.** Existing fields keep their names and meaning. `web/src/types.ts` mirrors the JSON exactly.
- **No 3D or drawing library.** Plain SVG only. No camera rotation.
- **AWS name first.** The metro word comes second and smaller, e.g. "security group (ticket gate)", "In rules", "Out rules".
- **Lights:** "anything" = green ✓, "some" = amber ~, "nothing" = red ✕. Always both a colour and a symbol.
- **No scrollbars on the map.** It opens fitted, and zoom runs from fitted to 4× the 100% size. At 100% and above, all text is 11px or more.
- **Zoomed out:** labels under 11px on screen fade out. These always stay drawn: ✕ marks and counts, subnet names, server names, and the room's wall titles.
- **A plain scroll wheel scrolls the page.** Ctrl + wheel and pinch zoom; drag pans. A drag under 4px counts as a click.
- **`prefers-reduced-motion`:**
  - zoom and roof lift are cuts;
  - the room shows its finished state;
  - the city appears built;
  - no turnstile spins and no barrier drops;
  - the "Look inside" label shows without pulsing.
- **Typing never replays.** A redraw that keeps the same selected trip keeps the zoom, the room and the finished states.
- **Plaque labels are upright text,** never slanted.
- **Existing tests keep passing:** pytest (214 today) and `npm test` (126 today). Where a task changes an existing test, the task says so and why.
- **Commit messages end with:**
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01QJesfguDCzxHkMDiSinRGx
  ```
- **How to run things:**
  - Python: `.venv/bin/python -m pytest -q` from the repo root.
  - Web: `npm test` from `web/` (it builds, then tests).
  - Regenerate a scene fixture with `.venv/bin/python -c "import json,pathlib; from tfsandbox.web import run; pathlib.Path('web/test/NAME.scene.json').write_text(json.dumps(json.loads(run(pathlib.Path('SRC').read_text()))['scene'], indent=1))"`, where SRC is `examples/NAME/main.tf`, or `web/test/configs/NAME.tf` for `natpriv` and `twovpc`.

## Review Focus

1. **A server with two security groups, where only the second group's rule matches.** The lit plaque must be in the second group, never the first. Test: Task 2, `test_pass_names_matching_group_and_rule`.
2. **Typing while the room is open.** The room stays open in its finished state, with no zoom or train replay. Test: Task 4, `reconcile keeps the room` and `shouldAutoZoom ignores a trip already zoomed`.
3. **Leaving the room, then typing.** The student must not be pulled back in. Test: Task 4, `shouldAutoZoom returns null after leaving`.
4. **An edit that deletes the server whose room is open.** The room closes and nothing crashes. Test: Task 4, `reconcile closes a room whose server is gone`.
5. **A server with many rules (12 or more), or a big network fitted small.** Plaques never overlap, the room fits, and the always-shown labels stay. Tests: Task 5, `twelve plaques don't overlap`; Task 1, `fit contains the whole box`; and the Task 9 screenshot check.

---

### Task 1: Zoom and fit for the map

**Files:**
- Create: `web/src/camera.ts`, `web/test/camera.test.mjs`
- Modify: `web/src/main.ts`, `web/src/city.ts` and `web/src/plain.ts` (stop setting `width`/`height`; add `data-keep` to the always-shown labels), `web/page.html` (zoom controls), `web/style.css` (`.map-scroll` becomes a fixed-height, `overflow: hidden` box; fade rules), `web/test/pages.test.mjs` (pins the three zoom buttons)

**Interfaces:**
- **Produces, in `camera.ts`** (pure, no DOM, except `attachCamera`):
  - `type Box = { x: number; y: number; w: number; h: number }`;
  - `fit(content: Box, viewport: { w: number; h: number }, margin = 16): Box`. It returns a viewBox with the viewport's aspect ratio, containing `content` plus the margin, centred;
  - `zoomAt(view: Box, factor: number, focus: { x: number; y: number }, limits: { minW: number; maxW: number }): Box`. `factor > 1` zooms in. `focus` stays at the same screen spot. The result's `w` is clamped to `[minW, maxW]`;
  - `panBy(view: Box, dxScreen: number, dyScreen: number, viewportW: number): Box`;
  - `limitsFor(content: Box, viewport: { w: number; h: number }): { minW: number; maxW: number }`. `maxW` is `fit(content).w`, and `minW` is `viewport.w / 4` (4× of 100%);
  - `pxPerUnit(view: Box, viewportW: number): number`;
  - `attachCamera(svg: SVGSVGElement, content: Box, onChange: (view: Box) => void): { fit(): void; zoomBy(f: number): void; get(): Box; set(v: Box): void }`. It wires Ctrl/pinch-wheel, pointer drag (4px click threshold), two-pointer pinch and `pxPerUnit` → the CSS variable `--px` on the svg.
- **Produces, in CSS:** `svg.metro text:not([data-keep])` fades out (`opacity: 0`, 150 ms) when `font-size × --px < 11`. Implement it as a `zoomed-out-N` class set by `onChange`; the builder picks the mechanism.
- **Produces, for later tasks:** `renderCity` and `renderPlain` return the content `Box` they drew (`cityBounds` / `{0, 0, lay.width, lay.height}`). Their return type changes from `void` to `Box`.

- [ ] **Step 1: Write failing tests in `camera.test.mjs`.**
  - **`fit contains the whole box`:** `fit({x:0,y:0,w:2000,h:500},{w:800,h:400})` contains the content (with the 16 margin), and `w/h === 2`.
  - **`fit centres`:** the content's centre equals the result's centre, to 1e-9.
  - **`zoomAt keeps the focus`:** after `zoomAt(v, 2, f, limits)`, the focus point's fraction across the view is unchanged, and `w` is halved.
  - **`zoomAt clamps`:** zooming in 100× gives `w === limits.minW`; zooming out 100× gives `w === limits.maxW`.
  - **`panBy moves by screen pixels`:** `panBy(v, 100, 0, 400)` moves `x` by `-100 * v.w / 400`.
  - **`limitsFor`:** `maxW === fit(content, vp).w` and `minW === vp.w / 4`.
- [ ] **Step 2: Run `npm test`.** Expected: the new tests fail (module missing).
- [ ] **Step 3: Implement `camera.ts`.** Then wire `main.ts`:
  - fit on a new scene, a mode switch, and **Fit**;
  - keep the view on redraws;
  - fit again if the kept view no longer overlaps the content box.
- [ ] **Step 4: Add the controls and CSS.**
  - In `page.html`, add `+`, `−`, `Fit` buttons inside the map area (bottom-right), each with an `aria-label`.
  - Remove `.map-scroll`'s `overflow: auto` and its `max-height`. Give it `height: 48vh` and `overflow: hidden`.
  - Put `data-keep` on: ✕ badges and counts, subnet name text, server name text.
- [ ] **Step 5: Run `npm test`, then look at it.**
  - **Screenshots:** take City and Plain for nacl-trap and twovpc at 1440×900 (`ignoreHTTPSErrors: true`), into the scratchpad.
  - **Check fitted:** no scrollbar, and the whole diagram is visible.
  - **Check zoomed in:** after pressing `+` 3 times, labels are back and the smallest visible text is ≥11px.
  - **Check redraws:** typing a space in the live editor keeps the zoom.
- [ ] **Step 6: Commit.** `Map fits on open, with zoom and drag instead of scrollbars`

---

### Task 2: City NAT label for a road that stops at its booth

**Files:** Modify `web/src/city.ts` (`drawRoadLabels`), `web/test/city.test.mjs`.

**Interfaces:**
- **Produces:** `cityRoadLabelSpots(lay: Layout): { kind: Road["kind"]; at: Point; anchor: "start" | "end" }[]` (exported, pure). `drawRoadLabels` draws from it.

- [ ] **Step 1: Write the failing test `a NAT road that ends at its booth is labelled at its lane, not by the gateway`.**
  - Use the natpriv fixture.
  - Assert that the `nat` spot lies outside `cityGateColumn(lay, cityId)`.
  - Assert that it is within 40 screen units of the booth-ending road's lane midpoint (`cityPoint` of that point).
  - Also assert that guarded-db's `nat` spot still sits in the gateway column.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement it.** Mirror Plain's rule (`plain.ts` `roadLabels`): a NAT road that ends at a booth is labelled above its own lane; any other NAT road keeps the gateway column.
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit.** `City: label a NAT road that stops at its booth at its own lane`

---

### Task 3: The engine names the rule that let a trip through

**Files:** Modify `tfsandbox/gates.py`, `tfsandbox/describe.py`, `tfsandbox/scene.py`, `web/src/types.ts`; regenerate all six `web/test/*.scene.json`. Test: create `tests/test_matched_rule.py`.

**Interfaces:**
- **Produces, in `gates.py`:**
  - `Gate` gains `rule: str | None = None`.
  - On a **passing** check, `gate_security_group`, `gate_sg_egress_to` and `gate_sg_ingress_from` set `subject` to the matching group's address (today it's `owner_groups[0]`) and `rule` to the matching line. Failing checks are unchanged, with `rule=None`.
  - `_rule_matches_peer` also returns the matched peer token: the CIDR string, the group address, or `"self"`.
- **Produces, in `describe.py`:** `sg_rule_line(model: Model, rule: dict, direction: Direction, peer: str) -> str`. It gives one line, exactly as `sg_rule_lines` prints it for that peer. `sg_rule_lines` is rebuilt on it, and its output is unchanged.
- **Produces, in the scene:** every `checks[]` entry gains `"subject": str | null` and `"rule": str | null`.
- **Produces, in `types.ts`:** `Check` gains `subject: string | null; rule: string | null`.
- **Matching for internet trips:** `gate_security_group` (internet) uses the first CIDR in the matching rule that `_reaches_internet`.

- [ ] **Step 1: Write the failing tests in `tests/test_matched_rule.py`.** Build them with `model_from_hcl(example_tf("guarded-db"))` and `build_scene`.
  - **`test_pass_names_matching_group_and_rule`:** the app→db:5432 car's `"Security group (destination)"` check has `subject == "aws_security_group.db_sg"` and `rule == "tcp 5432 from app_sg"`.
  - **The second-group case:** with a `str.replace` that gives `aws_instance.db` two groups, `[aws_security_group.web_sg.id, aws_security_group.db_sg.id]`, the subject is `db_sg` and not `web_sg`.
  - **`test_internet_pass_names_cidr_rule`:** app→internet:443's `"Security group"` check has a rule ending in `" to 0.0.0.0/0"`, and the rule is one of `sg_rule_lines(model, app_sg, "egress")`.
  - **`test_failed_check_has_no_rule`:** db→app:8080's failing check has `rule is None` and `subject == "aws_security_group.db_sg"`.
  - **`test_rule_lines_unchanged`:** `sg_rule_lines` output for every group in guarded-db equals the committed fixture's `buildings[].gate.groups[].rules_in`/`rules_out`.
  - **`test_every_check_has_subject_and_rule_keys`.**
- [ ] **Step 2: Run `.venv/bin/python -m pytest tests/test_matched_rule.py -q`.** Expected: fail.
- [ ] **Step 3: Implement it.** Then regenerate all six fixtures with the command in Global Constraints, and update `types.ts`.
- [ ] **Step 4: Run both suites.**
  - Expected: pytest 214 + new tests, all passing; `npm test` passing.
  - If an existing test pins the exact `checks` dict, extend it to the new keys, and say so in the commit body.
- [ ] **Step 5: Commit.** `Engine: a passing security group check names its rule`

---

### Task 4: View state for the room

**Files:** Modify `web/src/view.ts`, `web/test/view.test.mjs`, `web/src/main.ts` (Escape handling only).

**Interfaces:**
- **Produces, in `view.ts`:**
  - `View` gains `room: string | null; leftRoomFor: string | null`. Existing `View` literals in tests gain both as `null`; say so in the commit body.
  - `onTripPath(car: Car, buildingId: string): boolean`. It is true when `buildingId` is the car's source, or (for a trip between servers) its destination.
  - `inspectGate(view, target, scene)` gains a `scene` argument. For a turnstile on the selected trip's path, it keeps `selected` and sets `room` to the server. For any other target, it behaves as today and also sets `room` for a turnstile.
  - `openRoom(view: View, buildingId: string): View`.
  - `leaveRoom(view: View): View`. It sets `room: null` and `leftRoomFor: view.selected`.
  - `pressEscape(view: View): View`. With a room open, it is `leaveRoom`; otherwise it clears `selected`, as today.
  - `selectTrip` also sets `room: null`, and sets `leftRoomFor: null` when the selection changes.
  - `reconcile` drops `room` when its building is gone, and drops `leftRoomFor` when its car is gone.
  - `shouldAutoZoom(view: View, car: Car | null, scene: Scene): string | null`. It returns the stopped server's id when `car.blocked.gate` is `"Security group"` (the source) or `"Security group (destination)"` (the destination), `view.room` isn't already that server, and `view.leftRoomFor !== car.id`. Otherwise it returns null.
  - `lookInsideTarget(car: Car): string | null`. For an arriving trip it returns the destination (between servers) or the source (to the internet); otherwise null.

- [ ] **Step 1: Write failing tests in `view.test.mjs`** (guarded-db fixture; `stopped = "aws_instance.db>aws_instance.app:8080"`, `arrives = "aws_instance.app>aws_instance.db:5432"`).
  - **`shouldAutoZoom`:**
    - it returns `"aws_instance.db"` for `stopped`;
    - null for `arrives`;
    - null for `aws_instance.web>aws_instance.db:5432` (stopped at a NACL);
    - **`shouldAutoZoom returns null after leaving`:** null once `leftRoomFor === stopped`;
    - **`shouldAutoZoom ignores a trip already zoomed`:** null when `room === "aws_instance.db"`.
  - **`reconcile keeps the room`:** same scene, so `room` and `leftRoomFor` are unchanged.
  - **`reconcile closes a room whose server is gone`:** use a scene copy without `aws_instance.db`.
  - **`inspectGate`:**
    - a turnstile on the path (`arrives`, db) keeps `selected` and opens the room;
    - one off the path (`arrives`, web) clears `selected`.
  - **`pressEscape`:** the first press with a room open leaves the room and keeps `selected`; the second press clears `selected`.
  - **`selectTrip`:** picking a different trip clears `leftRoomFor`.
  - **`lookInsideTarget`:**
    - `arrives` gives `"aws_instance.db"`;
    - `"aws_instance.app>internet:443"` gives `"aws_instance.app"`;
    - `stopped` gives null.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement it.** In `main.ts`, replace the Escape handler's body with `view = pressEscape(view)`, and pass `scene` to `inspectGate`.
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit.** `View state for the server room`

---

### Task 5: The room's model and story (pure)

**Files:** Create `web/src/room.ts`, `web/test/room.test.mjs`.

**Interfaces:**
- **Produces, in `room.ts`:**
  - `type Plaque = { groupId: string; text: string; lit: boolean; at: Point }`. `at` is a room-ground point.
  - `type Wall = { dir: "in" | "out"; title: string; groups: { id: string; label: string; at: Point }[]; plaques: Plaque[]; empty: string | null; door: Point }`.
  - `type RoomStory = { door: "in" | "out"; outcome: "through" | "stopped"; missing: string | null; noGroup: boolean; path: Point[] } | null`.
  - `type RoomModel = { building: Building; size: { w: number; d: number }; walls: { in: Wall; out: Wall }; story: RoomStory; noGroupText: string | null }`.
  - `roomModel(scene: Scene, buildingId: string, car: Car | null): RoomModel`.
  - `PLAQUE_PITCH = 26` (room units between plaques).
- **Values pinned by the spec:**
  - wall titles `"In rules · who may enter"` and `"Out rules · where it may go"`;
  - empty texts `"no inbound rules"` / `"no outbound rules"`;
  - missing text `"missing: {protocol} {port} → {peer}"` for out and `"missing: {protocol} {port} from {peer}"` for in. `{peer}` is the peer building's `label`, or `"the internet"`;
  - no group: walls empty with `noGroupText` `"no security group attached"`, or `"{address} isn't in this plan"` when the check's detail says the group is absent, and `missing` = `"missing: a security group"`.
- **Rules:**
  - A plaque is lit only when the car's matching check (`"Security group"` for a source, `"Security group (destination)"` for a destination) passed, its `subject` equals the plaque's group, and its `rule` equals the plaque's text. Every plaque with that text in that group lights.
  - Story `door`: `"out"` when `buildingId === car.source`, `"in"` when it is the destination.
  - `story` is null when `car` is null or not on the path.
  - `path` is axis-aligned room-ground points from the server to the door (out) or from outside the door to the server (in), stopping at the door when stopped.

- [ ] **Step 1: Write failing tests in `room.test.mjs`** (guarded-db).
  - **Stopped trip:** db with `stopped` gives story `{door: "out", outcome: "stopped", missing: "missing: tcp 8080 → app", noGroup: false}`, and nothing is lit.
  - **Arriving trip:** db with `arrives` gives `{door: "in", outcome: "through", missing: null}`, and exactly the plaque `"tcp 5432 from app_sg"` is lit.
  - **No trip:** db with `null` gives a null story, In plaques `["tcp 5432 from app_sg"]`, and Out `empty === "no outbound rules"`.
  - **No security group:** a scene copy where the db car's failing check detail is `"no security group attached"` and db's `gate.groups` is `[]` gives `noGroup: true`, `missing: "missing: a security group"` and `noGroupText: "no security group attached"`.
  - **Path:** every story `path` segment is axis-aligned, and a stopped path ends at the door.
  - **`twelve plaques don't overlap`:** a scene copy giving db 12 inbound rule lines gives 12 plaques, each `PLAQUE_PITCH` apart along the wall, with the wall length grown to fit.
  - **Internet trip:** an internet car's missing text says `"the internet"`.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement `roomModel`.**
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit.** `Server room: the model and the story`

---

### Task 6: Drawing the room, and the zoom into it

**Files:** Create `web/src/roomScene.ts`. Modify `web/src/main.ts`, `web/style.css`, `web/src/city.ts` (export `cityBuildingBox`), `web/src/plain.ts` (export `plainBuildingBox`). Test: `web/test/room.test.mjs` (add pure cases).

**Interfaces:**
- **Consumes:** `roomModel` (Task 5); `attachCamera`, `fit` and `Box` (Task 1); `View.room`, `shouldAutoZoom`, `leaveRoom` and `lookInsideTarget` (Task 4); `LIGHT`, `actionable` and `TURNSTILE` from `look.ts`; `cityPoint` and `HEIGHT` from `city.ts`.
- **Produces:**
  - `cityBuildingBox(lay: Layout, buildingId: string): Box` and `plainBuildingBox(lay: Layout, buildingId: string): Box`, both pure;
  - `roomBounds(model: RoomModel): Box`, pure;
  - `renderRoom(svg: SVGSVGElement, model: RoomModel, opts: { reduced: boolean; onBack: () => void }): Box`;
  - `zoomInto(svg: SVGSVGElement, from: Box, to: Box, ms: number, done: () => void): () => void` (it returns a cancel function).

**The room's look:**
- Floor and two back walls in the city's colours: In on the left, Out on the right.
- Group header strips and plaques are upright `<text>` at 11px or more, with a halo.
- The doors carry the server's `LIGHT` for that direction.
- The server box sits in the middle, with its name and `"instance · server"`.
- A "← Back to the city" button, wired with `actionable`.
- `data-keep` on the wall titles and the server name.

**Story beats** (CSS classes on the room svg; reduced motion jumps to the last one):
1. `walk`: the train moves along `story.path` (reuse `runTrain` from `train.ts`).
2. Then either:
   - `stopped`: the barrier drops (a red bar animates down), then the dashed `missing` slot appears on that wall, then the ✕ by the door;
   - `through`: the turnstile spins, and the lit plaque turns green with ✓.

**Wiring in `main.ts`:**
- When a trip's map run finishes and `shouldAutoZoom` gives a server, `zoomInto` from the current view to that server's box (`cityBuildingBox` or `plainBuildingBox` by mode), over 600 ms, then `renderRoom`. With reduced motion, `renderRoom` at once.
- When `view.room` is set by a click, do the same, without waiting for a run.
- The room uses `attachCamera` with `roomBounds(model)` as its content: it opens fitted, and has the same zoom controls and drag.
- On a redraw with `view.room` set, draw the room at once in its finished state, keeping the camera view.
- **Leaving:** "Back to the city" and the first Escape call `leaveRoom`, then redraw the map and fit to the view from before the zoom.
- **Focus:** it moves to the Back button when the room opens, and returns to the server's turnstile when it closes.
- **Look inside:** after an arriving trip's run, the `lookInsideTarget` turnstile gets the class `look-inside` (3 pulses) and an 11px "Look inside" label. Both clear on the next trip pick.
- **Replay:** Replay with a room open replays the map run, then the zoom and the story.

- [ ] **Step 1: Write failing tests.**
  - **`cityBuildingBox`:** the box contains `cityPoint` of the building's four ground corners and its roof (`HEIGHT.platform + HEIGHT.building`).
  - **`plainBuildingBox`:** the box equals the building's layout rect.
  - **`roomBounds`:** the box contains every plaque `at`, both doors and the server box, for db with `stopped`.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement `roomScene.ts`, the CSS and the wiring.**
- [ ] **Step 4: Run `npm test`, then look at it.** Build, serve `web/dist`, and screenshot guarded-db, into the scratchpad:
  1. City, `stopped` picked: the room after the story, showing the dashed slot "missing: tcp 8080 → app", the barrier down and the ✕.
  2. City, `arrives` picked: the "Look inside" hint on db; then, after clicking db's turnstile, the room with "tcp 5432 from app_sg" lit green.
  3. Plain, `stopped` picked: the same room.

  Check by eye: plaques are upright, nothing overlaps, and both door lights are visible.

  Then check behaviour:
  - typing a space in the editor keeps the room without replaying;
  - Escape leaves the room, a second Escape clears the trip;
  - typing after leaving doesn't re-enter.
- [ ] **Step 5: Commit.** `Server room: draw it, zoom into it, tell the story`

---

### Task 7: Gates act on the map

**Files:** Modify `web/src/train.ts`, `web/test/train.test.mjs`, `web/src/main.ts`, `web/style.css`.

**Interfaces:**
- **Produces, in `train.ts`:** `gateMoments(path: CarPath, end: TripEnd): { t: number; kind: "spin" | "drop"; role: Role; index: number }[]`.
  - `t` is the fraction of the run (after `pointAlong`'s easing is inverted) at which the train reaches each `door` or `destDoor` point it passes ("spin"), and its stop point when `end` is a turnstile or fence ("drop").
  - The result is sorted by `t`.
- **Wiring:** `main.ts` adds `spin` to the matching `.turnstile` at its `t`, and `drop` to the stopping turnstile or fence just before the ✕ shows. CSS: `.turnstile.spin` rotates its arm once (400 ms); `.drop` animates a red bar down (250 ms). Reduced motion: neither class is added.

- [ ] **Step 1: Write failing tests (guarded-db layout).**
  - `arrives` gives a spin at its source door and at its destination door, with `0 < t1 < t2 < 1`, and no drop.
  - `stopped` gives exactly one `drop`, at `t === 1`, at the source's door index.
  - `aws_instance.web>aws_instance.db:5432` (a NACL stop) gives a spin at web's door and a drop at the guard's index.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement it and wire it up.**
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit.** `Map: turnstiles spin and barriers drop as the train passes`

---

### Task 8: The city builds itself

**Files:** Modify `web/src/city.ts`, `web/src/main.ts`, `web/style.css`, `web/src/view.ts` (or a small helper in `main.ts`), `web/test/view.test.mjs`.

**Interfaces:**
- **Produces, in `view.ts`:** `networkKey(scene: Scene, exampleName: string | null): string`. It is the example name plus the sorted VPC (city) ids. A build runs when the key differs from the last drawn key.
- **Produces, in `city.ts`:** `renderCity` accepts `opts.build: boolean`. When true, it tags groups with the classes `build-platform`, `build-building`, `build-fence` and `build-road`, plus `--i` (stagger index, in building order).
- **CSS:** the build runs in about 1.5 s total (platforms, then buildings staggered at 60 ms, then fences, then roads drawing in with `stroke-dashoffset`).
- **Behaviour:**
  - City only.
  - It is skipped with reduced motion.
  - Picking a trip or clicking during the build finishes it at once (the svg gets class `built`).

- [ ] **Step 1: Write failing tests.**
  - `networkKey` is equal for guarded-db and the same scene with one extra car.
  - It differs for three-tier vs guarded-db.
  - It differs when the example name changes.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run `npm test`.** Then check in the browser that switching examples builds the city, and typing doesn't.
- [ ] **Step 5: Commit.** `City builds itself when a map first appears`

---

### Task 9: Final check

**Files:** Modify `README.md` (the map paragraph: zoom controls, the server room, "Look inside").

- [ ] **Step 1: Run every test.** Run pytest, then `cd web && npm test`. Write down the counts.
- [ ] **Step 2: Take screenshots.**
  - At 1440×900, `ignoreHTTPSErrors: true`, into the scratchpad.
  - For every example, plus the natpriv and twovpc configs pasted into the live page: City and Plain fitted, then zoomed in 3 steps.
  - The guarded-db room, stopped and arriving.
- [ ] **Step 3: Check by eye and by measurement.**
  - No scrollbars.
  - Fitted: the whole diagram is visible, and ✕ marks, subnet names and server names are present.
  - Zoomed in: the smallest visible text is ≥11px.
  - Rooms: no plaque overlaps.
  - With reduced motion emulated, no animation runs and the room shows its finished state.
- [ ] **Step 4: Go through the spec.** Check its Goals and Anti-goals one by one, noting where each is met.
- [ ] **Step 5: Commit the README.** `README: zoom and the server room`
