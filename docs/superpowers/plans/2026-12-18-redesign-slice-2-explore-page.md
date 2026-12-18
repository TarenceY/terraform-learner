# Redesign slice 2: the Explore page, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One Explore page in layout D: header with the picker, a CodeMirror editor that highlights the blocking resource block, the map with its toolbar, a connections table under it, and a panel that lists the checks in order.

**Architecture:** The page shell (`page.html`) becomes `explore.html`; `index.html` and `examples.html` become redirects to it (slice 4 replaces `index.html` with the home page). The editor is the site's first runtime dependency: `web/src/editor.ts` wraps CodeMirror 6 and `build.mjs` bundles it with esbuild into `dist/js/editor.js`, stamped like every other module. The line board's drawing is replaced by a connections table (`connections.ts`); its data functions (`boardLanes`, `stationFor`) stay in `board.ts` and feed both the table and the panel's "checks in order". The engine's explanations split into an AWS reason and an analogy text.

**Tech Stack:** TypeScript 5.9 (`tsc`, no bundler for the rest), CodeMirror 6 (`@codemirror/state`, `@codemirror/view`, `@codemirror/language`, `@codemirror/commands`, `@codemirror/theme-one-dark`, `codemirror-lang-hcl` 0.3), esbuild 0.28 (build only), jsdom 31 (tests only), Python 3 engine run in Pyodide.

**Spec:** `docs/superpowers/specs/2026-12-18-site-redesign-design.md` (sections "Explore", "Constraints", "Settled by the builder check", delivery slice 2).

## Global Constraints

- Every label: "AWS term (analogy word)", AWS term first. Old metro words (`STALE_WORDS` in `web/src/words.ts`) never appear in pages, compiled JS or engine output.
- No network request beyond what the page loads today (Pyodide CDN, PyPI) plus the editor's own bundled code. The Terraform never leaves the page. No web fonts in this slice: system font stacks only (`system-ui, …` and `ui-monospace, …`).
- The web code stays plain `tsc`-compiled ES modules; esbuild bundles only the editor, into one file `dist/js/editor.js`, whose import is stamped by `stamp.mjs` like the others.
- No change to the engine's verdicts or to what Terraform it accepts. The JSON gains one field (`blocked.analogy`); nothing else changes shape.
- Laptops from 1280 px wide; below 1100 px the existing stacking rule stays. No phone layout.
- Keyboard: every control reachable; connections table rows selectable by keyboard; Escape behaviour unchanged.
- Reduced motion: unchanged.
- Python suite (227) and web suite (235) stay green; tests whose subject is rewritten are rewritten in the same task.
- Commits end with the session's attribution lines; work on `claude/beautiful-dirac-pgzcbl`.

## Review Focus

1. **Typing after selecting a blocked connection.** The engine's line span belongs to the text it last read; while the editor text differs (mid-edit, or a parse error keeps the last good map), no lines are highlighted. Test in Task 6.
2. **"Copy to edit" over a draft the person wrote.** It must ask before replacing a draft that is neither empty, nor the starter, nor this example. Test in Task 3.
3. **A bad `#example=` hash** (unknown name, empty, other hash text): Explore opens on "Your Terraform", no error. Test in Task 3.
4. **A blocked connection with no block to show** (two VPCs in `twovpc`; a route table that isn't in the Terraform): the editor highlights nothing and the panel names what's missing. Tests in Task 5 and Task 6.
5. **Storage blocked** (private mode throws on `sessionStorage`): the picker and editing still work; the draft just isn't kept. Test in Task 3.

---

### Task 1: Engine: the AWS reason and the analogy, apart

**Files:**
- Modify: `tfsandbox/scene.py` (`_EXPLANATIONS`, `explain`, new `analogy_for`, `_car`)
- Modify: `tests/test_scene.py`
- Modify: `web/src/types.ts` (`Blocked.analogy`)
- Regenerate: `web/test/*.scene.json`

**Interfaces:**
- Produces: `_EXPLANATIONS: dict[str, tuple[str, str]]` (gate name → (reason, analogy)); `explain(gate) -> str` returns the reason (fallback `gate.detail`); `analogy_for(gate) -> str | None` (fallback `None`). Scene JSON `blocked` gains `"analogy": str | null`; `"explanation"` now holds the reason only. TS: `Blocked.analogy: string | null`.

**Copy rules.** The *reason* is at most two sentences, in AWS words only (no analogy words), and names the AWS term. The *analogy* says why the shape fits the AWS thing, names the analogy word and the AWS term. Examples the spec pins: security group: "A security group is drawn as a turnstile because a turnstile remembers you: once it let you out, it lets you back in. Security groups are stateful the same way." Network ACL: "A network ACL is drawn as a fence because a fence has no memory: it checks you on the way out and again on the way back, so the reply needs its own rule. This is where the town picture bends: in real AWS the reply is a separate stream of packets, not the same traveller coming home."

- [ ] **Step 1: Rewrite the explanation tests in `tests/test_scene.py`.** Keep `test_every_gate_has_an_explanation` and `test_explanations_use_no_stale_words` (run over both texts). Replace `test_explanations_name_aws_term_then_analogy` and `test_nacl_explanations_keep_the_reply_ports` with:

```python
ANALOGY_WORDS = re.compile(r"\b(towns?|neighbourhoods?|turnstiles?|fences?|roads?|booths?|buildings?|trips?|travellers?)\b", re.I)

def test_reasons_use_aws_words_only():
    for gate, (aws, _analogy) in AWS_THEN_ANALOGY.items():
        reason = _EXPLANATIONS[gate][0]
        assert aws.lower() in reason.lower(), gate
        assert not ANALOGY_WORDS.search(reason), (gate, ANALOGY_WORDS.search(reason).group())
        assert len(re.findall(r"[.!?](\s|$)", reason)) <= 2, gate

def test_analogies_name_the_shape_and_the_aws_term():
    for gate, (aws, analogy) in AWS_THEN_ANALOGY.items():
        text = _EXPLANATIONS[gate][1].lower()
        assert analogy in text and aws.lower() in text, gate

def test_security_group_analogies_remember_and_nacl_analogies_dont():
    for gate in ("Security group", "Security group (destination)"):
        assert "remembers" in _EXPLANATIONS[gate][1]
    for gate in ("NACL", "NACL (destination)", "NAT subnet NACL"):
        assert "no memory" in _EXPLANATIONS[gate][1]

def test_nacl_reasons_keep_the_reply_ports_and_analogies_bend():
    for gate in ("NACL", "NACL (destination)"):
        assert "1024-65535" in _EXPLANATIONS[gate][0]
        assert "picture bends" in _EXPLANATIONS[gate][1]

def test_blocked_car_carries_reason_and_analogy():
    s = build_scene(model_from_hcl(example_tf("nacl-trap")))
    car = next(c for c in s["cars"] if c["id"] == "aws_instance.trapped>internet:443")
    assert car["blocked"]["explanation"] == _EXPLANATIONS["NACL"][0]
    assert car["blocked"]["analogy"] == _EXPLANATIONS["NACL"][1]
```

  `test_nacl_explanation_mentions_reply` keeps passing (the NACL reason mentions the reply). Add `"NAT subnet NACL": ("network ACL", "fence")` to `AWS_THEN_ANALOGY` if absent.

- [ ] **Step 2: Run** `source /tmp/claude-0/s/802531068061/scratchpad/venv/bin/activate && python -m pytest -q tests/test_scene.py`. Expected: the new tests FAIL (strings are not tuples / no `analogy` key).
- [ ] **Step 3: Implement.** Rewrite every `_EXPLANATIONS` entry as a `(reason, analogy)` tuple by the copy rules; `explain` returns `[0]`; add `analogy_for`; `_car` adds `"analogy": analogy_for(gate)`. Update `explain`'s docstring.
- [ ] **Step 4: Run the Python suite.** Expected: all pass.
- [ ] **Step 5: Regenerate the six web fixtures** (four examples from `examples/<name>/main.tf`, `natpriv` and `twovpc` from `web/test/configs/<name>.tf`) with `tfsandbox.web.run(text, "[]")`, writing the `scene` object as the existing files do (same indent; check with `git diff --stat` that only `explanation`/`analogy` lines change). Add `analogy: string | null;` to `Blocked` in `web/src/types.ts`. Run `cd web && npm test`. Expected: all pass.
- [ ] **Step 6: Commit** "Engine: explanations split into the AWS reason and the analogy".

---

### Task 2: The editor bundle

**Files:**
- Modify: `web/package.json` (dependencies: `@codemirror/state`, `@codemirror/view`, `@codemirror/language`, `@codemirror/commands`, `@codemirror/theme-one-dark`, `codemirror-lang-hcl@^0.3.0`; devDependencies: `esbuild@^0.28.2`, `jsdom@^31.3.0`), `web/package-lock.json`
- Create: `web/src/editor.ts`
- Modify: `web/build.mjs` (bundle step before the version hash)
- Create: `web/test/dom.mjs` (test utility), `web/test/editor.test.mjs`

**Interfaces:**
- Produces (`web/src/editor.ts`):

```ts
export type Span = [first: number, last: number]; // 1-based, inclusive, as the engine reports
export interface CodeEditor {
  view: EditorView;                    // for tests and focus checks
  getText(): string;
  setText(text: string): void;         // replaces the document; does not call onChange; clears the highlight
  setReadOnly(readOnly: boolean): void;
  highlight(span: Span | null): void;  // red band on lines first..last, scrolled into view; null clears; a span past the end is clamped, a span wholly past it clears
}
export function createEditor(parent: HTMLElement, options: { label: string; onChange: (text: string) => void }): CodeEditor;
```

  Extensions: `lineNumbers()`, `history()`, `keymap.of([...defaultKeymap, ...historyKeymap])`, `hcl()`, `oneDark`, `EditorView.contentAttributes.of({ "aria-label": options.label })`, a `Compartment` for `EditorState.readOnly` + `EditorView.editable`, and a `StateField<DecorationSet>` driven by a `StateEffect<Span | null>` that puts `Decoration.line({ class: "cm-blocked" })` on each line of the span. `onChange` fires from an update listener only for transactions with `userEvent` (typing, paste, undo), never for `setText`.
- Produces (`web/test/dom.mjs`): `export function useDom(): JSDOM` creates `new JSDOM("<!DOCTYPE html><body></body>", { pretendToBeVisual: true })`, defines on `globalThis` (configurable) `window`, `document`, `Node`, `HTMLElement`, `Element`, `Event`, `KeyboardEvent`, `MouseEvent`, `MutationObserver`, `getComputedStyle`, `requestAnimationFrame`, `cancelAnimationFrame`, and stubs `Range.prototype.getClientRects` / `getBoundingClientRect` (jsdom has no layout; CodeMirror measures). Later tasks' DOM tests use it. Modules under test are imported with `await import(...)` after `useDom()`.

- [ ] **Step 1: Install** the packages above (`npm install …` in `web/`). Expected: lockfile updated, no audit failure that blocks install.
- [ ] **Step 2: Write `web/test/editor.test.mjs`** (imports `../dist/js/editor.js` after `useDom()`):
  - "the editor shows the text with line numbers": `createEditor(div, …)`, `setText("a\nb\nc")` → `getText() === "a\nb\nc"`, `div.querySelectorAll(".cm-lineNumbers .cm-gutterElement")` includes texts "1","2","3".
  - "a span highlights exactly its lines": text of 5 lines, `highlight([2, 4])` → the `.cm-line` elements with class `cm-blocked` are lines 2, 3, 4 (by text); `highlight(null)` → none.
  - "setText clears the highlight and doesn't call onChange": count onChange calls; `highlight([1,1])`, `setText("x")` → no `.cm-blocked`, count 0.
  - "typing calls onChange with the new text": `editor.view.dispatch({ changes: { from: 0, insert: "z" }, userEvent: "input.type" })` → onChange called once with `"z" + old`.
  - "read-only refuses typing": `setReadOnly(true)` → `editor.view.state.readOnly === true` and `.cm-content` has `contenteditable="false"`; `setReadOnly(false)` → `true`.
  - "a span past the end is clamped": 3 lines, `highlight([2, 9])` → lines 2–3; `highlight([7, 9])` → none.
  - "the bundle is self-contained and makes no requests": `dist/js/editor.js` exists, has no `import ` / `import(` / `from "` of a bare or relative module, no `fetch(`, and is under 600 000 bytes.
- [ ] **Step 3: Run** `cd web && npm test`. Expected: FAIL (`dist/js/editor.js` missing or has bare imports).
- [ ] **Step 4: Implement** `src/editor.ts`, then in `build.mjs`, right after the copies and before `buildVersion`, `await build({ entryPoints: [join(web, "src/editor.ts")], bundle: true, format: "esm", minify: true, target: "es2022", outfile: join(dist, "js/editor.js"), allowOverwrite: true, legalComments: "none" })` (esbuild's `build`). It overwrites tsc's unbundled `editor.js`. Add the CodeMirror CSS for `.cm-blocked` to `style.css`: background `rgba(239, 68, 68, .18)`, `box-shadow: inset 3px 0 #ef4444`.
- [ ] **Step 5: Run** `npm test`. Expected: all pass.
- [ ] **Step 6: Commit** "Editor: CodeMirror with HCL colouring and a block highlight, bundled by esbuild".

---

### Task 3: The Explore page shell, the picker and drafts

**Files:**
- Modify: `web/page.html` (becomes the Explore template), `web/pages.mjs`, `web/build.mjs`, `web/style.css`, `web/src/main.ts`
- Create: `web/src/sources.ts`
- Test: `web/test/pages.test.mjs` (rewritten), `web/test/stamp.test.mjs` (reads `explore.html`), `web/test/sources.test.mjs`

**Interfaces:**
- Consumes: `createEditor`, `CodeEditor` (Task 2).
- Produces (`web/src/sources.ts`, pure, no DOM):

```ts
export const EXAMPLES = ["three-tier", "guarded-db", "nacl-trap", "broken-net"] as const;
export type Choice = "yours" | (typeof EXAMPLES)[number];
export const STARTER = "three-tier";
export const DRAFT_KEY = "tfsandbox-draft";                      // unchanged, so today's drafts survive
export function exampleFromHash(hash: string): (typeof EXAMPLES)[number] | null; // "#example=nacl-trap" → "nacl-trap"; anything else → null
export function hashFor(choice: Choice): string;                     // "yours" → "", example → "#example=<name>"
export function loadDraft(storage: Pick<Storage, "getItem"> | null): string | null;   // null on null storage or a throw
export function saveDraft(storage: Pick<Storage, "setItem"> | null, text: string): void; // swallows a throw
export function copyNeedsConfirm(draft: string | null, starter: string, example: string): boolean; // true only when draft is non-empty (after trim) and differs from both
```

- Produces (page ids later tasks use): `#source-pick` (select in the header), `#editor` (CodeMirror mount), `#copy-to-edit` (button, hidden unless an example is shown), `#toggle-code`, `#show-code`, toolbar `#mode-city` ("3D", first) and `#mode-plain` ("2D"), `#zoom-out`, `#zoom-in`, `#zoom-fit`, `#replay`, legend; `#connections` under the map, holding a `.connections-body` div (the table goes here) and then `<details class="add">` with summary "Add a connection" and the `#custom` form (submit "Add connection"); `#panel` (aside, `aria-label="Selected connection"`).

**Page (layout D, left to right):** header: "CloudVane", nav with one link `<a href="explore.html" class="here">Explore</a>`, the picker on the right (options: "Your Terraform", then the four examples by name); main: editor section (dark; a head with a `main.tf` tab, "Read-only example" note when an example is shown, `#copy-to-edit` "Copy to edit", and Hide), map section (status, banner, notes, toolbar row in the order 3D, 2D, −, +, Fit, Replay, Legend, then `.map-scroll` with the svg, then `#connections`), panel aside. Footer as today. The `{{…}}` placeholders shrink to `{{VERSION}}`. The legend's five rows stay.

**Picker behaviour (main.ts):** on load, `exampleFromHash(location.hash)` picks an example, else "yours". "Yours": editor editable, text = the draft, or the starter example's text when there is none. An example: fetched, editor read-only, Copy to edit shown, `history.replaceState` to `hashFor(pick)`. Changing the pick does the same and resets selection and camera as `loadExample` does today. "Copy to edit": if `copyNeedsConfirm(draft, starterText, exampleText)` and `!confirm("Replace your Terraform with this example?")`, stop; else save the example text as the draft, switch the picker to "yours", make the editor editable, keep the map as is (no rebuild animation: keep `exampleName`). Typing saves the draft (only when "yours") and schedules a run as today. `typing()` also counts focus inside `.cm-editor`.

**Redirect pages:** `pages.mjs` exports `renderPage(template, version)` and `redirectPage(target, title)`; build writes `explore.html`, `index.html` → `explore.html` (until slice 4's home page), `examples.html` → `explore.html#example=three-tier`. A redirect page: `<meta http-equiv="refresh" content="0; url=TARGET">`, a link to TARGET, the CloudVane title, no script.

- [ ] **Step 1: Write `web/test/sources.test.mjs`:**
  - `exampleFromHash`: `"#example=nacl-trap"` → `"nacl-trap"`; `"#example=nope"`, `"#example="`, `""`, `"#foo"`, `"#example=three-tier&x=1"` → `null`.
  - `hashFor("yours") === ""`, `hashFor("guarded-db") === "#example=guarded-db"`; round trip for every example.
  - `loadDraft(null) === null`; a storage whose `getItem` throws → `null`; `saveDraft` with a throwing `setItem` doesn't throw.
  - `copyNeedsConfirm`: `(null, S, E)`, `("", S, E)`, `("  \n", S, E)`, `(S, S, E)`, `(E, S, E)` → `false`; `("my own", S, E)` → `true`.
- [ ] **Step 2: Rewrite `web/test/pages.test.mjs`** for one page (`renderPage(template, "abc1234567")`) and the redirects:
  - "Explore is the one page, and it's marked here": has `<a href="explore.html" class="here">Explore</a>`, no `index.html`/`examples.html` links, no `<textarea`.
  - "the header holds the picker": `#source-pick` appears inside `<header>`.
  - "the editor has a main.tf tab, Copy to edit (hidden) and Hide": `id="editor"`, `main.tf`, `id="copy-to-edit"` with `hidden`, `id="toggle-code"`.
  - "the map toolbar reads 3D, 2D, −, +, Fit, Replay, Legend in that order": indexes of `id="mode-city"`, `id="mode-plain"`, `id="zoom-out"`, `id="zoom-in"`, `id="zoom-fit"`, `id="replay"`, `class="legend"` strictly increase, and the buttons' texts are `3D` and `2D`.
  - "connections sit under the map and hold Add a connection": index of `id="connections"` after `class="map-scroll"`; `id="custom"` is after `id="connections"`; summary text "Add a connection".
  - "the panel is the selected connection": `aria-label="Selected connection"`.
  - Keep and adapt: no leftover words, CloudVane title/h1, five-row legend, map is a group, versioned style and script.
  - "the page loads nothing from other sites": no `src="http` or `href="http` in the page.
  - "old addresses go to Explore": `redirectPage("explore.html", …)` contains the meta refresh and a link to `explore.html`; the built `dist/index.html` targets `explore.html` and `dist/examples.html` targets `explore.html#example=three-tier`.
  - `stamp.test.mjs`: read `dist/explore.html` instead of `index.html`.
- [ ] **Step 3: Run** `npm test`. Expected: the new sources and pages tests FAIL.
- [ ] **Step 4: Implement** `sources.ts`, the template, `pages.mjs`, the build's three pages, the CSS for layout D (header bar with picker on the right; dark editor column with the CodeMirror filling it; toolbar row; `#connections` below `.map-scroll`, scrolling with it inside the map column; `main` grid `minmax(260px, 300px) minmax(0, 1fr) minmax(280px, 330px)` from 1100 px up, the existing 1500 px and stacking rules adjusted to it), and main.ts: the editor replaces `#source` (`editor.getText()` where `source.value` was read), the picker, Copy to edit, the moved buttons. The connections table is still the old board in this task: `renderBoard` draws into `#connections .connections-body` (Task 4 replaces it).
- [ ] **Step 5: Run** `npm test`. Expected: all pass. Then serve `web/dist` and check in a browser (Playwright): Explore loads three-tier as "Your Terraform", typing re-runs the map, picking `nacl-trap` makes the editor read-only and sets `#example=nacl-trap`, Copy to edit makes it editable, reloading keeps the draft, `examples.html` lands on three-tier.
- [ ] **Step 6: Commit** "Explore: one page in layout D, CodeMirror, and the examples picker with drafts".

---

### Task 4: The connections table

**Files:**
- Create: `web/src/connections.ts`
- Modify: `web/src/board.ts` (remove `renderBoard` and `drawLane`; keep the data functions and add `stationName`), `web/src/main.ts`, `web/style.css` (drop `.lane`/`.track`/`.stop` board styles)
- Test: `web/test/connections.test.mjs`, `web/test/board.test.mjs` (add `stationName`)

**Interfaces:**
- Consumes: `boardLanes`, `stationFor` (`board.ts`), `useDom` (Task 2).
- Produces:

```ts
// board.ts
export function stationName(gate: string, kind: Lane["kind"]): string; // "Security group out (turnstile out)": sentence-cased AWS term, analogy in brackets
// connections.ts
export type ConnectionRow = { id: string; from: string; to: string; port: number; arrives: boolean; stoppedAt: string | null };
export function connectionRows(scene: Scene): ConnectionRow[];   // scene order; from/to are labels ("internet" for the internet); stoppedAt = stationName of the stopped station
export function renderConnections(
  el: HTMLElement, scene: Scene, colours: Record<number, string>, selected: string | null,
  filter: { title: string; ids: string[] } | null,
  onSelect: (id: string) => void, onShowAll: () => void, onHover: (id: string | null) => void,
): void; // same callback contract as renderBoard
```

**Table:** heading "Connections", then counts "N arrive" and "N blocked" (with a filter: "{title}: N." and a "Show every connection" button instead); a `<table>` with header cells From → To, Port, Result, Stopped at; one row per connection: the first cell holds a `<button type="button" data-trip="ID">` with the port's colour swatch and "web → db" text (click or Enter selects; hover or focus previews the route, leaving clears it, as lanes do); Port; Result "✓ Arrives" or "✕ Blocked"; Stopped at the `stoppedAt` text or "—". The selected row has `aria-selected="true"` and class `selected`; a click anywhere on the row selects. `main.ts` passes `#connections .connections-body` as `el`, so a re-render never touches the "Add a connection" form after it (Task 3 put the form in the page).

- [ ] **Step 1: Write tests.** `board.test.mjs`: `stationName("Security group", "pair") === "Security group out (turnstile out)"`, `stationName("Default route", "internet") === "0.0.0.0/0 route (road out of town)"`, `stationName("Gateway", "internet") === "Internet gateway (town gate)"`. `connections.test.mjs` (guarded-db fixture, under `useDom()`):
  - "one row per connection, in scene order, with labels": `connectionRows(scene).map(r => r.id)` equals `scene.cars.map(c => c.id)`; a known blocked row has `stoppedAt` equal to `stationName` of its stopped gate; arriving rows have `stoppedAt === null`.
  - "counts say how many arrive and how many are blocked": rendered text contains `${ok} arrive` and `${blocked} blocked`.
  - "a row's button selects; hover and focus preview; leaving clears": dispatching `click`, `mouseenter`, `focus`, `mouseleave` on `button[data-trip]` calls the callbacks with the id / `null`.
  - "the selected row is marked": `aria-selected="true"` on exactly that row.
  - "a filter shows its rows and a way back": with `{ title: "From web", ids: [a, b] }`, two body rows and a "Show every connection" button that calls `onShowAll`.
  - "no leftover words in the table": `doesNotMatch(el.textContent, STALE_WORDS)`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement**, and wire `renderConnections` in `main.ts` in place of `renderBoard`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** "Explore: a connections table under the map replaces the line board".

---

### Task 5: The panel: selected connection and the checks in order

**Files:**
- Modify: `web/src/panel.ts` (trip view rewritten; `gateDetails`/`renderGate` unchanged; `SHORT_WHY` removed)
- Test: `web/test/panel.test.mjs` (SHORT_WHY tests replaced)

**Interfaces:**
- Consumes: `boardLanes`, `stationName` (Task 4), `Blocked.explanation` / `Blocked.analogy` (Task 1).
- Produces:

```ts
export function verdictLine(car: Car, scene: Scene): string;          // table below
export function codePointer(car: Car): string | null;                 // null when the car arrives
export function renderPanel(el: HTMLElement, car: Car | null, scene: Scene | null, sourceText: string, gate?: GateDetails | null): void; // gains `scene`
```

**`verdictLine`** ("{src}"/"{dst}" are building labels, "{srcSubnet}"/"{dstSubnet}" their subnets' labels): arrives → `✓ Arrives`; blocked by gate:

| Gate | Line |
|---|---|
| Subnet | `✕ Blocked: {src} isn't in a subnet (neighbourhood)` |
| Destination subnet | `✕ Blocked: {dst} isn't in a subnet (neighbourhood)` |
| Route table | `✕ Blocked at {srcSubnet}'s route table (road signs)` |
| Default route | `✕ Blocked at {srcSubnet}'s 0.0.0.0/0 route (road out of town)` |
| Gateway | `✕ Blocked at the internet gateway (town gate)` |
| NAT subnet route | `✕ Blocked at the NAT gateway (exit booth): its subnet has no route out` |
| NAT subnet NACL | `✕ Blocked at the NAT gateway's network ACL (fence)` |
| Same VPC | `✕ Blocked: the two servers are in different VPCs (towns)` |
| Security group | `✕ Blocked at {src}'s security group (turnstile)` |
| Security group (destination) | `✕ Blocked at {dst}'s security group (turnstile)` |
| NACL | `✕ Blocked at {srcSubnet}'s network ACL (fence)` |
| NACL (destination) | `✕ Blocked at {dstSubnet}'s network ACL (fence)` |
| anything else | `✕ Blocked at {gate}` |

**`codePointer`**: with `blocked.lines` → `Highlighted in the editor: {subject}, lines {a}–{b}.`; without: Route table → `This subnet has no route table association, so there's no block to highlight: it uses the VPC's main route table.`; Same VPC → `The two VPCs aren't linked anywhere in your Terraform, so there's no block to highlight.`; Gateway → `The 0.0.0.0/0 route points at no internet gateway in your Terraform, so there's no block to highlight.`; otherwise `There's no block in your Terraform to highlight for this check.`

**Trip panel, top to bottom:** small heading "Selected connection"; h2 `{src} → {dst} : {port}` (labels); verdict paragraph (`verdict ok|blocked`); the reason (`blocked.explanation`, class `lead`); the pointer (class `culprit`); "The checks, in order" as an `<ol class="checks">`: the lane's stations without the `skipped` ones, each `✓ ` / `✕ ` / `not reached ` + `stationName`, with the check's `detail` in a `<small>` when there is one, class `passed|stopped|unreached`; then `<details open>` "How to fix it" (`blocked.fix`, only when there is one); then `<details>` "Think of it like…" (`blocked.analogy`, only when there is one). An arriving connection shows the verdict, "Every check on the way allows it.", and the checks. No "Show the Terraform" or "Every check" dropdowns in the trip view (the editor shows the code). Nothing selected: the gate details as today, else h2 "Pick a connection" and "Click a row in the table, or a red ✕ on the map."

- [ ] **Step 1: Write tests** in `panel.test.mjs` (keep the `gateDetails` tests; drop the SHORT_WHY ones):
  - `verdictLine` for one fixture car per row of the table that the six fixtures cover (at least: Security group (destination) and NACL from guarded-db / nacl-trap, Same VPC from twovpc, a NAT gate from natpriv if present, an arriving car), asserting the exact strings with the fixture's labels.
  - "every verdict leads with the AWS term and brackets the analogy": for every blocked car in every fixture, the line matches `/\b(subnet|route table|0\.0\.0\.0\/0 route|internet gateway|NAT gateway|VPCs|security group|network ACL)\b[^(]*\(/` and has no `STALE_WORDS`.
  - `codePointer`: a car with lines gives the "Highlighted in the editor" sentence with its subject and lines; the twovpc Same VPC car gives the two-VPC sentence.
  - Rendering (under `useDom()`): for the nacl-trap blocked car, the panel text contains, in this order, "Selected connection", the verdict, the reason, "Highlighted in the editor", "The checks, in order", "How to fix it", "Think of it like…"; the `details` for the fix is open and the analogy's is closed; the checks list has one `.stopped` item, every item after it is `.unreached`, and no item names a NAT station for an internet-gateway trip.
  - "an arriving connection lists every check passed": all items `.passed`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement**, and pass `scene` from `main.ts`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** "Panel: the selected connection, its checks in order, and the analogy under Think of it like".

---

### Task 6: The editor highlights the blocking block

**Files:**
- Create: `web/src/highlight.ts`
- Modify: `web/src/main.ts`
- Test: `web/test/highlight.test.mjs`

**Interfaces:**
- Consumes: `CodeEditor.highlight` (Task 2), `Span`.
- Produces: `export function highlightFor(car: Car | null, sceneText: string, editorText: string): Span | null;` returns `car.blocked.lines` only when `car` is blocked, has lines, and `editorText === sceneText`; otherwise `null`.

**Wiring:** at the end of every `draw()`, `editor.highlight(highlightFor(selectedCar(), sceneText, editor.getText()))`. Typing that changes the text clears the band at once (the editor's `onChange` calls `editor.highlight(null)` before scheduling the run); the next good run draws it again. Hovering a row does not highlight; only the selection does. The highlight scrolls into view only when the span changed since the last call (so typing elsewhere after a re-run doesn't yank the scroll).

- [ ] **Step 1: Write `highlight.test.mjs`** with fixture cars: a blocked car with lines and equal texts → its lines; same car with `editorText` differing by one character → `null`; arriving car → `null`; `null` car → `null`; twovpc's Same VPC car (no lines) → `null`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** and wire; add to `CodeEditor.highlight` the "scroll only when the span changed" rule and an editor test for it (the second `highlight` with the same span dispatches no `scrollIntoView` effect: spy on `view.dispatch`).
- [ ] **Step 4: Run** `npm test`. Expected: all pass. Browser check: pick nacl-trap, select the blocked 443 trip: the NACL block is red and in view; Copy to edit, type a character: the band goes; the map re-runs and it comes back on the new lines.
- [ ] **Step 5: Commit** "Editor: the blocking resource block is highlighted and scrolled into view".

---

### Task 7: README and the whole page in a browser

**Files:**
- Modify: `README.md` (web section: Explore page, the picker and Copy to edit, the editor highlight, the connections table, the panel's checks; `index.html`/`examples.html` now redirect; build needs `npm install` for CodeMirror and esbuild)

- [ ] **Step 1: Update the README.**
- [ ] **Step 2: Run** both suites: `cd web && npm test` and the Python suite. Expected: all pass.
- [ ] **Step 3: Browser check at 1280×800 and 1440×900** (Playwright, proxy settings as in this repo's notes): no horizontal page scroll at 1280; the three columns visible; Hide gives the map the editor's room; keyboard: Tab reaches the picker, the editor, the toolbar, the table rows (Enter selects), the panel's details; Escape deselects; the hover card still works on the map; with `prefers-reduced-motion` nothing animates. Take screenshots for the person.
- [ ] **Step 4: Commit** "README: the Explore page".
