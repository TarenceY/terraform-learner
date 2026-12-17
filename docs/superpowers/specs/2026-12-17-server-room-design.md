# Inside a server: the room where the story happens

Date: 2026-12-17
Status: ready for the owner's approval
Builds on: `2026-12-17-city-view-design.md` (the city view, now on `master-niwohi`)

## Intent

The owner wants the map to have a "wow factor": students should remember it and understand it quickly. We talked about full 3D and agreed against it. A camera you can turn makes the picture harder to read, and it breaks the promise that every stop and label is visible. The wow comes from the city feeling alive instead.

The main idea is a **room inside each server**. When a trip is stopped by a server's security group, the map zooms into that building, the roof comes off, and you watch the train walk to the turnstile and get turned away. The room's walls hold the server's security group rules as plaques, so you see *why*. An arriving trip walks through the turnstile, and the plaque that let it in lights up.

The owner also liked two smaller ideas, which are part of this design:

- **The city builds itself** when a map first appears.
- **Gates act** on the map: a turnstile spins as the train passes, and a barrier drops at the ✕.

The owner then added a change that comes **first**: the map must not need scrollbars. It should open showing the whole diagram, with zoom in and zoom out to read details. See "Zoom and fit" below. This replaces the city view's rule "the map area scrolls both ways instead of shrinking".

The owner chose the room over a cutaway in the side panel (mockup option A over B). Mockup: `docs/superpowers/specs/mockups/2026-12-17-server-room-mockup.html` and `.png`.

## Who it's for

Students learning Terraform and AWS networking, some studying for AWS certifications. They are the same audience as the city view. The room teaches the single fact students most often get wrong about security groups: **it's an allow-list**. Nothing gets out unless a rule says so, and the fix is to add the missing rule, not to remove a blocking one.

## Goals

0. **Zoom and fit (first).** The map opens fitted to show the whole diagram, with no scrollbars. Students zoom in and out to read it. See "Zoom and fit".
1. **The room.** A server's room shows its security groups' rules: **In** rules on one wall, **Out** rules on the other, one plaque per rule, grouped by security group. Each wall has a turnstile door.
2. **The story.**
   - **Stopped at a security group:** when the selected trip is stopped at a security group, the map train reaches the building, the view zooms into the room, and the train walks to the right door. The barrier drops, and a dashed empty slot on that wall glows with the missing rule.
   - **Let through:** when a trip passes a server's security group, the room shows the train walking through the door, and the plaque the engine names lights green.
3. **Getting in and out.**
   - **Automatic, only for stopped trips (the owner's decision):** picking a trip stopped at a security group zooms in by itself, after the map train arrives. Arriving trips, and trips stopped anywhere else, never zoom by themselves.
   - **"Look inside" hint (the owner's decision):** when an arriving trip's map run ends, the destination server's turnstile pulses gently, with a small "Look inside" label. On a trip to the internet, the source server's turnstile pulses instead. The hint stops after a few pulses, and on the next trip pick. With reduced motion, the label shows without pulsing.
   - **By clicking:** clicking a server's turnstile opens its room.
     - **On the selected trip's path** (the trip's source or destination): the trip **stays selected**. The room plays that trip's part of the story, and the side panel keeps showing the trip. This changes `inspectGate`, which today clears the trip. *(My call: otherwise the "let through" story could never be seen.)*
     - **Not on the path, or no trip selected:** it behaves as Task 8 does today. The trip is cleared, the side panel shows the server's rules, and the room shows just the rules.
   - **Leaving:** "Back to the city" zooms back out. *(My calls:)*
     - Escape closes the room first; a second Escape clears the trip, as today.
     - Once you leave, the room stays closed for that trip. Redraws from typing, Replay and the City/Plain switch don't pull you back in. Picking a different trip resets this.
     - Replay replays the whole thing: the map run, then the zoom and the room's story.
4. **The city builds itself.** When a map first appears (page load, or switching to another example), platforms rise, buildings pop up, fences go up and roads draw in. The whole build takes about 1.5 seconds.
5. **Gates act on the map.** When the train passes a turnstile it spins. Where the trip stops, the barrier drops before the ✕ appears. These play during the train run only.
6. **The engine names the matching rule.** When a security group lets a trip through, the scene says which group and which rule. The room lights only what the engine named.

## Non-goals

- A 3D camera, rotating, or free zooming.
- Rooms for subnets (network ACLs), NAT gateways or internet gateways. The room is for servers. A NACL stop still shows on the fence, as it does now.
- Moving cars, shadows, glow or lighting polish. Those come later, if at all.
- Showing what runs on a server (apps, ports in use). Terraform doesn't describe that.
- Editing rules from the room.

## Anti-goals (a failure even if it works)

- **The room points at a rule the engine didn't name.** If the engine doesn't say which rule matched, nothing lights. TypeScript never decides which rule matched or whether a trip passes.
- **The story delays the answer.** The side panel shows the verdict, the stopping gate and the fix as soon as a trip is picked, as it does now, while the animation plays.
- **Typing replays the zoom or the train.** The page re-runs the engine on every keystroke. While the same trip stays selected, a redraw keeps the room open, in its finished state, without replaying anything. This is the same rule as `shouldAnimate` today.
- **Text you can't read.** Plaque labels are upright text, like every map label. They are not slanted along the wall as in the mockup. At 100% zoom, all text is 11px or more. When zoomed out, labels that would draw under 11px on screen fade out rather than shrink into smudges (see "Zoom and fit").
- **Reduced motion is ignored.** With `prefers-reduced-motion`:
  - the zoom is a cut;
  - the room shows its finished state;
  - the city appears already built;
  - turnstiles and barriers don't move.
- **The two map views disagree.** The room is its own scene, reached the same way from City and Plain. The map views keep their current guarantees.

## Constraints

- A static site. Every verdict comes from the Python engine, and the TypeScript only draws. Plain SVG, no 3D or drawing library, as in the city view.
- The scene JSON may only grow, and `web/src/types.ts` mirrors it exactly.
- AWS name first, metro word second and smaller: "security group (ticket gate)", "In rules", "Out rules".
- Lights stay colour plus symbol (✓ ~ ✕).
- Keyboard and screen reader:
  - the room is reachable from the turnstile's existing keyboard action;
  - focus moves to "Back to the city" when the room opens, and returns to the turnstile when it closes;
  - the side panel stays the text version of everything the room shows.
- Existing tests keep passing (pytest 214 and `npm test` 126, at `2dd0700`).

## Approaches

The owner was shown two:

- **A · Zoom into the building (chosen).** The map zooms into the building and the room fills the map area. It's the most memorable, and it's a real "moment". It costs a zoom transition and a new scene.
- **B · Cutaway beside the map.** A flat, side-on "dollhouse" of the server in the side panel, with the same story. It's simpler and the map stays visible, but it's smaller and less memorable.

Rejected before that: **full 3D** (a camera students turn). It loses readability and the "every ✕ visible" guarantee, it reverses the city view's "no 3D library" decision, and it adds wow without adding understanding.

How A is drawn (my call): the zoom animates the map SVG's `viewBox` from the whole city to the building's bounds, about 600 ms. It then crossfades to the room, which is its own SVG scene in the same tilted style. The camera never turns, and the room never mixes with the city drawing.

## Zoom and fit

The owner's decision: no scrolling to see the diagram. The map opens showing all of it, and you zoom in to read. This replaces the city view's "scroll both ways instead of shrinking", and applies to City, Plain and the server room.

**Fitting:**
- The map area has a fixed height. Today's `max-height: 48vh` stays as a height, with no scrollbars.
- The whole diagram fits inside it, centred with a small margin, when:
  - a scene first appears (page load, a new example, or the first good scene after a parse error);
  - you switch between City and Plain;
  - you press **Fit**.
- Redraws while typing keep your zoom and position, unless the network's outline changes so much that what you were looking at is gone; then it fits again. *(My call.)*

**Zooming:**
- There are controls in the map's corner: **+**, **−** and **Fit**. They are buttons with keyboard focus and labels.
- Ctrl + scroll wheel zooms around the pointer. This is also what a trackpad pinch sends.
- Two-finger pinch zooms on a touch screen.
- A plain scroll wheel keeps scrolling the page, so the map never traps the mouse.
- Zoom runs from "fitted" (the smallest) up to 4× the 100% size. *(My call.)*

**Moving around:** drag the map with the mouse or one finger. A drag that moves less than a few pixels still counts as a click, so turnstiles, fences and ✕ marks stay clickable.

**Text when zoomed out:**
- Some labels always stay drawn, even if they come out under 11px when fitted: ✕ marks and their counts, subnet names, server names and the room's wall titles.
- Every other label (road labels, metro words, CIDRs, security group names, plaque lines, "instance · server") fades out when its on-screen size would be under 11px, and fades back in as you zoom in.
- Hover tooltips (`<title>`) still work at any zoom.
- At 100% and above, everything shows, and the city view's 11px rules hold as before.

**Implementation (my call):** zoom and pan by changing the SVG's `viewBox`. The SVG fills the map area at a fixed size. One small pure module works out fit, zoom-around-a-point and pan, and both renderers and the room share it. The city view's "overlap" tests stay valid, because they are measured at 100%.

## The engine change

Today a passing security-group check names only the first group, not the matching rule, and the scene's checks list carries no subject at all. The change:

- **What it reports.** For the three security-group checks (`gate_security_group`, `gate_sg_egress_to`, `gate_sg_ingress_from`), a passing check reports:
  - the group whose rule matched, as the gate's `subject`;
  - the matching rule, as a new `rule` field.

  `rule` is the rule line exactly as `describe.sg_rule_lines` prints it for that group and direction, for example `"tcp 5432 from app_sg"`. The room's plaque and the lit plaque are then the same string from the same function, so they can't drift. If several rules match, the first in `sg_rules` order wins. If two rules in the named group print the same line (duplicates, or an inline rule plus a rule resource), every plaque with that line lights. They say the same thing, so lighting all of them is still true. *(My call.)*
- **Where it shows up.** Each entry in a car's `checks` gains `subject` and, on security-group checks, `rule` (null when the check failed or no single rule applies). The scene JSON only grows.
- **What stays the same.** A failing check reports what it does today. Its subject is the server's first group, and `fix` carries the full fix sentence.
- **What the room shows for a stop.** The missing slot's short text, such as "missing: tcp 8080 → app", is built from the car's own facts: direction from the gate name, protocol, port, and the peer's label. That is drawing, not deciding.

## The room, in more detail

**Layout:**
- Floor and two back walls, in the city's colours: In on the left wall, Out on the right.
- Each wall lists its plaques in groups. Each group has a header strip with its name ("db_sg"), then one plaque per rule.
- A wall with no rules for a direction shows "no inbound rules" or "no outbound rules".
- The wall grows longer with more rules. The room opens fitted and zooms like the map (see "Zoom and fit").
- The server sits in the middle, with its name and "instance · server".

**Doors:**
- The In door is at the front of the In wall and the Out door at the front of the Out wall.
- Each door carries the server's existing light (✓ ~ ✕) for that direction.

**Story beats (stopped trip):**
1. The map train reaches the building.
2. The view zooms in and the roof lifts (or a cut, with reduced motion).
3. The train enters (for an inbound stop) or starts at the server (for an outbound stop), and walks to the door.
4. The barrier drops. The dashed slot appears on that door's wall with the missing rule, and the ✕ appears by the door.

**No security group to check** *(my call)*. The engine also stops a trip when a server has no security group attached, or when its only group isn't in the plan. The room still opens by itself:
- The walls are bare and labelled "no security group attached" (or "aws_security_group.x isn't in this plan").
- The dashed slot by the door reads "missing: a security group".
- It never suggests a rule, so it teaches the right fix: attach a group.

**Story beats (trip let through):** the train walks through the door, the turnstile spins, and the named plaque lights green with ✓.

**Which servers a trip involves:**
- A trip to the internet involves its source server's Out door.
- A trip between servers involves the source's Out door and the destination's In door.

The automatic zoom always goes to the server where the trip stopped. Opening the other server's room by its turnstile shows that server's part of the same trip.

## State

- **New view state:** `View` gains:
  - `room: string | null`, the building id whose room is open;
  - `leftRoomFor: string | null`, the trip id whose room the student left.
- **What opens and closes the room:**
  - Picking a trip stopped at a security group sets `room` once that trip's map run finishes, unless `leftRoomFor` is that trip. With reduced motion, or on a redraw, it is set at once.
  - Clicking a turnstile sets it.
  - "Back to the city" and the first Escape close it and set `leftRoomFor`.
  - Picking a different trip closes it and clears `leftRoomFor`, and so does clearing the selection.
- **After an edit:** `reconcile` closes the room if its building is gone. If the selected trip no longer involves that server, the room stays open and shows just the rules.

## The city building itself

**When it runs:**
- It runs on the first draw of a scene: page load, picking another example, and the first good scene after a parse error.
- It never runs on a keystroke redraw of the same network, so edits don't keep rebuilding the city.
- How to tell "first draw" from a redraw is left to the builder. A change of example, or of the set of VPC ids, is a reasonable test.

**The order:**
1. Platforms rise.
2. Buildings pop up, staggered.
3. Fences rise.
4. Roads draw in.

It is CSS transitions or SVG animation on the existing groups. City only; Plain appears at once. It's skipped with reduced motion. Clicking or picking a trip during the build finishes it at once.

## Left to the builder

- Exact timings, easing and the roof-lift look, within the durations above.
- How the zoom finds a building's screen bounds (`cityPoint` over the building box gives them).
- Plaque sizes, and wall length per rule.
- The short "missing" text for unusual peers, such as a CIDR instead of a server.

## Size

A project: an engine change, a new room scene, a zoom transition, two map animations and new view state. It's roughly the size of the city view's Tasks 6 to 8.

Order: zoom and fit first, then the small fix for the City NAT label (parked from the city view work), then the room work.
