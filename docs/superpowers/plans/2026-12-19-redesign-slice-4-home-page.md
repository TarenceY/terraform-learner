# Redesign Slice 4: Home Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the `index.html` redirect with a short, script-free home page that shows the real 3D map as its picture and sends people to the explorer.

**Architecture:**
- **The picture:** at build time, `build.mjs` renders the three-tier scene with the real 3D renderer, `renderCity`, inside jsdom. It strips the interactive attributes and writes the SVG straight into the home page. The page carries no script, so it never loads Pyodide.
- **The page:** the home page is a template, `web/home.html`, filled by the existing `renderPage` with a new `{{MAP}}` value.
- **Freshness:** a Python test keeps the committed scene fixture equal to the engine's output, so the picture can't drift from what Explore shows.

**Tech Stack:** Node build scripts (`build.mjs`, `pages.mjs`), jsdom (already a devDependency), TypeScript output in `web/dist/js`, plain CSS, `node:test`, pytest, Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-18-site-redesign-design.md` (Goal 6; "The pages → Home"; slice 4)

## Global Constraints

- From the spec, verbatim:
  - "As the Home artboard: the header; a small "For students learning Terraform on AWS" line; the headline "See whether your AWS network lets traffic through, and why not."; one sentence of what it does; **Open the explorer** and **Try the three-tier example** buttons; "No AWS account needed · nothing is deployed · runs in your browser"; the real diagram as the picture (a static snapshot is fine, see "Left to the builder"); three short steps (paste, see every connection, find the line). It does not load Pyodide."
  - "The home page's "Try the three-tier example" opens Explore with that example picked (for example `explore.html#example=three-tier`)."
  - "Fonts: … The site serves the font files itself (or uses system fonts), so it makes no new network requests."
  - "contrast at least 4.5:1 on the light background; reduced motion as today; each slice updates the README."
  - "Old URLs: `examples.html` should redirect or link to `explore.html`."
- **Builder's decisions:**
  - The picture is a static snapshot made at build time from the real renderer, not a live render.
  - The page has no `<script>` at all.
  - It uses system fonts, like Explore.
- Brand: the site is "CloudVane". Terraform is named in page text only, never in the brand.
- The leftover-word rule from slice 1 applies to the home page (`STALE_WORDS` in `web/dist/js/words.js`).
- Tests:
  - Web: `cd web && npm test`; 378 pass at the start.
  - Python: `source /tmp/claude-0/s/802531068061/scratchpad/venv/bin/activate && python -m pytest -q` from the repo root; 230 pass at the start.
  - Neither may go down.

## Review Focus

1. **A narrow screen (390px phone, 768px tablet).** The page must stack into one column with no horizontal scroll, the picture scaled to fit, and the buttons still a comfortable tap size. Task 2's CSS test pins the breakpoint; Task 3's browser check measures it.
2. **The picture is not interactive.** The snapshot must not trap keyboard focus, offer hover cards that never appear, or be read as dozens of separate labels by a screen reader. Task 1 strips `tabindex`, `focusable` and `data-card` and gives the SVG `role="img"` with one label.
3. **A stale picture.** If the engine's scene for three-tier changes, the home picture must change with it. Task 1 adds a Python test that the fixture equals the engine's output.
4. **Reloading from cache after a rebuild.** The home page's stylesheet link must carry the build version like Explore's. Task 2 tests `style.css?v=`.
5. **Leaving the page.** Both buttons and the header's Explore link must reach the right place. "Try the three-tier example" must open Explore with three-tier picked and read-only. Explore must link back Home. Task 2 tests the hrefs; Task 3 clicks through.

---

### Task 1: The map snapshot

**Files:**
- Create: `web/snapshot.mjs`
- Test: `web/test/snapshot.test.mjs`
- Modify: `tests/test_web.py`, to add the fixture freshness test.

**Interfaces:**
- Produces: `export function cityMapSvg(scene: object, label: string): string` in `web/snapshot.mjs`.
  - It returns one `<svg …>…</svg>` element's markup with:
    - `class="iso home-map"`
    - the `viewBox` that `renderCity` sets
    - `role="img"`
    - `aria-label` set to `label`
    - `preserveAspectRatio="xMidYMid meet"`
    - no `tabindex`, `focusable` or `data-card` attributes anywhere
    - no empty `<g id="train">` layer
  - It imports `layout` from `./dist/js/layout.js` and `renderCity` from `./dist/js/city.js`, so it must run after `tsc`.
  - It creates its own JSDOM window and installs only the globals the renderer needs, as `web/test/dom.mjs` does. It removes them again before returning, so a build script that imports it is left clean.
  - Render options: `{ onBuildingClick() {}, onStopClick() {}, onInspect() {}, highlight: null, route: null }`.

- [ ] **Step 1: Write the failing tests** in `web/test/snapshot.test.mjs`. Load `three-tier.scene.json` from `web/test`, and call `cityMapSvg(scene, "A three-tier VPC drawn as a small town")`.
  - `test("the snapshot is the real 3D map")`:
    - Starts with `<svg` and ends with `</svg>`.
    - Has `class="iso home-map"`.
    - Contains `class="city-gate"` and three `class="building`-prefixed groups (web, app, db).
    - The text contains "internet gateway" and "(town gate)".
  - `test("the snapshot is a picture, not a control")`:
    - `role="img"` and `aria-label="A three-tier VPC drawn as a small town"`.
    - No match for `/tabindex|focusable|data-card/`.
    - No `<script`.
  - `test("the snapshot keeps the renderer's viewBox")`: the `viewBox` attribute has four numbers, with width > 0 and height > 0.
  - `test("the snapshot is the same every build")`: two calls return identical strings.
  - `test("making a snapshot leaves no globals behind")`: after the call, `globalThis.document` is `undefined`. Run this test in a fresh process; `node --test` already gives each file its own process, so keep it in this file and don't import `dom.mjs` here.

- [ ] **Step 2: Write the failing Python test** in `tests/test_web.py`:
  - `test_three_tier_fixture_matches_engine`: `json.loads(run(Path("examples/three-tier/main.tf").read_text()))["scene"]` equals `json.load(open("web/test/three-tier.scene.json"))`.
  - Resolve both paths from the repo root via `Path(__file__).parent.parent`.
  - This test passes today; the step adds the guard. Confirm it fails if you change one value in a scratch copy, then discard the copy.

- [ ] **Step 3: Run them to make sure the web tests fail**

  Run: `cd web && npm test 2>&1 | tail -15`

  Expected: FAIL, because `../snapshot.mjs` can't be found.

- [ ] **Step 4: Implement `cityMapSvg`** in `web/snapshot.mjs`.
  - Render into an `<svg>` in the jsdom document.
  - Remove the stripped attributes from every element.
  - Set the attributes listed under Interfaces.
  - Return `outerHTML`.

- [ ] **Step 5: Run the tests and make sure they pass**

  Run: `cd web && npm test 2>&1 | tail -5`, then the Python suite.

  Expected: all pass; web 378 + 5, Python 230 + 1.

- [ ] **Step 6: Commit**

  ```bash
  git add web/snapshot.mjs web/test/snapshot.test.mjs tests/test_web.py
  git commit -m "Home picture: a static snapshot of the real 3D map, from the engine's own scene"
  ```

---

### Task 2: The home page

**Files:**
- Create: `web/home.html`
- Modify:
  - `web/pages.mjs`: `renderPage` takes extra values.
  - `web/build.mjs`: write `dist/index.html` from `home.html`.
  - `web/page.html`: add the Home link to the nav.
  - `web/style.css`: the home page section.
- Test:
  - `web/test/pages.test.mjs`
  - `web/test/contrast.test.mjs`

**Interfaces:**
- Consumes: `cityMapSvg(scene, label)` from `web/snapshot.mjs` (Task 1).
- Produces: `renderPage(template: string, version = "dev", values: Record<string, string> = {}): string`.
  - It fills `{{VERSION}}` and every key of `values`.
  - It still throws `page.html has an unknown placeholder {{X}}` for any key it isn't given. Make the message name the template generically, e.g. "the page has an unknown placeholder".
  - `build.mjs` calls it as `renderPage(home, version, { MAP: cityMapSvg(threeTierScene, "A three-tier VPC drawn as a small town: three subnets, three servers, and the town gate out to the internet") })`.
  - The scene is read from `web/test/three-tier.scene.json`.

**Page content** (`home.html`, in this order inside `<main class="home">`):

- **Header:** the same `<header>` markup as Explore.
  - `<h1>CloudVane</h1>`.
  - Nav: `<a href="index.html" class="here">Home</a>` and `<a href="explore.html">Explore</a>`.
  - No source picker.
- **Eyebrow:** `<p class="home-eyebrow">For students learning Terraform on AWS</p>`.
- **Headline:** `<h2 class="home-title">See whether your AWS network lets traffic through, and why not.</h2>`.
- **Sentence:** `<p class="home-lead">Paste your Terraform and CloudVane draws your VPC as a small town, checks every connection the way AWS does, and points to the line that stops a blocked one.</p>`.
- **Buttons:**
  - `<a class="button primary" href="explore.html">Open the explorer</a>`
  - `<a class="button" href="explore.html#example=three-tier">Try the three-tier example</a>`
- **Assurance:** `<p class="home-assure">No AWS account needed · nothing is deployed · runs in your browser</p>`.
- **Picture:** `<figure class="home-picture">{{MAP}}<figcaption>The three-tier example, drawn by CloudVane.</figcaption></figure>`.
- **Steps:** `<ol class="home-steps">` with three items. Each item is a `<h3>` and one `<p>`:
  1. **Paste your Terraform.** "Drop in a `main.tf` with your VPC, subnets, route tables, security groups and instances. Nothing leaves your browser."
  2. **See every connection.** "Each server-to-server and server-to-internet connection is checked, gate by gate, and marked as arriving or blocked."
  3. **Find the line.** "Pick a blocked connection to see which check stopped it, why, and the block in your code that did it."
- **Footer:** the same footer text as Explore.

`page.html`'s nav gains `<a href="index.html">Home</a>` before Explore.

**CSS:**
- `main.home`:
  - max-width 1120px, centred, with padding.
  - Two columns at 960px and wider: text left, picture right.
  - One column below 960px.
- `.home-map`: width 100%, height auto.
- The picture sits on the map's light grid: reuse `var(--map-ground)`, the grid image and a radius.
- `.button`:
  - at least 44px high
  - `.primary` is filled `#2563eb` with white text
  - the other is white with a `#2563eb` border and text
  - a visible `:focus-visible` outline
- Text colours must reach 4.5:1 on the page background `var(--bg)`:
  - `.home-eyebrow` `#4b5563`
  - `.home-title` `var(--ink)`
  - `.home-lead` `#374151`
  - `.home-assure` `#4b5563`
  - `.home-steps p` `#374151`

- [ ] **Step 1: Write the failing tests** in `pages.test.mjs`. Read `web/home.html` and render it with `renderPage(home, "abc1234567", { MAP: "<svg class=\"iso home-map\"></svg>" })`.
  - `test("the home page says what the spec says, in order")`: the rendered page contains, in this order, each of:
    - "For students learning Terraform on AWS"
    - "See whether your AWS network lets traffic through, and why not."
    - "Open the explorer"
    - "Try the three-tier example"
    - "No AWS account needed · nothing is deployed · runs in your browser"
    - "Paste your Terraform", "See every connection", "Find the line"
    - Check the order by `indexOf`.
  - `test("the home buttons go to Explore, and to three-tier")`:
    - `href="explore.html"` on Open the explorer.
    - `href="explore.html#example=three-tier"` on Try the three-tier example.
  - `test("the home page runs no script and loads nothing from other sites")`:
    - No `<script`.
    - No `pyodide` (case-insensitive).
    - No `http://` or `https://` in `src=` or `href=`.
  - `test("the home page loads its styles with the build version")`: contains `style.css?v=abc1234567`.
  - `test("the home page uses no leftover words")`: mirror the existing Explore check over the home template's text.
  - `test("the home page keeps the site's name and footer")`:
    - `<h1>CloudVane</h1>`
    - the `FOOTER` string
    - the `<title>` contains "CloudVane"
  - `test("Home and Explore link to each other")`:
    - The home nav has `href="index.html" class="here">Home` and `href="explore.html">Explore`.
    - The Explore page has `href="index.html">Home`.
    - Update "Explore is the one page, and it's marked here". It must now allow `href="index.html"` and still forbid `href="examples.html"`.
  - `test("renderPage fills given values and refuses unknown ones")`:
    - `{{MAP}}` is filled.
    - `renderPage("{{NOPE}}")` throws `/unknown placeholder \{\{NOPE\}\}/`.
  - `test("the built home page holds the real map")`:
    - `dist/index.html` contains `class="iso home-map"`, `class="city-gate"` and `role="img"`.
    - It has no `{{`.
    - It is not a redirect (no `http-equiv="refresh"`).
  - Change "old addresses go to Explore" so only `examples.html` is a redirect, to `explore.html#example=three-tier`.
  - In `contrast.test.mjs`, add a `HOME_TEXT` loop:
    - selectors `.home-eyebrow`, `.home-title`, `.home-lead`, `.home-assure`, `.home-steps p`, `.button.primary`
    - for `color`, against `var(--bg)` (`#f4f5f7`) and `#ffffff`, at 4.5:1 or better
    - for `.button.primary`, test `color` against its own `background`
  - `test("the home page stacks to one column under 960px")`: style.css has an `@media (max-width: 959px)` rule (or `min-width: 960px` for the two-column rule) that mentions `main.home`.

- [ ] **Step 2: Run them to make sure they fail**

  Run: `cd web && npm test 2>&1 | grep -c "^not ok"`

  Expected: a non-zero count, because `home.html` is missing.

- [ ] **Step 3: Implement**
  - Create `home.html` with the content above, and `<title>CloudVane: see where your traffic stops</title>`.
  - Extend `renderPage`.
  - In `build.mjs`, replace the `index.html` redirect with the rendered home page, importing `cityMapSvg`. Keep the `examples.html` redirect.
  - Add the nav link to `page.html`.
  - Add the CSS.

- [ ] **Step 4: Run the tests and make sure they pass**

  Run: `cd web && npm test 2>&1 | tail -5`

  Expected: all pass.

- [ ] **Step 5: Commit**

  ```bash
  git add web/home.html web/pages.mjs web/build.mjs web/page.html web/style.css web/test/pages.test.mjs web/test/contrast.test.mjs
  git commit -m "Home page: what CloudVane does, two ways in, and the real map as its picture"
  ```

---

### Task 3: README, and the browser check

**Files:**
- Modify: `README.md`: the web section, around lines 20–40.
- Check: build plus Playwright screenshots, saved to the plan's workspace (git-ignored).

- [ ] **Step 1: Update the README**
  - Say the site opens on a short home page (`index.html`) with a picture of the three-tier example and two ways in.
  - Say Explore (`explore.html`) is where you paste Terraform.
  - Remove the sentence that calls `index.html` a redirect. `examples.html` still is one.

- [ ] **Step 2: Build and run every test**

  Run: `cd web && npm run build && npm test 2>&1 | tail -3`, then the Python suite.

  Expected: all pass.

- [ ] **Step 3: Browser check**
  - Serve `web/dist` on port 8765 and open `index.html` in Playwright, with the proxy bypass for localhost.
  - Expected:
    - At 1440×900: two columns. The picture is the 3D town with an orange-roofed web, app and db and the purple gate.
    - At 768×1024 and at 390×844 (iPhone 13): one column, and `document.documentElement.scrollWidth <= innerWidth`.
    - The network log shows no request for Pyodide or any other host.
    - Clicking **Open the explorer** opens `explore.html`.
    - Clicking **Try the three-tier example** opens Explore with three-tier picked and the read-only note showing.
    - Explore's **Home** link returns to the home page.
    - Tab reaches Home, Explore, then the two buttons, and never stops inside the picture.
    - With reduced motion, nothing animates (`document.getAnimations().length === 0`).

- [ ] **Step 4: Commit**

  ```bash
  git add README.md
  git commit -m "README: the home page"
  ```
