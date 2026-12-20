# Checks Stepper and Home Copy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the panel's plain check list with a step-by-step line whose red "Stopped here · check N of M" card carries the reason and the fix. Make Home's copy stop assuming a single `main.tf`.

**Architecture:** `renderPanel` in `web/src/panel.ts` keeps its data sources (`boardLanes`, `stationName`, `codePointer`, the car's `blocked` fields) and changes only the DOM it builds. The look lives in `web/style.css` on the existing role colours. Home is a copy edit, plus one CSS change so the steps strip lays out any number of items.

**Tech Stack:** TypeScript (`tsc`), jsdom tests under `node --test`, `web/test/css.mjs` helpers (`css`, `vars`, `declared`, `lum`, `ratio`).

**Spec:** `docs/superpowers/specs/2026-12-20-checks-stepper-design.md`. Its "The design" section is binding.

## Global Constraints

- **Dark look rules still apply:**
  - role colours only (`--stopped`, `--arrived`, `--surface`, `--raised`, `--line`, `--line-strong`, `--text-strong`, `--text`, `--text-dim`, `--accent`);
  - the stop card's fill is the existing tint `#2B1519`;
  - no glow, gradient, neon, emoji or animation.
- **Contrast:** text ≥ 4.5:1 on what it sits on; dots and lines ≥ 3:1 on `--surface`.
- **State is never colour alone:** ✓/✕ plus words ("Passed", "Stopped here", "Not reached").
- **Wording rules:** sentence case, AWS name first, analogy in brackets. Names come from `stationName()`; never hard-code a check name.
- **Unchanged:**
  - the gate panel (a clicked turnstile or fence);
  - the empty state;
  - the map and the connections table;
  - the engine.
- **Home** runs no script and loads nothing from other sites.
- **Commits:** on `claude/dark-look`, ending with exactly:
  `Co-Authored-By: Claude <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01QJesfhnRhDYE87dgJcmTf7`. No model names anywhere.
- **Both suites pass:** `cd web && npm test` (546 today), and `python -m pytest -q` from the repo root (232).

## Review Focus

1. **A trip through a NAT gateway (natpriv)** has more steps. N and M must count only the visible steps, so the count must not include the NAT-only checks when they're hidden. Owner: Task 1, test `"the stop card counts only the steps it shows"`.
2. **A blocked trip with no code to highlight (twovpc, `lines = null`)** must still show the "no block to highlight" sentence inside the card. Owner: Task 1, test `"the stop card says what is missing when there is no block to highlight"`.
3. **A blocked trip with no `fix` or no `analogy`** must render the card without an empty "How to fix it" section. Owner: Task 1, test `"no fix, no empty fix section"`.
4. **A screen reader** must hear the full verdict sentence (today's `verdictLine`), even though the visible verdict is shortened to "✕ Blocked". Owner: Task 1, test `"the short verdict keeps the full sentence for screen readers"`.
5. **Home at 390px** after the copy edit must have no sideways scroll, and a four-item steps strip must sit in one row on desktop. Owner: Task 2, a CSS test plus a screenshot check.

---

### Task 1: The checks as a step-by-step line

**Files:**
- Modify: `web/src/panel.ts` (`renderPanel`, `checksList`)
- Modify: `web/style.css` (replace the `.checks …` rules near line 433; shorten `.verdict`)
- Test: `web/test/panel.test.mjs`, `web/test/contrast.test.mjs`

**Interfaces:**
- **Consumes, all existing:**
  - `boardLanes(scene)` → `Lane[]` with `stations: Station[]` (`state: "passed"|"stopped"|"unreached"|"skipped"`, `gate`, `detail`);
  - `stationName(gate, kind)`;
  - `codePointer(car)`, which returns the "Highlighted in the editor…" line or a "no block to highlight" sentence;
  - `verdictLine(car, scene)`;
  - `car.blocked.{explanation, fix, analogy}`.
- **Produces DOM and classes, which the tests and CSS rely on:**
  - `ol.steps`, with one `li.step.passed|.stopped|.unreached` per visible check. Filtering is the same as today's `checksList`: skip `skipped`, and hide NAT-only checks unless the trip went through a NAT gateway.
  - **Each `li`:**
    - `span.step-dot` (text ✓ / ✕ / empty) with a `span.sr-only` state word ("Passed", "Stopped here", "Not reached");
    - the name in `span.step-name`;
    - a `small` for the detail. Unreached steps get the detail text "Not reached".
  - **The stopped `li`** holds `div.stop-card`, which contains, in order:
    - `p.stop-label`, with text exactly `Stopped here · check ${n} of ${m}`;
    - `p.stop-name`, the station name;
    - `p.stop-why`, `car.blocked.explanation`;
    - `small.stop-detail`, the engine's detail, only if it is non-empty;
    - `details.stop-fix`, open, with `<summary>How to fix it</summary>` and the fix, only if `fix` exists;
    - `p.culprit`, the `codePointer` text, only if non-null.
  - **For an arriving trip:** after the last step, `div.arrived-mark` with the text "✓ Arrived" and "Every check on the way allows it."
  - **Verdict:** `p.verdict.blocked|.ok`. Its visible text is a `span[aria-hidden="true"]` reading "✕ Blocked" / "✓ Arrives", followed by a `span.sr-only` holding `verdictLine(car, scene)`.
  - **Heading:** `h3.checks-heading`, with text "The trip, check by check".
  - **Removed:** the lead paragraph and the separate culprit, fix `details` and checks list outside the card. "Think of it like…" stays after the line, closed.

- [ ] **Step 1: Rewrite the panel tests** in `web/test/panel.test.mjs`. Keep the gate-panel, `verdictLine`, `codePointer`, empty-state and NAT-filtering tests, retargeted from `ol.checks li` to `ol.steps li.step`. Replace "a blocked connection's panel reads top to bottom" and "an arriving connection lists every check passed" with the tests below. Use `nacl-trap`'s `aws_instance.trapped>internet:443` (blocked) and `aws_instance.correct>internet:443` (arrives), as today.
  - `"a blocked trip reads: short verdict, heading, then the line"`:
    - the visible order of text is "Selected connection", "✕ Blocked", "The trip, check by check", the first step's name, "Stopped here", "Think of it like…";
    - exactly one `li.stopped`;
    - every `li` after it is `.unreached` with `small` text "Not reached";
    - every `li` before it is `.passed`.
  - `"the stop card holds the count, the name, the reason, the fix and the pointer"`:
    - `.stop-label` matches `/^Stopped here · check \d+ of \d+$/`, and N equals the index of the stopped `li` + 1 while M equals the number of `li.step`;
    - `.stop-name` equals the station's `stationName`, matching `/^Network ACL \(fence\)/`;
    - `.stop-why` equals `c.blocked.explanation`;
    - `details.stop-fix` is open and its text includes `c.blocked.fix`;
    - `.culprit` starts with "Highlighted in the editor".
  - `"the short verdict keeps the full sentence for screen readers"`: the `.verdict .sr-only` text equals `verdictLine(c, n)`, and the `[aria-hidden]` span text is "✕ Blocked".
  - `"an arriving trip: every step passed and an Arrived mark"`: no `.stop-card`; every `li.step` is `.passed`; `.arrived-mark` text includes "Arrived" and "Every check on the way allows it."; `querySelectorAll("details").length === 0` (as today: an arriving car has no fix or analogy).
  - `"the stop card counts only the steps it shows"`: for `guarded-db`'s `aws_instance.db>internet:443`, M equals the number of rendered `li.step` and no `li` mentions NAT. For `natpriv`'s `aws_instance.app>internet:443`, M again equals the rendered count, which includes the NAT steps.
  - `"the stop card says what is missing when there is no block to highlight"`: use the twovpc clone with `lines = null` (as in today's test); `.stop-card .culprit` matches `/aren't linked anywhere/`.
  - `"no fix, no empty fix section"`: clone a blocked car, delete `blocked.fix`, render; `.stop-card details` is absent.
  - `"every step says its state in words"`: in every `li.step`, `.sr-only` is one of "Passed", "Stopped here", "Not reached".
- [ ] **Step 2: Retarget the contrast tests.** In `web/test/contrast.test.mjs`, replace the four `.checks …` entries in `TEXT` with:
  - text ≥ 4.5:1 on `--surface`: `.step-name`, `.steps small`, `.unreached .step-name`;
  - text ≥ 4.5:1 on `#2B1519`: `.stop-label`, `.stop-name`, `.stop-why`;
  - non-text ≥ 3:1 on `--surface`: the passed-dot fill `--arrived`, the stopped-dot fill `--stopped`, the unreached dot border and the dashed connector (`--line-strong` or brighter);
  - the stop card's border colour is `var(--stopped)`.

  If `--line-strong` falls below 3:1 on `--surface`, use `--text-dim` for the unreached dot and the dashed line, and test that instead.
- [ ] **Step 3: Run** `cd web && npm test`. Expected: the new panel and contrast tests FAIL, and everything else passes.
- [ ] **Step 4: Implement in `web/src/panel.ts`.**
  - Replace `checksList(scene, car): HTMLOListElement` with `stepsList(scene: Scene, car: Car): HTMLOListElement`. It builds the DOM in Interfaces, with N and M computed after filtering.
  - In `renderPanel`'s connection branch, build the short verdict (with the sr-only `verdictLine`), the heading, `stepsList`, the arrived mark when not blocked, then "Think of it like…".
  - Remove the lead paragraph and the outside culprit and fix.
  - Remove the `MARK` table if nothing else uses it.
- [ ] **Step 5: Style in `web/style.css`.** Replace the `.checks …` rules with `.steps …` rules:
  - a 2px line down the left joining the dots: solid `--arrived` between passed steps, dashed from the stop down;
  - dots about 20px, with the stopped dot about 24px;
  - the stop card: 1px `var(--stopped)` border, `#2B1519` fill, 10px radius, about 10px 12px padding;
  - `.stop-label`: small, uppercase, letter-spaced, `--stopped`;
  - `.stop-name`: `--text-strong`, 600;
  - `.stop-why`: `--text`;
  - `.stop-fix summary`: `--accent`.

  Shorten `.verdict` to about 1rem. Keep the panel's existing `.culprit` and `details` styles working inside the card. Reuse `.sr-only`.
- [ ] **Step 6: Run** `cd web && npm test`. Expected: all pass.
- [ ] **Step 7: Check by eye.**
  - Serve `web/dist` on 8765 if it isn't already served.
  - Run `cd /tmp/claude-0/s/899182645153/scratchpad && NODE_PATH=$(npm root -g) node shots.cjs <outdir> page`. Its `explore.png` has a blocked three-tier trip selected.
  - Also screenshot the panel for an arriving trip and for natpriv's NAT trip.
  - Check that the card is the first thing the eye lands on, and that nothing is cut off at the panel's ~280px width.
- [ ] **Step 8: Commit** `"Panel: the checks as a step-by-step line with a stop card"`.

### Task 2: Home copy for more than one file, and a steps strip that takes any count

**Files:**
- Modify: `web/home.html` (step 01's paragraph), `web/style.css` (`.home-steps` in the 960px block)
- Test: `web/test/pages.test.mjs`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: `.home-steps` at ≥ 960px lays out N items in one row, using `grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr)` in place of `repeat(3, …)`.

- [ ] **Step 1: Write the failing tests** in `web/test/pages.test.mjs`.
  - Change the expected step 01 text to exactly: `Paste your Terraform: your VPC, subnets, route tables, security groups and EC2 instances. Nothing leaves your browser.`
  - Add `"Home no longer names a single main.tf"`: the rendered Home text does not contain "main.tf".
  - Add `"the steps strip lays out any number of steps in one row from 960px"`: inside the `@media (min-width: 960px)` block, `.home-steps` declares `grid-auto-flow: column` and `grid-auto-columns: minmax(0, 1fr)`, and no `grid-template-columns: repeat(3`.
- [ ] **Step 2: Run** `cd web && npm test`. Expected: those tests FAIL.
- [ ] **Step 3: Edit** `web/home.html` step 01 to the exact copy above (no `<code>`). Then change the 960px `.home-steps` rule as in Interfaces, keeping its borders and dividers.
- [ ] **Step 4: Run** `cd web && npm test`. Expected: all pass.
- [ ] **Step 5: Check by eye.** Run `shots.cjs <outdir> page` and check `home-wide.png` and `home-narrow.png`:
  - the steps strip still shows three equal columns on desktop;
  - the phone layout has no sideways scroll.

  Then make a temporary local copy of `dist/index.html` with a fourth `<li>` added to the steps strip. Screenshot it at 1440 wide, check that the four steps sit in one row, and delete the copy.
- [ ] **Step 6: Commit** `"Home: copy for more than one file; the steps strip takes any count"`.
