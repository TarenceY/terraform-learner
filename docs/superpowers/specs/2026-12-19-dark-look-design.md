# CloudVane dark look: design

Date: 2026-12-19. Owner: TarenceY. Status: approved in conversation, awaiting sign-off on this document.

Mockups (private canvas): https://claude.ai/artifact/DS9zdjKTtuurpo8fSsqG7s. They are the boards "Home, dark" and "Sandbox, dark". Their map is a hand-drawn sketch; the real map is restyled to match it, not replaced by it.

## Intent and the why

CloudVane is becoming a practice ground for learning AWS networking: a **Sandbox** (paste your own Terraform) plus **Challenges** (a broken setup with a goal, marked solved when the connections come out right), with accounts later. The town analogy and "this line blocked it" are what only CloudVane does.

This project is the first of five, in this order:

1. **The look** (this document): dark theme, the owner's logo, a new font, a restyled Home.
2. Sandbox and Challenges: Explore splits in two, challenges get goals and a "solved" check, the header gains Challenges, and Home gains its challenge cards. The groundwork for accounts goes in here.
3. The front page clip: one short clip of the real map, recorded by a script.
4. Accounts.
5. An architecture view: the same network as a plain AWS-style diagram with the town switched off. Trips, stops and "find the line" work as before. It's for people who already know AWS, and for learners moving from the town to the diagrams they'll meet at work and in exams. Today's 2D view is the town drawn flat, not this.

The owner wants the site to look like a finished product rather than a basic tool. They found the old font generic ("the basic font in all AI-coded websites") and asked for dark. In the first dark mockup they found the whites too bright; the second, with brightness used for hierarchy, was "better".

## Goals

- **The whole site is dark, with no light theme.** That covers Home, Explore, the 3D map, the 2D map, the server room, the hover cards, the connections table, the panel, the legend and the editor.
- **The owner's logo is used as its rules say** (`docs/brand/README.md`):
  - `cloudvane-logo.svg` in the header of every page;
  - `cloudvane-symbol.svg` in Home's footer. Explore keeps its one-line footer, restyled, so the map keeps its height;
  - `favicon.svg` as the browser-tab icon on every page.
- **Outfit for all text, JetBrains Mono for code and small labels.** Both are served by the site itself.
- **Home is restructured as in the "Home, dark" board**, minus the parts that belong to projects 2 and 3.
- **Every colour is defined in one place, by role**, so a light theme could come back later without hunting through the code.
- **Accessibility as today or better.** Text is at least 4.5:1 on its background. Focus rings and the map's trails, road beds and marks are at least 3:1. The map stays usable by keyboard, and reduced motion is still respected.

## Non-goals

These belong to later projects:

- Renaming Explore to Sandbox, splitting it, or adding Challenges.
- The Home challenge cards.
- Recording or playing a clip.
- Sign-in or accounts.
- A light theme or a theme switch.
- The architecture view, and any Home wording about it.

## Anti-goals

The work fails, even if it technically runs, if it produces any of these:

- **Glare:** large areas of near-white, or white body text. Brightness carries hierarchy:
  - soft white for headings and key labels;
  - grey for body text;
  - dimmer grey for small print.
- **AI-site tropes:** glowing gradients, purple haze, neon outlines or emoji.
- **A map that's harder to read than today.** Its labels, trails and stop marks must stay as clear on the dark ground as they are on the light one.
- **Any new outside request.** Fonts and logo files are served from the site, so the page still loads only Pyodide and its packages (Explore) or nothing outside (Home).
- **A recoloured or rearranged logo.**

## Constraints

- **Stack and tests stay as they are:**
  - a static site built by `web/build.mjs`, in TypeScript;
  - Pyodide on Explore only;
  - no script on Home;
  - the web tests (`cd web && npm test`) and Python tests (`python -m pytest -q`) must pass.
- **The build must keep running on Node 20.19 or newer and 22.13 or newer** (`web/package.json` `engines`).
- **Contrast tests stay in force, retargeted to the dark backgrounds** (`web/test/contrast.test.mjs`). The labels' white halo becomes a dark halo.
- **Words stay as they are, unless this document changes them** (`web/src/words.ts`, the "AWS term (analogy)" rule). The AWS name comes first.

## Approaches

Several ways to build it were considered. The owner handed over the how, so the pick is the builder's, stated here.

1. **Chosen: a single dark set of role-named colours.**
   - **Page colours:** every colour the page uses becomes a CSS custom property named by role (`--bg`, `--surface`, `--text-strong`, `--text`, `--text-dim`, `--line`, `--accent`, …) in one `:root` block in `web/style.css`. Rules use the properties, not raw hex.
   - **Map colours:** the colours TypeScript paints stay in `web/src/palette.ts` and `web/src/colours.ts`, re-tuned for night. Nothing paints from anywhere else.
   - **Tests** read both places.
   - **Trade-off:** a little more work than swapping values, but bringing a light theme back later means a second set of values, not a hunt.
2. **Swap hex values in place.** Fastest, but it leaves about 215 literal colours scattered through `style.css`, plus more in TypeScript, and a light theme later would mean doing it all again.
3. **A full theme system with a light/dark switch.** Rejected: the owner chose dark only, and two map palettes double the contrast work.

**Fonts:**
- Self-hosted WOFF2 files from the `@fontsource/outfit` and `@fontsource/jetbrains-mono` packages (OFL). `build.mjs` copies them into `dist/fonts/`, and `@font-face` in `style.css` uses `font-display: swap`.
- Latin subset, weights 400/500/600 for Outfit and 400/500 for JetBrains Mono. A variable-font build may replace the separate weights if it's smaller.
- Rejected: loading from Google Fonts, which would be a new outside request.

## The colours

Starting values come from the second mockup. The builder may adjust any value to pass a contrast test, staying in the same family.

**Page:**

| Role | Value |
|---|---|
| Page background | `#0A0E17` |
| Surface (cards, editor, panel, window) | `#0F1522` |
| Raised or selected | `#131B2B` |
| Lines and borders | `#1C2433`; stronger `#2A3547` |
| Text, strong (headings, key labels) | `#E4E9F0` |
| Text (body) | `#A3B1C2` |
| Text, dim (small print, captions) | `#7D8BA0` |
| Accent (links, labels on dark) | `#5ED3E6` |
| Accent fill (primary button) | `#1BB5CC`, with text `#06121A` |
| Map ground | `#0C1220`, grid `#141C2C` |
| Stopped | `#E06A6A` |
| Arrived | `#3FBF6E` |
| Focus ring | `#5ED3E6` |

**Map** (anchors from the mockup; the builder derives each `Faces` set's other faces). Where this table and the sketch differ, the table wins, for example the dimmer walls:

| Part | Edge or top colour |
|---|---|
| VPC floor | dark violet top `#151A33`, edge `#8B7BE0` |
| Public subnet | top `#16240A`, edge `#6E9F2A` |
| Private subnet | top `#0A2433`, edge `#2D8FC0` |
| EC2 roof | `#D9651C` |
| Building walls | `#7F8BA0` / `#5A667A` |
| Town gate | `#8B7BE0` / `#A99CF0` |
| Internet globe | `#1BB5CC` |

- **Labels** are `#D5DCE6` (or the strong text colour) on a dark halo of the map ground colour.
  - **They stay where they are today, so this is a colour change, not a layout change.** That includes building names on the roofs.
  - **The contrast test checks each label against its halo**, the colour actually behind the letters, not against every floor as today. It also checks that the halo is wide enough to cover what's under it.
  - **Builder's call:** if a label still reads poorly on a roof at the review stop (below), the fix is a wider or darker halo, not moving it.
- **Port colours** (`colours.ts`) are re-tuned so every trail is at least 3:1 on every floor and they stay distinct from each other and from the stop red. 443, 80 and 22 keep fixed colours, each lightened to suit the dark floors.
- **The editor** keeps One Dark's syntax colours, but its background, gutter and borders use the surface and line colours, and its font is JetBrains Mono.

## The pages

**Header (every page):**
- **Left:** the logo (`<img>`, alt "CloudVane", 32px tall) inside the page's `h1`, linking to `index.html`.
- **Nav:** Home and Explore (Challenges comes in project 2). The current page is marked with an accent underline.
- **Right:**
  - **Home:** an "Open the explorer" button. It becomes "Open the sandbox" in project 2.
  - **Explore:** keeps its example picker until project 2.

**Home** (`web/home.html`), top to bottom, as in the mockup:

1. **Hero.**
   - **Left side:**
     - the small label "Learn AWS networking with Terraform";
     - the headline "See where your AWS traffic stops, and why.";
     - the sentence "Paste your Terraform. CloudVane draws your network as a small town, follows every connection the way AWS checks it, and points to the line that blocks one.";
     - two buttons, **Open the explorer** (primary) and **Try the three-tier example**;
     - the line "No AWS account · nothing is deployed · runs in your browser".
   - **Right side:** a window frame captioned "Explore · three-tier" holding the build-time picture of the real 3D map (`snapshot.mjs`, unchanged in how it works), now in night colours. Its caption: "The three-tier example, drawn by CloudVane."
   - **No clip and no play or pause button yet.** Those arrive in project 3.
2. **Three numbered steps** (01, 02, 03), the same words as today, in one bordered strip.
3. **"Every AWS term has a place in town."**
   - Under it: "The AWS name always comes first. The town name is there to help it stick."
   - **Eight cards,** each an AWS term with its analogy and one line, and a colour chip matching the map:
     - VPC
     - Subnet
     - EC2 instance
     - Security group
     - Network ACL
     - Route table
     - Internet gateway
     - NAT gateway
   - **Card names come from `words.ts`**, so they can never drift from the map (for example "Route table (road signs)", not "Route (road)" as the mockup drew it).
   - **Card lines:**
     - VPC: "Your own private network. Everything else sits inside it."
     - Subnet: "A block of addresses in the town. A public one has a route to the internet."
     - EC2 instance: "A server. Trips start and end at one."
     - Security group: "At the building's door. Lets in only what its rules allow; replies always get back out."
     - Network ACL: "Around the neighbourhood. Checks every trip both ways, replies included."
     - Route table: "Where a subnet sends traffic. No road, no trip."
     - Internet gateway: "Where the road out meets the internet. Traffic can start from either side."
     - NAT gateway: "A one-way way out. Private servers can reach the internet; it can't start trips in."
4. **A closing band:** "Paste your Terraform and see where it stops." with **Open the explorer**.
5. **Footer:**
   - the symbol;
   - today's "Shows only what your Terraform can prove…" line;
   - a "Source on GitHub" link to https://github.com/TarenceY/terraform-learner (the repository is public).
   - **The page tests' "no outside URL" rule is narrowed to outside requests.** It still fails any outside `src=`, stylesheet `href` or `@import`, plus Pyodide on Home. It allows a plain `<a href>` link to github.com. Builder's call.

Home still runs no script and loads nothing outside the site. It stacks to one column on narrow screens, as today.

**Explore** keeps its layout (layout D) and behaviour, restyled:

- dark header;
- editor on the surface colour;
- map on the night ground;
- connections table and panel on surface colours;
- red and green for stopped and arrived;
- read-only note, banner and notes in the dark set;
- legend swatches redrawn in night colours.

## What changes where

**Page styles and templates:**
- **`web/style.css`:** the role colours, `@font-face`, and every rule moved onto the roles.
- **`web/home.html`, `web/page.html`:** the logo header, the favicon link, the new Home sections and the footer.

**Map, words and editor code:**
- **`web/src/palette.ts`, `web/src/colours.ts`, `web/src/look.ts`:** the night map colours.
- **`web/src/connections.ts`, `web/src/main.ts`:** any hard-coded colour moved onto a role or the palette.
- **`web/src/editor.ts`:** the One Dark background overrides and the font.
- **`web/src/words.ts`:** nothing changes, unless a glossary line needs to live there to be shared.

**Build:**
- **`web/build.mjs`:** copy the fonts and `docs/brand/*.svg` into `dist/`.
- **`web/package.json`:** add the two `@fontsource` packages.

**Tests:**
- **`web/test/contrast.test.mjs`:** retargeted to the dark set. It adds Home's new text, the cards and the window caption.
- **`web/test/pages.test.mjs`:**
  - the logo, favicon and font files are present;
  - Home lists the new sections in order;
  - Home still runs no script and makes no outside request.
- **Palette tests:** night colours and trail contrast.

**README:** the new look and the fonts.

## Order of work and a review stop

**The map comes first:** the 3D map, the 2D view, the server room, hover cards, the legend and the turnstile lights.
- That covers the parts with no mockup: the NAT booth, the closed wall, the guard posts, the train and the turnstile lamps (`look.ts`).
- Most of the 2D view and the room are painted by literal colours in `style.css`, and those move onto the roles and the palette too.

**Then stop for the owner.** Screenshots of three-tier, guarded-db and nacl-trap in 3D and 2D, plus the server room, go to the owner before the page chrome and Home are restyled. The owner reacted strongly to brightness once already, and the map is where a wrong guess costs most. This is the builder's call, recorded here so the plan includes the stop.

## Left to the builder

- Exact shades within each colour family, where needed to pass contrast.
- The other faces of each map `Faces` set.
- The port colours.
- Spacing and type sizes within the mockup's look.
- Whether Home's glossary reads its names from `words.ts` at build time or through a small shared module.
- How the editor's theme override is written.
- The order of work across tasks.
- Whether the mockup's "12 s loop" badge spot is simply left out of the window frame for now. It is.
- Renaming one of the two `--line` properties: `connections.ts` already uses `--line` for a row's port colour, which clashes with the border role.

## Open questions for the owner

None.
