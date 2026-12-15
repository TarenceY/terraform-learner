# tfsandbox metro map: design

Date: 2026-12-15. Status: draft, waiting for the owner's approval.

This builds on `2026-12-15-city-visualiser-design.md`. It changes how the result is drawn and explained. It does not change the engine or its verdicts.

## Intent and the why

The city page works, but the owner found three problems after using it:

1. **The picture is too squeezed.** Every car shares one main road and each district has one narrow street. With 13 connections the trails and ✕ marks pile up on about two lines, and they are hard to click.
2. **The explanation is too wordy.** The panel shows everything at once.
3. **The page is cluttered.** The map, which is the important part, doesn't stand out.

The owner also wants the diagram to follow the Terraform beside it, live or with a button. Examples should live on a separate page with no live Terraform.

The moment that matters most to the owner is **seeing where their traffic stops**. This redesign serves that first. Understanding why a reply is blocked comes second.

## Goals

- Every connection gets its own lane, with enough room to click it easily.
- The map is the centrepiece: dark, bold, and showing at a glance where trips stop.
- Selecting a trip draws its route on the map, up to the point where it stops.
- The explanation leads with a one-line verdict and one sentence of why. Everything else sits in dropdowns.
- On "Your Terraform", the picture redraws on its own shortly after you stop typing.
- Examples live on their own read-only page.
- One analogy throughout (a metro), with the real AWS term always shown next to the metro word.

## Non-goals

- Any change to the engine's verdicts or to which resources are supported.
- The guided lesson layer, an AWS-style diagram toggle, or animated trains. These stay later work.
- A phone layout. Stacking into one column on narrow screens is enough.
- Saving, sharing or accounts.

## Anti-goals (a failure even if it technically works)

- City words and metro words mixed on one page, such as "door" next to "ticket gate".
- A board whose stations run in a different order from the engine's checks.
- A ✕ drawn anywhere the engine did not stop the trip.
- The map getting cramped again with many trips. The map draws only one route at a time; the board carries the rest.
- An analogy that teaches something false. Where the metro picture bends, the text says so.

## Constraints

- Everything in the earlier design's constraints still holds:
  - static site;
  - Pyodide 314.0.8, python-hcl2 8.2.0, lark 1.3.1;
  - verdicts come only from the Python engine;
  - never run terraform apply or destroy;
  - `tfsandbox/safety.py` stays as it is.
- The scene JSON keeps its current shape and field names, so `doors` and `cars` stay as data names even though the page no longer says them.
- The existing tests keep passing: pytest (183 now) and the web tests (`npm test`).

## Approaches considered

**The analogy** (the owner picked the metro):

| Analogy | Fits well | Breaks down |
|---|---|---|
| City (the current page) | Familiar, spatial, cars are intuitive | Roads don't match route tables; "door vs guard" doesn't show "remembers vs doesn't"; it gets cramped |
| Airport | Teaches "remembers vs doesn't" well | Messy to draw; private subnets are awkward |
| **Metro (chosen)** | Each connection is one line through stations in check order, so lines never overlap. "Same zone, no zone barrier" matches the NACL rule exactly | Less "city builder"; lines replace cars |
| Plain AWS boxes | What you see at work | Teaches nothing by itself; better as the later toggle |

**How to draw it** (the owner picked C, then tried it as a spike):

| | How | Trade-off |
|---|---|---|
| A | A line board only: one lane per connection, stations left to right | Never cramped and honest about order, but loses where things sit in your network |
| B | A full metro map: every connection routed on the network drawing | The most "metro", but 13 lines (or 60 on bigger configs) brings the squeeze back |
| **C (chosen)** | A network map plus a line board under it | The map shows where; the board shows where it stops and can't get cramped |

**Spike results** (branch `spike/metro-board`, commits f070d8b and 1fad193):

- The first round showed C with a plain map. The owner found the explanation too wordy, the page cluttered, and the map not eye-catching enough.
- The second round added:
  - the dark map;
  - the selected trip's route drawn on the map;
  - ✕ badges with counts;
  - the short panel with dropdowns;
  - a code column you can hide.

  The owner asked to write this direction up.

## Decisions made by the owner

- The priority is seeing where traffic stops.
- Give the lanes room so they're easy to click.
- Use the metro analogy, drawn as C (a map plus a line board).
- Keep the explanation short, with the detail in dropdowns.
- Keep the page uncluttered, and make the map the thing that grabs attention.
- The diagram follows the code beside it, live or with a button. Examples go on a separate page with no live Terraform.
- Go with the spike's second round as the direction.

## Design

### Page layout (both pages)

```
tfsandbox metro   Your Terraform | Examples   Every trip is a connection attempt. A red ✕ marks where it stops.
┌ TERRAFORM  Hide ◂ ┐ ┌──────────── dark map ────────────┐ ┌ panel ─────────────┐
│ resource ...      │ │ (internet)                        │ │ web → db : 5432     │
│ ...               │ │ ┌ vpc ───────────────────────────┐│ │ ✕ Stopped at        │
│                   │ │ │[web]━━━┓   [app]     [db]  ✕   ││ │   Ticket gate in    │
│                   │ │ │        ┗━━━━━━━━━━━━━━━━━┛     ││ │ one sentence why    │
│                   │ │ └────────────────────────────────┘│ │ db_sg · lines 118-127│
│                   │ └───────────────────────────────────┘ │ ▾ How to fix it     │
│                   │  5 arrive  8 stopped                  │ ▸ Show the Terraform│
│                   │  TO THE INTERNET                      │ ▸ Explain in detail │
│                   │  web → internet:443 ●──●──●──●──●──▶ ✓│ ▸ Every check (7)   │
│ ▸ Try your own trip│  BETWEEN YOUR SERVERS                 │                     │
└───────────────────┘  web → db:5432 ●──●──●──●──●──✕┄┄ ✕   └─────────────────────┘
Shows only what your Terraform can prove ... (footer, unchanged)
```

- **Header.** One line: the title "tfsandbox metro", the two page links, and the tagline.
- **Three columns.**
  - The code is about 300px wide. "Hide ◂" collapses it, and "▸ Code" on the map brings it back. While it's hidden, the map and board fill the width.
  - The centre holds the map with the board under it.
  - The panel is about 330px wide.
- **Fits one screen.** The page is the height of the window. The board and the panel scroll inside, so the map stays in view.
- **Narrow screens.** Below about 1100px wide, the columns stack and the page scrolls.
- **Footer.** The honesty line stays word for word.

### "Your Terraform" page (`index.html`)

- An editable text box that starts with the three-tier example.
- The map, board and panel redraw about 300 ms after the last keystroke, with no button.
- The selected trip stays selected across redraws if it still exists.
- "Try your own trip" is folded closed under the text box. It holds the source, destination and port form, and adds a lane.

### Examples page (`examples.html`)

- An examples menu (three-tier, nacl-trap, broken-net) above a read-only text box.
- The map, board and panel are the same as on the main page.
- Both pages are built from one template, so they can't drift apart.

### The map

- **Look.** A dark panel holding the network: the internet, each VPC, its subnets as zones, and the servers as white stations. Public subnets get a green tint and private ones blue.
  - The map shows no moving cars.
  - It is up to about half the window tall, and scrolls if the network is bigger.
- **No trip selected.** A red ✕ badge sits at each place where trips stop. When more than one trip stops there, the badge shows a count. Clicking a badge narrows the board to "Trips stopped here" and selects the first one.
- **Trip selected, or a lane hovered.** The trip's route is drawn as a thick line in its port's colour, with a soft glow and a dot at each station it passed.
  - A trip that stops ends in a big glowing ✕, and the rest of its way is a dashed grey line.
  - A trip that arrives ends in a filled end marker.
  - Hovering previews a lane's route; leaving the lane goes back to the selected one.
- **Clicking a server** narrows the board to trips from that server. "Show every trip" clears it.

### The line board

- **Head.**
  - Two counts: "N arrive" in green and "N stopped" in red.
  - While the board is narrowed, the filter's name and a "Show every trip" button.
- **Two sections.** "To the internet" and "Between your servers". Lanes are grouped under their source server.
- **Station header row.** Each station's metro name, with its AWS term in small text under it.
- **Each lane.**
  - It shows a colour dot and the trip (`web → db:5432`), the track of stations, and the result: "✓ arrives", or "✕ {station}" with the AWS term.
  - Lanes are at least 40px tall and the whole lane is the click target.
  - Stations after the stop are grey and dashed, because the engine never reached them.
- **Station order** matches the engine's checks exactly.

| Engine check | Station | AWS term |
|---|---|---|
| Subnet | Home station | subnet |
| Route table | Line map | route table |
| Default route | Line out of town | 0.0.0.0/0 route |
| Gateway | Mainline interchange | internet gateway |
| Security group | Ticket gate | security group |
| NACL | Zone barrier | network ACL |

| Engine check (between servers) | Station | AWS term |
|---|---|---|
| Subnet | Home station | subnet |
| Destination subnet | Destination station | subnet |
| Same VPC | Same metro | VPC |
| Security group | Ticket gate out | security group |
| NACL | Zone barrier out | network ACL |
| NACL (destination) | Zone barrier in | network ACL |
| Security group (destination) | Ticket gate in | security group |

### The panel

- **Nothing selected.** "Pick a trip", plus "Click a lane, or a red ✕ on the map."
- **A trip that stops.** The panel shows, in order:
  - the trip as a heading;
  - a big red "✕ Stopped at {station}", with the AWS term under it;
  - one plain sentence of why;
  - the resource to blame and its line numbers.

  Then come the dropdowns:
  - "How to fix it" (open by default);
  - "Show the Terraform" (the blamed lines, numbered);
  - "Explain it in more detail" (the longer explanation);
  - "Every check (n)".
- **A trip that arrives.** The trip, a green "✓ Arrives", "Every check on the way allows it.", and the "Every check (n)" dropdown.

### Wording

- The longer explanations come from `tfsandbox/scene.py` (`_EXPLANATIONS`). They get rewritten in metro words, with the AWS term in brackets, so the page never mixes analogies.
- The NACL explanations keep the note on where the picture bends: in real AWS the reply is a separate stream of packets, not the same passenger riding home.
- Only the text changes. The verdicts and the JSON field names stay.

### What goes away

The board replaces these pieces of the city page:

- the animated cars;
- the legend;
- the city renderer's unused parts (`renderCity`, `renderLegend`, car drawing);
- the clickable connection list from commit 1baa241 (`connections.ts` and its tests).

Per-port colours (`colours.ts`) and the layout's paths and stop grouping (`layout.ts`) stay.

### Testing

- **Web unit tests** (`node --test`, no browser) cover the pure helpers:
  - the lanes built from a scene: station states per check, in order, for internet and server-to-server trips;
  - the station names;
  - the narrowing filters;
  - the route geometry for a selected trip: which points it passes and where it stops.

  The route geometry should be pulled out as a pure function so it can be tested without a DOM.
- **pytest** checks that every engine check has an explanation, and that the explanations no longer use the city words (door, border guard, road, car, district).
- **Browser check** (Playwright, run by hand, as in the spike):
  - stop badges appear;
  - selecting a trip draws one route and one big ✕;
  - the panel starts short;
  - hovering previews a route;
  - the code column hides;
  - the examples page loads, and nacl-trap's `trapped` stops at the Zone barrier with the reply note;
  - there are no page errors.

### Where it lands

This goes on the `city-visualiser` branch as more commits on the open PR (TarenceY/terraform-learner#1), replacing the city look before it's merged. The spike branch is kept for reference until the build is done, then deleted.

## Left to the builder

- Exact colours, contrast and spacing.
- How files are split.
- The breakpoint.
- Keyboard access: lanes are buttons already; badges and servers need to be reachable by keyboard too.
- How the selected trip is remembered across redraws.

## My calls for you to check

1. **The metro look replaces the city look completely.** The moving cars go. You picked the metro and didn't ask to keep both, and keeping both doubles the code to maintain.
2. **The line board replaces the connection list** you asked for in the last PR round. It does the same job (one clickable row per connection) with more room.
3. **The longer explanations get rewritten in metro words.** Otherwise "Explain it in more detail" would still talk about doors and border guards.
4. **The station names stay as in the spike, with the AWS term always shown.** "Line out of town" is the one I'm least sure reads well.
5. **It goes on the open PR rather than a new one,** the same way as your last follow-up.
