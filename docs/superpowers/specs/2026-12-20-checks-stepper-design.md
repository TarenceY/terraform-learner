# Checks as a step-by-step line, and Home ready for more than one file: design

Date: 2026-12-20. Owner: TarenceY. Status: approved in conversation. Builds on the dark look (`2026-12-19-dark-look-design.md`), branch `claude/dark-look`.

## Intent and the why

**The checks.** In Explore's right-hand panel, "The checks, in order" is a plain list. The owner finds it hard to see *where* a trip stopped and *why*, and notes that people read less than they used to, so the stop must catch the eye.

**Home.** The owner will add modules and file import next, straight after this UI work. Home must show only what works today, but be shaped so that feature drops in with small edits.

## Goals

- The stop and its reason are the first thing the eye lands on in the panel.
- The whole journey stays visible: what passed, where it stopped, what was never reached.
- Home's copy stops assuming a single `main.tf`, with no claims about features that don't exist yet.

## Non-goals

- Modules or file import themselves. They are the next project and get their own design.
- Any change to the engine's checks, their order or their wording.
- A "coming soon" or roadmap section on Home.
- Changes to the map, the connections table or the gate panel (the panel shown when a turnstile or fence is clicked).

## Anti-goals

- Colour as the only signal. Every step keeps ✓, ✕ or "Not reached" in words.
- Animation, glow or neon. The dark look's rules still apply.
- A panel that is longer *and* no clearer than today.

## Approaches considered

The owner saw mockups of three approaches and chose **A, with B's check count**.

- **A. Step-by-step line (chosen).**
  - The checks run down the panel as a path. Passed steps are green dots joined by a solid line.
  - The stop is a red card holding the reason and the fix. Unreached steps are grey with a dashed line.
  - It shows the journey and the stop together, and fits the ~300px panel at any number of checks.
- **B. Journey strip plus a big card.**
  - A row of dots shows how far the trip got, with a large stop card and the full list behind "Show all checks".
  - This is the most eye-catching, but at 7–8 checks the dots get cramped and their short labels become cryptic.
  - Only its "check N of M" count was kept.
- **C. Today's list with a louder stop row.** The smallest change, but it still reads as a list, which is the problem.

**For Home**, a new "What you can do" section was considered and dropped, because it repeated the three steps. The steps strip is the slot that grows instead.

## The design

### The panel for a selected connection, top to bottom

1. **Header.** The eyebrow "Selected connection" and the trip ("app → internet:443"), as today.
2. **Verdict.** A short line: "✕ Blocked" or "✓ Arrives".
   - It replaces today's long red headline ("✕ Blocked at three-tier-app-subnet's 0.0.0.0/0 route (road out of town)"), whose content moves into the card.
   - The lead paragraph above the list (today's explanation, or "Every check on the way allows it.") is removed. Its content moves into the card, or into the arrived mark.
3. **Heading.** "The trip, check by check".
4. **The line.** One step per check, in the engine's order, with the same filtering as today: skipped checks are hidden, and the two NAT-only checks show only for a trip through a NAT gateway.
   - **Passed:** a green ✓ dot, the check name ("Route table (road signs)"), and the engine's detail in small print ("Governed by aws_route_table.private"). A solid green line joins it to the next step.
   - **Stopped:** a red ✕ dot beside a red-bordered card containing:
     - the label "Stopped here · check 3 of 6". N counts the visible steps, so it matches what the person sees;
     - the check name, in strong text;
     - the engine's explanation in one paragraph ("The subnet's route table has no 0.0.0.0/0 route, so…");
     - the engine's detail in small print, where it adds something ("No 0.0.0.0/0 route");
     - "How to fix it", a collapsible section inside the card, open by default as it is today;
     - "Highlighted in the editor: aws_route_table.private, lines 69–72" (today's code pointer), or today's "no block to highlight" sentence.
   - **Not reached:** a hollow grey dot, the check name, and "Not reached" in small print. A dashed line runs from the stop down through these steps.
   - **Arrived trip:** every step green, then a final green "Arrived" mark with the sentence "Every check on the way allows it."
5. **Below the line.** "Think of it like…", collapsible and closed, as today.

The gate panel (a clicked turnstile or fence) and the empty state ("Pick a connection") are unchanged.

### Accessibility

- **Order.** The line is an ordered list (`<ol>`), so screen readers announce the order.
- **Words, not just marks.** Each step's state is in its text: ✓/✕ carry visually hidden words ("Passed", "Stopped here"), and unreached steps say "Not reached". Colour is never the only signal.
- **Contrast.** Card text is at least 4.5:1 on the card fill. Dots and lines are at least 3:1 on the panel surface.
- **Keyboard.** "How to fix it" is a native `<details>`, so it works from the keyboard. No motion is added.

### Home

- **Step 01's copy.** "Drop in a `main.tf` with your VPC, subnets, route tables, security groups and EC2 instances." becomes "Paste your Terraform: your VPC, subnets, route tables, security groups and EC2 instances." The second sentence, "Nothing leaves your browser.", stays.
- **Nothing else changes.**
- **When modules and file import ship (not now):**
  - the steps strip gains a fourth step about importing files and modules;
  - the hero lead becomes "Paste or import your Terraform…".
  - The steps strip must already lay out cleanly with four items on desktop and phone, so that change is copy only.

## Constraints

- **Inherited from the dark look:**
  - the role colours (`--stopped`, `--arrived`, `--surface`, `--line-strong`, `--text-*`), and the card tint `#2B1519` already used for blocked counts;
  - Outfit and JetBrains Mono;
  - Home runs no script.
- **Tests stay green and gain coverage** for the new structure: `cd web && npm test`, and `python -m pytest -q` from the repo root.
- **The wording rules from the last pass** apply: sentence case, AWS name first, analogy in brackets.

## Left to the builder

- Exact spacing, dot sizes and line weights within the mockup's look.
- How visually hidden state words are written. Reuse the existing `.sr-only` rule.
- Whether the four-step layout check is a CSS test or a screenshot check.
