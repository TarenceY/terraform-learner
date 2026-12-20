# Examples and Your Terraform as two pages: design

Date: 2026-12-20. Owner: TarenceY. Status: approved in conversation. Comes before modules (`2026-12-20-modules-design.md`, to follow), on branch `claude/modules`.

## Intent and the why

Explore shows the built-in examples (read-only) and the learner's own Terraform (editable) on one page, behind one picker. The owner feels they don't belong together: one is yours to change, the others aren't. Putting them on one page was a builder's call in `2026-12-18-site-redesign-design.md` ("Examples and drafts"), not the owner's decision, so this reverses it.

It comes first because modules changes the same code (the draft, Copy to edit, the picker). Splitting now means modules is built once, into the right page.

## Goals

- Two pages: **Examples** (read-only) and **Your Terraform** (always editable).
- A first-time visitor to Your Terraform sees a starting card, not an example dressed up as their work.
- Old links keep working.

## Non-goals

- Modules, Import folder, + File. They come next and land on Your Terraform.
- Any change to the engine, the map, the connections table or the panel.

## Anti-goals

- Two copies of the editor, map or panel code. Both pages share them.
- Home claiming something that doesn't work yet: the starting card shows no Import folder until modules ships.

## Approaches

1. **Two pages sharing one set of parts (picked).** The same building blocks, two page templates, one script that knows which page it's on. Clear separation for learners; little new code.
2. **One page, made to look more different.** For example, a coloured band on examples. Cheaper, but doesn't answer the owner's point: they're still one place.
3. **Examples as a gallery of cards, opening a viewer.** Nicer browsing, but a new design for five examples. Not worth it now.

## The design

**Navigation:** Home · Examples · Your Terraform, in the header on every page.

**Examples** (`examples.html`, today a redirect):
- A picker at the top right lists the examples. The address says which: `examples.html#three-tier`. No hash opens three-tier.
- Editor read-only, with today's strip: "Read-only example · Copy to edit".
- Copy to edit saves the example as your draft (asking first if it would replace one, as today) and opens Your Terraform.

**Your Terraform** (`explore.html`, so Home's "Open the explorer" links still work):
- No picker. Always editable. The draft is kept in this browser tab, as today.
- With no draft (or an empty one), the map area shows a starting card instead of the empty map:

```
┌───────────────────────────────────────────────┐
│ Your Terraform                                │
│                                               │
│ New here? See how CloudVane reads a network   │
│ in the examples.            [Open examples →] │
│                                               │
│ Then try your own: paste or type your         │
│ Terraform into the editor on the left.        │
│                                               │
│ (after modules:)  [Import folder]             │
└───────────────────────────────────────────────┘
```

- The card goes away as soon as the editor has text, and comes back if it's emptied.

**Old addresses:**
- `explore.html#example=<name>` forwards to `examples.html#<name>`.
- `explore.html` with no hash is Your Terraform.

**Home:** "Try the three-tier example" points to `examples.html#three-tier`. "Open the explorer" is unchanged. The window caption "Explore · three-tier" becomes "Examples · three-tier".

## Left to the builder

- How the shared script tells the pages apart (a `data-page` attribute is fine).
- The card's exact wording and look, within the dark look roles in `web/style.css` and names from `web/src/words.ts`.
- Test changes: existing tests that open examples through `explore.html#example=…` move to `examples.html#…`.
