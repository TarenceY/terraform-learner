# Examples and Your Terraform as Two Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split Explore into an Examples page (read-only, with a picker) and a Your Terraform page (always editable, with a starting card when empty).

**Architecture:** One template (`web/page.html`) rendered twice by `web/build.mjs` with page-specific placeholders. One script (`web/src/main.ts`) reads `document.body.dataset.page` (`"examples"` or `"yours"`) and wires only what that page has. Pure logic (hashes, drafts, card visibility, confirm rule) lives in `web/src/sources.ts` and is unit-tested.

**Tech Stack:** TypeScript (tsc), esbuild, node:test with jsdom, CodeMirror 6.

**Spec:** `docs/superpowers/specs/2026-12-20-split-pages-design.md`

## Global Constraints

- The build must keep working on Node ^20.19 || >=22.13.
- `cd web && npm test` and `python -m pytest -q` (from the repo root) pass at the end of every task.
- Labels read "AWS term (analogy)", with names from `web/src/words.ts`. Dark look roles live in `web/style.css`.
- Home only claims what works today. No "coming soon". No Import folder on the starting card yet.
- No model names in commits, PRs or code.
- No change to the engine, the map, the connections table or the panel.

## Review Focus

- An old bookmark `explore.html#example=nacl-trap` must land on `examples.html#nacl-trap`, not on an empty Your Terraform. (Task 2 test: `legacyExampleRedirect`.)
- A visitor whose tab still holds the old draft (sessionStorage `tfsandbox-draft`) sees their text on Your Terraform, not the starting card. (Task 1 test: drafts round trip under the unchanged key.)
- A draft of only spaces and newlines counts as empty: the starting card shows. (Task 1 test: `showStartCard`.)
- `examples.html` with an unknown or missing hash opens three-tier, never a blank page. (Task 1 test: `exampleFromHash`.)
- Copy to edit over a draft that is the same text as the example doesn't ask. Over a different non-empty draft it asks. (Task 1 test: `copyNeedsConfirm`.)

---

### Task 1: Page logic in sources.ts

**Files:**
- Modify: `web/src/sources.ts`
- Test: `web/test/sources.test.mjs`

**Interfaces:**
- Produces:
  - `type Page = "yours" | "examples"`
  - `EXAMPLES` (unchanged list), `DEFAULT_EXAMPLE = "three-tier"` (replaces `STARTER`), `DRAFT_KEY` unchanged (`"tfsandbox-draft"`)
  - `exampleFromHash(hash: string): Example` reads `#<name>` and gives `DEFAULT_EXAMPLE` for anything unknown or empty
  - `hashFor(example: Example): string` gives `#<name>`
  - `legacyExampleRedirect(hash: string): string | null` turns `#example=<known>` into `"examples.html#<known>"`, and anything else into `null`
  - `showStartCard(text: string): boolean` is true when `text.trim() === ""`
  - `copyNeedsConfirm(draft: string | null, example: string): boolean` (drops the `starter` parameter)
  - `loadDraft` and `saveDraft` unchanged
  - Removes `Choice`.

- [ ] **Step 1: Rewrite the tests in `web/test/sources.test.mjs`**

```js
test("constants: the examples, three-tier by default, today's draft key", () => {
  assert.deepEqual([...EXAMPLES], ["three-tier", "guarded-db", "nacl-trap", "broken-net"]);
  assert.equal(DEFAULT_EXAMPLE, "three-tier");
  assert.equal(DRAFT_KEY, "tfsandbox-draft");
});
test("exampleFromHash reads #<name>; unknown, empty or extra text opens three-tier", () => {
  assert.equal(exampleFromHash("#nacl-trap"), "nacl-trap");
  for (const h of ["", "#", "#nope", "#nacl-trap?x", "#example=nacl-trap"]) assert.equal(exampleFromHash(h), "three-tier");
});
test("hashFor gives #<name>", () => assert.equal(hashFor("broken-net"), "#broken-net"));
test("legacyExampleRedirect sends old #example=<name> links to the examples page", () => {
  assert.equal(legacyExampleRedirect("#example=guarded-db"), "examples.html#guarded-db");
  for (const h of ["", "#example=nope", "#guarded-db"]) assert.equal(legacyExampleRedirect(h), null);
});
test("showStartCard is true only for empty or blank text", () => {
  assert.equal(showStartCard(""), true);
  assert.equal(showStartCard("  \n\t"), true);
  assert.equal(showStartCard("# a comment"), false);
});
test("Copy to edit asks only before replacing a different draft", () => {
  assert.equal(copyNeedsConfirm(null, "x"), false);
  assert.equal(copyNeedsConfirm("  ", "x"), false);
  assert.equal(copyNeedsConfirm("x", "x"), false);
  assert.equal(copyNeedsConfirm("mine", "x"), true);
});
```

Keep the two existing draft-storage tests as they are.

- [ ] **Step 2: Run the tests and check they fail**

Run: `cd web && npm test 2>&1 | grep -E "^not ok|sources"`
Expected: FAIL. `DEFAULT_EXAMPLE`, `legacyExampleRedirect` and `showStartCard` aren't defined.

- [ ] **Step 3: Implement the Interfaces above in `web/src/sources.ts`**

Leave `main.ts` compiling by updating its imports in the same step. Task 3 rewires it properly.

- [ ] **Step 4: Run the tests and check they pass**

Run: `cd web && npm test`
Expected: all pass. The page tests read the built HTML, which this task doesn't change.

- [ ] **Step 5: Commit**

```bash
git add web/src/sources.ts web/test/sources.test.mjs web/src/main.ts
git commit -m "Sources: examples by #name, old links, starting card rule"
```

### Task 2: Two built pages and shared navigation

**Files:**
- Modify: `web/page.html`, `web/home.html`, `web/pages.mjs`, `web/build.mjs`, `web/style.css`
- Test: `web/test/pages.test.mjs`

**Interfaces:**
- Consumes: `EXAMPLES` and `legacyExampleRedirect` (Task 1)
- Produces:
  - `navHtml(here: "home" | "examples" | "yours"): string` in `pages.mjs` gives `<nav aria-label="Sections">` with Home, Examples and Your Terraform, the current one with `class="here"` and `aria-current="page"`
  - `pickerHtml(examples: string[]): string` gives the `<select id="source-pick" aria-label="Example to show">` with one option per example
  - `page.html` placeholders `{{PAGE}}` (on `<body data-page="…">`), `{{TITLE}}`, `{{NAV}}` and `{{PICKER}}`
  - Built files `dist/explore.html` (Your Terraform) and `dist/examples.html` (Examples). Both are full pages, with no redirect.
  - The starting card markup in `page.html` inside `.map`: `<div id="start-card" class="start-card" hidden>`, with the heading "Your Terraform", a paragraph "New here? See how CloudVane reads a network in the examples." with `<a class="button" href="examples.html">Open examples →</a>`, and the paragraph "Then try your own: paste or type your Terraform into the editor on the left."

- [ ] **Step 1: Update `web/test/pages.test.mjs`**

Render both pages through the same helper the build uses. Replace the tests that assume one page:
- "Explore is the one page" becomes `"each page marks itself in the nav: Home · Examples · Your Terraform"`. Assert the order of the three links, that `explore.html` has `class="here"` on "Your Terraform", and that `examples.html` has it on "Examples".
- "the header holds the picker…" becomes `"only Examples has the picker, listing the four examples"`. `explore.html` has no `id="source-pick"`.
- "the editor has a main.tf tab, Copy to edit (hidden) and Hide" stays, for both pages.
- New: `"Your Terraform has the starting card, hidden, linking to examples.html"`. Examples has no `id="start-card"`.
- New: `"the starting card offers no Import folder yet"`. The card's text doesn't include "Import".
- "the old examples address goes to Explore…" becomes `"examples.html is a real page, not a redirect"`.
- New: `"each page sets its body's data-page"`, giving `yours` and `examples`.
- Home: `"the home buttons go to Your Terraform, and to three-tier on Examples"`, with `href="examples.html#three-tier"`. Update the in-order text test: "Explore · three-tier" becomes "Examples · three-tier".
- "Home and Explore link to each other" becomes `"every page links to the other two"`.

- [ ] **Step 2: Run the tests and check they fail**

Run: `cd web && npm test 2>&1 | grep -E "^not ok"`
Expected: the new and changed page tests fail.

- [ ] **Step 3: Implement the templates and build**

- `pages.mjs`: add `navHtml` and `pickerHtml`. Change `redirectPage`'s body copy to "This page has moved:" (it's still used by Task 3's legacy path, if needed).
- `page.html`: add the placeholders and the starting card.
- `home.html`: use `{{NAV}}`. Fix the buttons and caption as in the tests.
- `build.mjs`: render `explore.html` with `{PAGE: "yours", TITLE: "Your Terraform · CloudVane: see where your traffic stops", NAV: navHtml("yours"), PICKER: ""}`, and `examples.html` with `{PAGE: "examples", TITLE: "Examples · CloudVane: see where your traffic stops", NAV: navHtml("examples"), PICKER: pickerHtml(EXAMPLES)}`. Drop the redirect write. Home is rendered with `NAV: navHtml("home")`.
- `style.css`: a `.start-card` rule using existing roles (`--surface` background, `--line` border, `--text-strong` heading). It's centred over the map area.

- [ ] **Step 4: Run the tests and check they pass**

Run: `cd web && npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add web/page.html web/home.html web/pages.mjs web/build.mjs web/style.css web/test/pages.test.mjs
git commit -m "Two pages: Examples and Your Terraform, with shared navigation"
```

### Task 3: One script, two pages

**Files:**
- Modify: `web/src/main.ts`
- Test: manual check in Task 4. `main.ts` has no unit tests. Its logic lives in `sources.ts`.

**Interfaces:**
- Consumes: all of Task 1, and the DOM ids from Task 2 (`start-card`, `source-pick` on Examples only, `copy-to-edit`, `read-only-note`)

- [ ] **Step 1: Wire the pages in `main.ts`**

- `const page = document.body.dataset.page as Page`.
- **On `yours`:**
  - First, if `legacyExampleRedirect(location.hash)` is not null, call `location.replace(...)` with it and stop.
  - The editor holds `loadDraft(session()) ?? ""` and is editable. There is no picker.
  - On every change: save the draft, and set `startCard.hidden = !showStartCard(text)`.
  - While the card shows, the map, the banner and the "No servers yet" message are not shown. Don't run the engine on blank text.
- **On `examples`:**
  - Pick the example with `exampleFromHash(location.hash)`. Changing the picker sets the hash with `hashFor`. React to `hashchange` too.
  - The editor is read-only, with the read-only note and Copy to edit showing.
- **Copy to edit:** if `copyNeedsConfirm(loadDraft(storage), exampleText)`, confirm with "Replace your Terraform with this example?". Then `saveDraft` and go to `explore.html` with `location.assign("explore.html")`.
- **Remove** `choice`, `exampleName` as a starter marker, `openChoice`'s "yours" branch, and the `STARTER` fallback.
- **Update** the file's top comment to describe two pages.

- [ ] **Step 2: Build and run the tests**

Run: `cd web && npm test && cd .. && python -m pytest -q`
Expected: 0 failures in both suites.

- [ ] **Step 3: Commit**

```bash
git add web/src/main.ts
git commit -m "One script for both pages: examples read-only, your Terraform editable"
```

### Task 4: Check in a browser

**Files:** none changed unless a fix is needed.

- [ ] **Step 1: Serve `web/dist` and screenshot both pages at 1440×900 with Playwright**

Run: `cd web/dist && python3 -m http.server 8765`, then visit:
- `explore.html` (fresh tab): the starting card shows, and the editor is empty and editable.
- `examples.html#nacl-trap`: the picker reads nacl-trap, and the editor is read-only.
- `explore.html#example=guarded-db`: you end up on `examples.html#guarded-db`.
- Copy to edit on Examples: you end up on `explore.html` with the example's text.

Expected: as listed. The engine may not load in a sandbox with no PyPI access, which is fine for this check. Note it in the report.

- [ ] **Step 2: Fix anything found and commit with a message naming the fix**
