# First lesson and first challenge on one Learn page

Date: 2026-12-23. Part of #19, #20, #25 and #26. It builds a thin version of
each and closes none of them.

## Why
A friend who has never seen Terraform has no way into CloudVane yet. The finish
line in `CLAUDE.md` is one lesson and one challenge solved without asking the
owner anything. We build exactly one of each, watch a friend use them, and only
then write more. If the format is wrong, it costs one lesson, not four.

## Goals
- From Home, one click starts the lesson. No Terraform knowledge is assumed.
- The friend edits real Terraform and sees the map and the verdict change.
- The challenge teaches that some blocked connections are correct.
- Nobody gets stuck: every step that asks for an edit has a hint and "Show me".

## Non-goals
- A challenge list, more lessons, scoring, accounts.
- Drawing a network with no servers (#46). The lesson starts with a server.
- Changing how Examples and Your Terraform word a correct block. Worth doing,
  separately.

## Anti-goals
- A goal that passes because the text looks right. Goals are checked by the engine.
- Touching the visitor's own draft on Your Terraform.
- A friend finishing by pressing "Show me" five times without reading. We watch
  for this in the test with a friend; the page doesn't police it.

## Approaches
1. Two new pages, a lesson player and a challenge list (the tickets as written).
   Rejected for now: most of it is structure for content that doesn't exist.
2. **One Learn page, with the challenge as the last step (chosen by the owner,
   2026-12-23).** Reuses the editor, map and panel. Can split into two pages later.
3. Hints on top of Your Terraform. Rejected: it mixes lessons with people's drafts.

## What the visitor sees
Home's main button becomes **Start the first lesson** (`learn.html`). "Open the
explorer" becomes the second button. The header gains **Learn**, after Home.

```
┌ Step 3 of 5 ───────────┬──────────────────────┐
│ title and short text   │                      │
│ Goal                   │       the map        │
│ ○ web → internet : 443 │                      │
│ [Hint] [Show me]       │                      │
│ [← Back]    [Next →]   ├──────────────────────┤
│ the code (editable)    │ why it's blocked     │
└────────────────────────┴──────────────────────┘
```

On a narrow screen the order is text, code, map, reason. Nothing scrolls sideways.

### Lesson: "Get your server online"

| Step | What it teaches | Goal |
|---|---|---|
| 1. Meet the town | A block describes one thing. This code has a VPC, a subnet, a security group and a server. | none |
| 2. Why can't it get out? | Reading a blocked connection. web → internet:443 is selected for them. | none |
| 3. Build the town gate | Add an internet gateway. Still blocked: nothing sends traffic to it. | the VPC has an internet gateway |
| 4. Put up road signs | Add a route table with a 0.0.0.0/0 route. Still blocked: no subnet uses it. | a route table sends 0.0.0.0/0 to that gateway |
| 5. Link them | Add the association. | web → internet:443 arrives |

Checked in the engine on 2026-12-23: the trip is blocked at "Route table" through
step 4 and arrives at step 5.

### Challenge: "Let the app in, keep the web out"
The three-tier network, with no ingress rule on the database's security group.

- Goal 1: app → db:5432 arrives.
- Goal 2: web → db:5432 stays blocked. It's already met at the start and must
  still be met at the end.

Checked in the engine on 2026-12-23:

| Answer | app → db | web → db | Result |
|---|---|---|---|
| starter | blocked | blocked | not solved |
| allow the app's security group | arrives | blocked | **solved** |
| allow the app subnet, 10.0.2.0/24 | arrives | blocked | **solved** |
| allow the whole VPC, 10.0.0.0/16 | arrives | arrives | not solved |
| allow 0.0.0.0/0 | arrives | arrives | not solved |
| allow the web's security group | blocked | arrives | not solved |
| right group, port 3306 | blocked | blocked | not solved |

When it's solved, a short explanation says why naming the app's group is the
usual choice, and that web → db staying blocked is the design working.

## Behaviour
- **Code carries forward.** Next keeps what the visitor wrote. Back returns to
  the earlier text and keeps the code.
- **Next** is off until the step's goals pass. "Show me" always unlocks it.
- **Show me** replaces the code with the step's solution. It asks first if the
  visitor has edited the code since the step began.
- **Start again** restarts the lesson, or just the challenge if that's on screen.
- **Goals** update with each redraw, 300 ms after typing stops. While the code
  can't be read, goals show as not met and the usual message says why.
- **"What changed" (#24)** shows after each redraw. #24 ships first.
- **Progress** (step, code, solved) is kept in localStorage under its own key. If
  storage is blocked, the page works and forgets.

## Checking goals
A new `tfsandbox/challenge.py`, called through `web.py`. Three kinds of goal:

- `trip`: a source, destination and port that must arrive or stay blocked, using
  `reach.between` and `reach.to_internet`.
- `has_gateway`: the VPC has an internet gateway.
- `has_route`: a route table in the VPC sends 0.0.0.0/0 to its internet gateway.

The last two exist because steps 3 and 4 are real progress that doesn't change a
verdict. The page never decides a goal itself.

**Deleted servers.** A goal about a server that isn't in the code is not met, and
says so ("There's no web server any more"). This matters for "stays blocked":
deleting web must not solve the challenge. Today, asking the engine about a
missing server gives an internal error, so goals must check first.

**Known limit.** Goals look at these trips only. Allowing the whole VPC and also
removing web's outbound rule would pass. That's fine for one beginner challenge.

## How it's built (Claude's calls, open to change)
- Content lives in `lessons/first-lesson/`: one JSON file for the text, hints and
  goals, and one `.tf` file per solution. The build copies it.
- Learn is a third page made from `web/page.html`. Lesson logic goes in its own
  files, not in `main.ts`.
- First, with no change in behaviour, the map-drawing part of `web/src/main.ts`
  (train, room, camera) moves to its own module so Learn can share it.
- Text follows the visitor wording rules in `CLAUDE.md`. The lesson's code has no
  provider block, no fake keys and no developer notes.

## Tests
- Content (pytest): every step with a goal fails on the code before it and passes
  on its solution. All seven challenge answers above give the listed result.
- Deleting web, app or db never solves the challenge and never gives an internal error.
- Page (node): Next locks and unlocks, Show me, Back, Start again, saved progress,
  blocked storage. Your Terraform's draft is untouched.
- Existing tests pass unchanged after the `main.ts` move.
- By hand: the whole path in a browser, on desktop and at phone width.

## Done when
A friend with no Terraform goes from Home to a solved challenge while the owner
watches and says nothing. What tripped them up decides what we build next.
