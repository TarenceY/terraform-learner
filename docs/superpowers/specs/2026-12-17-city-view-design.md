# tfsandbox city view: design

Date: 2026-12-17. Status: draft, waiting for the owner's approval. Builder check done; its one open question (NAT) was answered by the owner.

This builds on `2026-12-15-metro-map-design.md`. It changes how the map is drawn, and adds a few facts to the scene the engine sends. It also fixes one gap in the engine (NAT gateways, below), which the owner approved on 2026-12-17. That fix changes some verdicts. Nothing else does.

Mockup: `mockups/2026-12-17-city-view-mockup.html` (open it in a browser and pick a trip). A screenshot is next to it. Its config is `mockups/2026-12-17-city-view-variant.tf`, which is `examples/three-tier` plus a NAT gateway for the app subnet and a NACL with rules on the db subnet. Every verdict in the mockup came from running the engine on that file.

## Intent and the why

The owner finds today's map boring and wants people to remember it. Another student's site (terraform-architect.com) draws AWS boxes; this one should be memorable *and* show where traffic stops and why. That is what sets it apart.

Today the map hides the very things that stop traffic:

- a security group is a grey label;
- a NACL isn't drawn at all;
- every subnet looks the same, whatever its rules.

The lanes under the map carry all the meaning.

The owner compared three mockups (flat, tilted, full 3D) and picked the **tilted "metro city"**. Then they asked for:

1. **Two views:** the city, plus a plain one.
2. **Gates that look different.** After discussion, this became: a fence or gate looks as strong as its real rules, not as "public" or "private". Public vs private shows as roads.
3. **Roads that show direction:** one-way or two-way.
4. **A way to see "what's inside" a server.** The answer: Terraform doesn't describe what runs on a server, so the map shows who each gate lets in and out.

## Goals

- A **City** view (the default): an isometric drawing where:
  - subnets are raised platforms;
  - servers are buildings;
  - gates stand up as fences and turnstiles;
  - a train runs the selected trip and stops at the gate the engine named.
- A **Plain** view: top-down and flat, with the same roads, fences, gates and trip. It's quicker to scan, it stays readable for big configs, and it looks closer to AWS diagrams.
- A switch between the two views, remembered in the browser.
- **The look shows the real config:**
  - **Fences (network ACLs):**
    - a NACL that lets everything through both ways is a low picket fence: the default NACL, or one you wrote that allows all;
    - a NACL whose rules actually restrict something is a tall metal fence with a guard post.
  - **Turnstiles (security groups):** one turnstile per server. AWS lets a trip through if any of the server's groups allows it, so the lights describe all of its groups together. Each turnstile has two lights, one for **in** and one for **out**:
    - green = anything;
    - amber = some;
    - red = nothing.
  - **Roads (routes):**
    - **Two-way grey road:** the VPC's local route between subnets.
    - **Two-way cyan road:** a subnet's 0.0.0.0/0 route to an internet gateway.
    - **One-way orange road:** a subnet's 0.0.0.0/0 route to a NAT gateway. It runs through the NAT gateway's booth in its own subnet, then on to the internet gateway. The engine now checks that onward leg too (see "Engine fix").
    - **No road at all:** a subnet with no 0.0.0.0/0 route.
  - **Direction arrows:** chevrons on every road (both ways, or one way).
- **"What's inside":** hovering a turnstile, fence or building shows a short summary. Clicking one opens it in the side panel, with its rules in plain words and their Terraform lines. Example: "db_sg lets in tcp 5432 from app_sg. Lets out: nothing."
- **Labels lead with the AWS name, with the metro word second and smaller,** on the map, the lanes and the panel. This flips today's order. Learners need the AWS terms.
- **A legend** that explains the road, fence and light styles, collapsible, beside the map.
- **A new example, `guarded-db`,** built from the mockup's variant config, so the examples page shows every road and fence style.

## Non-goals

- Full 3D (a rotating camera). The owner saw it in mockup C, and it loses readability.
- Other ways in or out of a VPC: peering, VPC endpoints, transit gateways, VPNs. The engine knows some of these, but they're drawn later, in a follow-up.
- Animated traffic on every lane at once. Only the selected trip runs.
- The site-wide UI pass: the editor's width, line numbers, highlighting, the empty side panel, and telling the two pages apart. It's the next design, after this one.
- Bundling the HCL parser so the first load doesn't need PyPI. It's a separate small ticket, before publishing (TX.1).
- A phone layout.

## Anti-goals (a failure even if it technically works)

- **A look that teaches something false.** Examples:
  - a private subnet drawn with a stronger fence when its NACL is the same default as a public one;
  - a one-way road where the engine says two-way;
  - a road out where the engine finds no 0.0.0.0/0 route.
- **A ✕ anywhere the engine didn't stop the trip,** in either view.
- **The two views disagreeing** about any road, fence, light or stop.
- **The TypeScript deciding anything the engine should.** That includes whether a road is one-way, and whether a security group allows "anything". These come in the scene JSON.
- **Unreadable labels.** The map never shrinks text below the size today's map allows. It scrolls instead.
- **Motion that can't be stopped.** With `prefers-reduced-motion`, the trip is drawn complete, with no train.

## Engine fix: check the whole road out through a NAT gateway (owner decision)

**Today:** for an internet trip whose subnet routes 0.0.0.0/0 to a NAT gateway, `reach.to_internet` passes the trip once `gates.gate_gateway` sees the NAT. It never checks the NAT's own subnet. A NAT in a subnet with no road to an internet gateway, or behind a NACL that blocks the traffic, still gives ✓, and that ✓ is false.

**After the fix:** when the gateway is a public NAT gateway, the trip goes on through two more gates, right after "Gateway":

1. **"NAT subnet route":** the NAT's subnet (`subnet_id`) must have a route table whose 0.0.0.0/0 route points at an internet gateway. It reuses `gate_route_table`, `gate_default_route` and `gate_gateway`. A NAT that points at another NAT, or a NAT with no subnet, fails here.
2. **"NAT subnet NACL":** the NACL on the NAT's subnet must allow four things:
   - the request in from the source subnet's CIDR;
   - the request out to the internet;
   - the reply in from the internet;
   - the reply out to the source subnet.

   It reuses `gate_nacl`'s first-match logic. The VPC default NACL passes.

**Order:** the source server's own security group and NACL checks still come after these, as today. A trip stopped at either new gate shows its ✕ at the NAT booth.

**Must also change:**
- the board's stations, in `web/src/board.ts` `stationFor`;
- the stop roles, in `web/src/layout.ts` `GATE_STOP` (a new `natBooth` role);
- the panel's explanations, in `scene.explain`;
- the README's list of checks.

**Tests:**
- a NAT in a subnet with no internet-gateway route: stopped at "NAT subnet route";
- a NAT behind a NACL that denies the reply: stopped at "NAT subnet NACL";
- the existing NAT tests keep their ✓, where their configs really are complete.

If an existing test's config turns out to be incomplete, the test changes to say so. The change is called out in the plan, not silently updated.

## Constraints

- Everything in the earlier designs' constraints still holds:
  - a static site;
  - Pyodide 314.0.8, python-hcl2 8.2.0, lark 1.3.1;
  - verdicts come only from the Python engine;
  - never run `terraform apply` or `destroy`;
  - `tfsandbox/safety.py` stays as it is.
- **The scene JSON may only grow.** Existing fields keep their names and meaning (`cities`, `districts`, `buildings`, `doors`, `cars`, `guard`, `public`). New fields are added beside them, and `web/src/types.ts` mirrors them exactly.
- **Plain SVG and TypeScript,** as today. No 3D or drawing library. The mockup shows that SVG with an isometric projection is enough.
- **Existing tests keep passing:** pytest and `npm test` (42 today). Ticket T0 (restoring the Python venv) must land first, so the Python side can be tested.

## Approaches considered

| Approach | Trade-off | |
|---|---|---|
| **One ground layout, two renderers** | `layout.ts` stays the single source of where things sit on a flat ground plan. It gains the new roads and the NAT booth. **Plain** draws that plan as it is. **City** lifts it: it adds heights (platform, building, fence, booth), and projects every point isometrically. The views can't disagree about where things are or where a trip stops, because both read one layout. The city's art is limited to what fits the plan, which the mockup shows is enough. | **Chosen** |
| Separate layout per view | The city could arrange things more freely, for example rows of platforms. But that's two sets of geometry, two sets of tests, and two views that can drift apart, which is an anti-goal. | Rejected |
| Tilt the flat SVG with a CSS transform | The cheapest option, but the text skews, nothing gets height, and fences and turnstiles can't stand up. That loses what the owner picked. | Rejected |

The owner picked the tilted city (mockup B) over flat (A) and full 3D (C), and asked for a plain view as well. "One ground layout, two renderers" is my call. It's the way to honour the "views never disagree" anti-goal.

## The design

### What the student sees

- **The map's header row** has a `City | Plain` switch on the left and a `Legend` toggle on the right.
- **The map:**
  - The internet floats above the gateway.
  - Each VPC is a floor. Its subnets are platforms: green for public, blue for private, as today.
  - Each server is a building. Its turnstile sits at the door, with in and out lights.
  - Each subnet has a fence whose style matches its NACL. Gaps in the fence are where roads pass through it.
  - Roads carry chevrons.
- **Picking a trip** (on a lane, a ✕ or a building, as today) runs a train along it:
  - **If the trip is stopped,** the train halts at the gate the engine named, with a ✕, and that gate's light or guard post turns red.
  - **If the trip arrives,** the trail turns green and a ✓ appears at the destination.

  It takes about 1–3 seconds, and a Replay button runs it again.

### Facts the engine adds to the scene

All of these are worked out in Python, from the same functions the verdicts use.

- **`districts[].exit`:** `{ "kind": "two-way" | "outbound-only" | null, "via": <gateway address> | null, "route_table": <address> | null }`.
  - This comes from `gates.gate_route_table`, `gate_default_route` and `gate_gateway`, the same path `_is_public` takes today. `kind` uses `gate_gateway`'s own words.
  - `null` means no road out. That covers no route table, no 0.0.0.0/0 route, and a route to something unusable (such as a private NAT).
- **`gateways[]`:** each NAT gateway that some subnet routes through: `{ "id", "kind": "nat", "district": <its subnet> }`. The road can then run through the booth in the right subnet.
  - Internet gateways stay on `cities[].gate`, as today.
- **`buildings[].gate`** (one per server, across all of its security groups): `{ "inbound": "anything" | "some" | "nothing", "outbound": …, "groups": [{ "id", "label", "rules_in": [text], "rules_out": [text], "lines": [start, end] | null }] }`.
  - **"anything":** some group has a rule allowing all protocols and all ports from (or to) 0.0.0.0/0. IPv4 only: the engine doesn't read IPv6 rules (`ipv6_cidr_blocks`), so the lights don't either.
  - **"nothing":** no group has a rule in that direction.
  - **"some":** every other case.
  - The text lines are plain English, built from `rules.sg_rules`, for example "tcp 5432 from app_sg".
  - When a trip stops at a security group, the whole turnstile turns red. The panel names the group the engine named.
- **`guard_rules[]`** (one per non-default NACL): `{ "id", "allows_all": bool, "rules_in": [text], "rules_out": [text], "lines" }`.
  - `allows_all` is true when every protocol and port is allowed both ways, from and to 0.0.0.0/0. It's worked out with the same first-match evaluation the verdicts use (`gates._first_match_allows`). It decides picket fence vs metal fence.
  - Each text line keeps the rule number, allow or deny, and the port range. The order matches how AWS evaluates them.

### How the views are built

- **`layout.ts`** stays pure geometry, and gains:
  - the road segments, each with its direction from `exit.kind`;
  - the NAT booth's position;
  - fence gaps where roads cross a fence;
  - the stop point for each gate, unchanged from today (`GATE_STOP`).
- **`plain.ts`** (today's `map.ts`, renamed and extended) draws the layout flat, with the new road, fence and light styles.
- **`city.ts`** draws the same layout isometrically:
  - **Projection:** `x' = (x − y)·cos30°·s`, `y' = (x + y)·sin30°·s − z·s`.
  - **Draw order:** floor, ground roads, platforms, platform roads, back fences, buildings and booths, trail, train, front fences and guard posts, labels, stop marks.
  - **Labels** are upright SVG text with a dark halo.
- **Shared by both views:**
  - picking (click, hover and keyboard focus);
  - the trip animation timing;
  - the legend.

  These live outside the two renderers.

### Readability rules

- **Labels shown all the time:**
  - VPC;
  - subnet name and CIDR;
  - server name;
  - security group name;
  - gateway names;
  - one label per road kind;
  - the NACL address, only for a custom NACL.

  Everything else (rules, "lets everything through") is on hover, on click, or in the legend.
- **Text never renders smaller than 11 screen pixels.** Both views drop today's fit-to-height cap (`svg.metro { max-height: 48vh }`). The map keeps its natural size, never smaller than the 11px floor, and the map area scrolls both ways when the drawing is bigger than the box.
- **Lights carry a symbol as well as a colour** (✓, ~ and ✕), so they work for colour-blind students.

### Error and edge cases

- **A server with no subnet or VPC** sits on the placeholder platform, as today. Its trips stop at its first gate.
- **More than one VPC:** floors sit side by side, as cities do today.
- **The scene is truncated** (more than `MAX_CARS` trips): the existing notice stays. The map is unaffected.
- **The engine errors:** both views show the same banner as today, and nothing is drawn.

## Testing

- **Python** (after T0):
  - `exit`, `gateways`, `door_rules` and `guard_rules` for `three-tier`, `nacl-trap`, `broken-net` and the new `guarded-db`;
  - each security-group summary ("anything", "some", "nothing"), with one fixture per case;
  - the private NAT case (`exit = null`);
  - the two new NAT gates (see "Engine fix").
- **Web:**
  - **`layout.test.mjs`:** roads, directions, the NAT booth and fence gaps.
  - **A new `city.test.mjs`:** the projection maths, plus a check that every stop point in the city view projects from the same layout point as in the plain view. That's the "views never disagree" check.
  - **`view.test.mjs`:** the City/Plain switch and remembering it.
  - **`board.test.mjs` and `panel.test.mjs`:** updated for AWS-first labels.
- **By eye:** Playwright screenshots of both views for each example, checked by a person before merge. The point is overlap and readability, which tests can't judge.

## Left to the builder

- Exact colours, line weights, heights and animation timing. The mockup is the reference, not the spec.
- Whether the legend starts open or closed.
- How chevrons space out on short roads.
- The file and function split inside `web/src`, within the "one layout, two renderers" rule.

## My calls (for the owner to check)

The reviewer's questions that only needed a sensible answer are settled above and marked here:

- **5. Fence strength follows the rules,** not just default vs written: a NACL you wrote that allows everything is still a picket fence.
- **6. One turnstile per server,** with lights for all its groups together. That matches how AWS combines security groups.
- **7. Lights are IPv4 only,** like the engine. Counting ::/0 would let a light disagree with a verdict.
- **8. An 11px text floor, with scrolling** in place of fit-to-height.

1. **City is the default view.** Plain is one click away and remembered once chosen.
2. **AWS names lead and metro words come second,** everywhere, not only on the map. You didn't ask for this outright, but the mockups you liked do it.
3. **The `guarded-db` example joins the examples.** It's the mockup's variant, with the deny rule (105) that makes the guard post stop web.
4. **Peering, VPC endpoints and transit gateways aren't drawn yet.** They're follow-up work.
