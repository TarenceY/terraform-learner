# Guided tour of the three-tier example: design

Date: 2026-12-26. Issue #81. Approved by the owner on 2026-12-26. Build it
after #63.

## Why
The first lesson ends with a link to Examples. A friend who follows it lands
in about 150 lines of code with no explanation. The tour walks them through
it. The idea comes from the guided code tour on terraconstructs.dev.

That it's for someone who has just finished the first lesson is Claude's
reading, which the owner approved with the design.

## Goals
- Every step ties a block of code to the thing it makes on the map.
- It ends on a blocked connection that's correct.
- It works in 3D and 2D, by mouse and by keyboard.

## Non-goals
- Tours for the other four examples.
- Goals, hints or saved progress. Learn is for doing; the tour is for reading.
- Editing. Examples stay read-only.

## Anti-goals
- A tour that starts by itself or is hard to leave.
- Words that stop matching the code or the map without a test failing.

## Approaches
1. **Written steps on Examples (chosen by the owner, 2026-12-26).** They tell
   a story in order. Each example needs its own words.
2. Click any block to explain it. Covers every example, but a beginner
   doesn't know where to click.
3. A second lesson on Learn. Reuses the most, but waits for the lesson
   picker (#25).

## What the visitor sees
**Take the tour** shows on the three-tier example only. It opens a card above
the code, where Learn puts its lesson:

```
┌ Tour · 6 of 7 ──────────────┬─────────────────────┐
│ Who may talk to the database│                     │
│ This security group         │   the map, with     │
│ (turnstile) lets in port    │   db's turnstile    │
│ 5432, only from the app.    │   glowing           │
│ [← Back] [Next →] [End tour]│                     │
├─────────────────────────────┤                     │
│ the code, block highlighted │                     │
└─────────────────────────────┴─────────────────────┘
```

| Step | Block highlighted | On the map |
|---|---|---|
| 1 | `aws_vpc.main` | the VPC (town) glows |
| 2 | `aws_internet_gateway.igw` | the internet gateway (town gate) glows |
| 3 | `aws_subnet.public` | that subnet (neighbourhood) glows |
| 4 | `aws_route_table.public` | web → internet : 443 arrives |
| 5 | `aws_route_table.private` | db → internet : 443 stops at the default route |
| 6 | `aws_security_group.db_sg` | app → db : 5432 arrives; db's turnstile glows |
| 7 | `aws_security_group.db_sg` | web → db : 5432 stops at db's security group, and that's correct |

The engine gave these four results for the example on 2026-12-26.

## Rules
- Back is off on step 1. Step 7 has **Copy to edit** in place of Next.
- End tour, or choosing another example, closes the card and clears the glow
  and the selected connection.
- A step names a resource and, if it has one, a connection. It never holds
  line numbers.
- A test runs the tour's example through the engine. It fails if a named
  block is missing, or a connection doesn't arrive or stop as the step says.
- The words follow the site's rules: AWS term first, analogy in brackets.
- When the step changes, focus moves to its title, as on Learn.

## What has to change first
- **The map** can only highlight a server or a connection. It needs a glow
  for a VPC, an internet gateway, a subnet and a security group, in both
  views. It can't rely on colour alone, and holds still with reduced motion.
- **The engine** sends the page lines only for security groups, network ACLs
  and whatever stopped a connection. It already works out where every
  resource's block sits, so it needs to send those too.
- **The comments in `examples/three-tier/main.tf`** are notes for the owner
  ("week 2 target for between()"). Rewrite them for beginners. Two tests
  (`tests/test_scene.py`, `tests/test_web.py`) expect `db_sg` on lines
  121-130, so keep it there or update them.

## Left to the builder
- Where the steps live and their format. `lessons/` is a good model.
- How the glow looks, and the final words of each step.
- What clicking the map mid-tour does. Claude's suggestion: it works as
  usual, and Next or Back puts the tour's own view back.
- How step 7 sits with the zoom into the server's room, which already happens
  when a connection stops at a security group. Claude's suggestion: let it.

## Before building
Read the notes on #63. If a friend got stuck on something these steps skip,
change the steps first.
