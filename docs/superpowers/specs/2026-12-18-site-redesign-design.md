# Site redesign: Skyroute, a clean look, AWS terms with the analogy beside them

Date: 2026-12-18. Status: design agreed with the owner in conversation; this document is waiting for their approval.

Mockups: the owner's design canvas "tfsandbox layout mockups" (claude.ai artifact `JztJGyY98ZZmKwkqy6qXy5`). Layout **D** and the **Home page** artboards are the chosen ones. The mockups use flat 2D drawings for speed; the real map is the existing 3D (city) renderer, restyled.

## Why

The owner finds the site messy outside the map, the "internet" label invisible, and the hover text plain. They want it to look **clean and professional, easy to understand at a glance**, like Lucidchart.

The project's purpose sharpened during the conversation: **the analogy exists to help students remember the AWS terms.** So the map keeps its analogy shapes (turnstiles, fences, roads, the train), but every label leads with the AWS term and puts the analogy word in brackets: "Security group (turnstile)". That replaces today's mix of three themes (the logo says metro, the switch says City, the board says "ticket gate" while the map draws a turnstile).

## The name: CloudVane

The site is renamed **CloudVane** (owner's choice, 2026-12-18): a weather vane shows which way the wind blows; CloudVane shows which way your traffic goes in the cloud. It replaces "tfsandbox metro" in the header, page titles, home page and README. Names that were checked and dropped: TerraSkyline (close to Skyline Software's TerraExplorer, and to the Terraform trademark), CloudTrace (Google Cloud's own tracing service), Vane (a popular open-source project, and taken on npm).

*(Builder's call:)* the Python package, its import name and the `tfsandbox` command-line tool keep their name; only the website is rebranded. Renaming the repository is the owner's separate decision.

## Goals

1. One vocabulary, "AWS term (analogy word)", everywhere words appear: map labels, hover cards, the connections table, the panel, the legend, the server room.
2. A floating hover card replaces the browser's built-in tooltip on the map.
3. The internet is a globe with a label that is always readable.
4. The Explore page uses layout D: header, dark code editor, diagram, connections table, panel.
5. A real code editor (CodeMirror 6) with Terraform syntax colouring, line numbers, and the blocking resource highlighted.
6. A short home page.
7. The 3D view keeps its shapes, opens by default, and is restyled in AWS colours on a lighter background.

## Non-goals

- No phone layout (the roadmap rules it out). Laptops from 1280 px wide must work; below 1100 px the existing stacking rule stays.
- No change to the engine's verdicts or to what Terraform it accepts.
- No multi-file editing yet. That is ticket #18; the editor shows one `main.tf` tab until then.
- No accounts, no server, no analytics.

## Anti-goals (a failure even if it works)

- Dropping the analogy, or showing it without the AWS term first. The bracket form is the point.
- A label that names a shape the map doesn't draw (the "ticket gate" problem again).
- Losing what the old line board taught: the checks in order. It moves into the panel (below), it doesn't disappear.
- Any network request beyond what the page loads today (Pyodide, PyPI) plus the editor's own bundled code. The Terraform still never leaves the page.

## The vocabulary (agreed)

| AWS term | What the map draws | Label |
|---|---|---|
| VPC | the raised base the network sits on | VPC (town) |
| Subnet | a block of the town, with or without a road out | Public subnet (neighbourhood with a road out) / Private subnet (neighbourhood) |
| EC2 instance | building | EC2 instance (building) |
| Security group | turnstile at the building's door | Security group (turnstile) |
| Network ACL | fence around the subnet | Network ACL (fence) |
| Route table | the roads and their signs | Route table (road signs) |
| 0.0.0.0/0 route | the road leaving town | 0.0.0.0/0 route (road out of town) |
| Internet gateway | a gate (archway) at the edge of the town; today a tower, redrawn in slice 3 | Internet gateway (town gate) |
| NAT gateway | booth on the road | NAT gateway (exit booth) |
| Connection | the train that runs it | Connection (trip) |

These live in one table in the web code (a single module, building on `web/src/look.ts`, which already centralises the turnstile and fence words) and in `tfsandbox/scene.py` for the engine's explanations. A test fails if any old metro word ("ticket gate", "zone barrier", "line map", "mainline interchange", "home station", "station zone", "guard post", "metro") is left in the built pages or the engine's output, the same way the metro rework checked for leftover city words.

Where space is tight (small map labels at low zoom), the bracket word may drop before the AWS term does; the AWS term never drops first.

The "Think of it like…" section of the panel explains **why** the analogy fits, for example: a turnstile remembers you went out, so you can come back in (a security group is stateful); a fence checks you both ways, so the reply needs its own rule (a network ACL is stateless).

## The name

The website is called **Skyroute** (owner's decision): "sky" for the public cloud, "route" for how traffic finds its way, a term students learn (route table, 0.0.0.0/0 route). Terraform is named in the headline and page text as what the site reads, not in the brand, which keeps clear of HashiCorp's trademark rules. The rename covers the website only: header, page titles, home page and the README's web section. The Python package, the `tfsandbox` command-line tool and the repository keep their names.

## The pages

### Home (`index.html`, new)

As the Home artboard: the header; a small "For students learning Terraform on AWS" line; the headline "See whether your AWS network lets traffic through, and why not."; one sentence of what it does; **Open the explorer** and **Try the three-tier example** buttons; "No AWS account needed · nothing is deployed · runs in your browser"; the real diagram as the picture (a static snapshot is fine, see "Left to the builder"); three short steps (paste, see every connection, find the line). It does not load Pyodide.

### Explore (`explore.html`, replacing `index.html` and `examples.html`)

As artboard D, left to right:

- **Header:** "Skyroute" (the site's new name; "tfsandbox metro" goes), section links (only sections that exist: today just Explore), and the example picker on the right.
- **Editor (left, dark, hideable):** CodeMirror 6 with Terraform syntax colouring (`codemirror-lang-hcl`), line numbers, one `main.tf` tab. When a blocked connection is selected, the **resource block** responsible is highlighted (a red band with a red left edge) and scrolled into view. The engine reports block spans (`HclResult.spans`, first and last line of each resource), not single lines, so the whole block is highlighted. Pinpointing the exact attribute line is a later engine change, not part of this work.
- **Map (middle):** a toolbar with **3D | 2D** (3D first and the default; the stored choice from the old City/Plain switch maps onto it), zoom −, +, Fit, Replay and Legend. The map is the existing renderer, with the changes under "The map".
- **Connections table (under the map):** "Connections" with "N arrive" and "N blocked" counts, then one row per connection: From → To, Port, Result (✓ Arrives / ✕ Blocked), Stopped at (AWS term with analogy). Clicking a row selects it, as clicking a lane does today. "Add a connection" (today's "Try your own trip" form) sits at the bottom of the table.
- **Panel (right):** "Selected connection", the trip as a title, the verdict ("✕ Blocked at db's security group (turnstile)"), one sentence of why, a pointer to the highlighted block, then:
  - **The checks, in order:** a vertical list of the engine's gates with ✓, ✕ or "not reached", in AWS-term (analogy) form. This replaces the line board's teaching role. No engine change: the web code already holds the gate order for each kind of trip and works out passed, stopped, unreached and skipped from the checks the engine reports (`boardLanes` in `web/src/board.ts`); the panel reuses that. *(Builder's call:)* gates after the stop show greyed as "not reached"; the two NAT-only gates show only when the trip went through a NAT gateway, so a trip stopped before the gateway lists the internet-gateway path.
  - **How to fix it** (open by default).
  - **Think of it like…** (closed by default).

  With nothing selected, the panel shows the hovered or clicked server's details, as today.

**Examples and drafts.** Today "Your Terraform" keeps a draft and "Examples" is read-only. On one Explore page: the picker lists "Your Terraform" first, then the examples. Picking an example loads it read-only into the editor; a "Copy to edit" button turns it into the user's draft. Switching back to "Your Terraform" restores the draft (kept in the browser, as today). *(Builder's call, made in this document; the owner can overrule.)*

The home page's "Try the three-tier example" opens Explore with that example picked (for example `explore.html#example=three-tier`).

## The map

- **Hover card.** Hovering or keyboard-focusing a server, turnstile, fence, subnet or gateway shows a white floating card above it after a short delay (about 150 ms), replacing the SVG `<title>` tooltips in `city.ts`, `plain.ts` and `roomScene.ts`. Content per kind:
  - server: name and address, subnet, private IP, security groups, how many connections reach it, "Click to look inside";
  - turnstile: its security groups' rules in and out, short;
  - fence: its network ACL, and whether it is the default (lets everything through);
  - subnet: CIDR, public or private, its route table;
  - gateways: what they connect.

  Each title starts with "AWS term (analogy)". The card follows zoom and pan, stays inside the map's box, and closes on leave or Escape. Clicks do what they do today (open the server room, show a fence's rules).
- **Internet.** A globe icon with an "Internet" label that the zoom-out label fading never hides (it is fading today because it is classed as a small label).
- **3D restyle.** AWS colours: VPC base with a purple edge, public subnets green, private subnets blue, buildings with an orange EC2 accent. A light background and grid, like the mockups. Turnstiles, fences, roads, booth and train keep their shapes. The internet gateway's tower is redrawn as a town gate, an archway at the edge of the town with the road out running through it (owner's decision), in both 3D and 2D; with no gateway, a closed wall as today. Red still means "stopped here" and green "arrived".
- **2D** gets the same colours and vocabulary.
- **Server room.** Keeps the zoom-in and the plaques. Plaque headings use the vocabulary ("Security group (turnstile): In", "Out").

## Constraints

- Static site, no server. Everything runs in the browser. Pyodide and the HCL parser are fetched as today.
- The web code is plain TypeScript compiled by `tsc` to ES modules in `web/dist/js`, with no runtime dependencies. CodeMirror is the first one. The build (`web/build.mjs`) gains one step that bundles the editor (with `esbuild`) into a single file in `dist/js`. The rest of the modules stay as they are.
- `stamp.mjs` versions every module import for cache-proofing; the editor bundle must be stamped the same way.
- Existing tests (Python 221, web 184) keep passing or are rewritten alongside the code they test. New behaviour gets tests first.
- Accessibility as today or better: the map stays usable by keyboard, the hover card also opens on focus, contrast at least 4.5:1 on the light background.
- Reduced motion: as today (no build animation, no train animation).

## Approaches considered

For the editor, which drove the build approach:

- **A. Keep the plain text box and draw line numbers and the highlight in a layer behind it.** No new packages, but no syntax colouring and no real tabs later.
- **B. CodeMirror 6, bundled by esbuild (chosen by the owner).** Syntax colouring, line numbers, line marking, and proper file tabs when #18 lands. The cost is the first runtime package (about 150 KB) and a bundling step.
- **C. Move the page to a framework (React or Preact).** Dropped: it rewrites most of the 4,900 tested lines for a page shell that is simple.

For the whole job: change the existing code in place, in slices, rather than rewrite.

## Delivery: four slices, each its own pull request

1. **Words and the map:** the vocabulary table and the leftover-word test, the hover card, the globe and its label.
2. **Explore page:** the layout D shell, CodeMirror with block highlight, the connections table, the panel with the checks in order, one Explore page with the examples picker.
3. **3D restyle:** AWS colours, light background, the internet gateway redrawn as a town gate, 3D as the default; 2D matched.
4. **Home page.**

Slice 1 is useful on today's layout, so it ships first. Each slice updates the README.

## Settled by the builder check

- **Fonts:** the mockups load Inter and JetBrains Mono from Google Fonts. The site serves the font files itself (or uses system fonts), so it makes no new network requests.
- **Nothing to highlight:** when the gate that stopped a trip has no resource block (the default network ACL, a missing route table, two VPCs), the editor highlights nothing and the panel says which setting is missing instead.
- **Panel text:** `scene.py`'s explanations are split into the AWS reason (shown up front) and the analogy text (shown under "Think of it like…").
- **Testing the editor:** the web tests gain a DOM (for example `jsdom`) for the editor's tests; the rest keep running under plain Node.

## Left to the builder

- Exact colours, spacing and type, within the mockups' look (Inter, the AWS group colours, a light ground).
- Whether the home page's diagram is a live render or a static snapshot.
- Hover-card delay and placement rules.
- How the three-column layout narrows between 1100 and 1280 px.
- File names for new modules.
- Old URLs: `examples.html` should redirect or link to `explore.html`.
