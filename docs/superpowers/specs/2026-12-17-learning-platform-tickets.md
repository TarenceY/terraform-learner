# tfsandbox learning platform: roadmap and tickets

Date: 2026-12-17. Status: reviewed by the owner on 2026-12-17. Their answers are folded in below.

## Why

Another student's site, terraform-architect.com, offers a Terraform visualiser, courses, a debugging quiz and a drift tool. The goal is something as substantial, which is better where it matters most: **whether traffic actually gets through, and why not**. That site charges $15/month for gateways, route tables, security groups and NACLs, and only draws boxes. tfsandbox already gives a verdict per connection, names the rule that stops it, and does all this free and in the browser.

## Decisions so far (owner)

- **Audience:** students learning Terraform first. Many will also be studying for AWS certs, but not all.
- **Spine:** every lesson and challenge ends in a connection question ("does web reach db on 5432, and why not?"). Topics that don't affect traffic (state, plan/apply, drift) live in the kit, not on the site.
- **"Test out a Terraform environment" = option C:** the site stays a static, in-browser checker. A downloadable kit lets students run real Terraform against a fake AWS on their own machine.
- **Honesty rule (carried over):** the engine accepts only what it can work out exactly from the text. Anything else is refused, with the reason and the line. No invented metrics, such as cost, load or latency.
- **No AI chatbot on the site (owner, 2026-12-17):** it would need a server and an API key, and could teach something false. AI shows up as material instead: "fix the Terraform an AI wrote" challenges.
- **Modules (owner):** support several files in the site's editor (#18), not just in the kit.
- **`apply` in the kit (owner):** students run it themselves against the fake AWS (#28).
- **Publishing (owner):** the site can go public now (#30).

## Where things stand (checked 2026-12-17, `master` at 1d61cbd)

- **Web:** `npm test` passes 42/42. Two pages (Your Terraform, Examples) are built from `web/page.html` via `web/pages.mjs`.
- **Python:** 187 tests exist, but `.venv` lacks `python-hcl2` and `lark`, so 97 error or fail on import (#11).
- **Language:** `tfsandbox/hcl.py` refuses `count`, `for_each`, `dynamic`, `module`, `data`, `var.*`, `local.*` and function calls. Variables are tolerated only in cosmetic attributes.
- **Dangling references (suspected, not yet reproduced):** nothing in `tfsandbox/` checks that a referenced resource is declared, so a reference to `aws_subnet.private` when only `public` exists probably goes unreported and the trip stops at a misleading gate. #12 starts by proving this with a failing test.
- **Safety rule:** the CLI runs `terraform plan` only. `safety.py` blocks `apply` and `destroy` and strips real AWS credentials.

## Tracking

Each ticket below is a GitHub issue, linked from its heading. The issues are the source of truth for status and priority. This doc is the overview and the reasoning. Work that shipped before the tickets existed is added as closed issues labelled `shipped` (#3 to #10).

Tickets are **not** done in number order. Pick by priority, skipping anything still blocked.

| Label | Meaning |
|---|---|
| `priority: high` / `medium` / `low` | How much it matters right now. Pick high ones first. |
| `area: Terraform support` | Teach the checker to read more Terraform (variables, `count`, modules…). |
| `area: challenges` | Puzzles where students fix Terraform, graded by whether traffic gets through. |
| `area: lessons` | Step-by-step guided lessons on the map. |
| `area: run-it-locally kit` | A download to run real Terraform locally against a fake AWS. |
| `area: website` | Site-wide work: publishing, navigation, setup. |
| `effort: small` / `medium` / `large` | Under half a day / 1–2 days / 3+ days. |
| `needs design` | Decide how it should look and work before building it. |
| `shipped` | Finished before the ticket system existed. |

- **Blocked by:** only where a ticket truly can't start without another. GitHub shows these as "Blocked by" links on the issue.
- **Working a ticket:** name the branch after it (for example `12-undeclared-refs`) and put `Closes #12` in the pull request, so merging closes the issue.
- **New tickets:** open an issue with the "Ticket" template and give it a priority, an area and an effort label. Add a section here only if it changes the plan.

## Ticket format

Each ticket gives its **goal**, the **files it touches**, when it's **done**, its **effort** (small under half a day, medium 1–2 days, large 3+ days), what it's **blocked by**, and whether it **needs a design pass** before it's planned. Done always includes: existing tests still pass, and new behaviour has tests written first.

---

## Restore the Python test baseline ([#11](https://github.com/TarenceY/terraform-learner/issues/11)) · done

- **Goal:** `pytest` runs green in the project venv.
- **Touches:** no code. Run `pip install -e .` in the venv (`.venv\Scripts\pip` on Windows, `.venv/bin/pip` on Mac/Linux), plus a README line giving both forms and saying to re-run it after pulling.
- **Done when:** the full suite passes in `.venv`.
- **Status:** done (2026-12-18: 221 passed).
- **Effort:** small. **Blocked by:** nothing. **Design pass:** no.

## Area: Terraform support (`tfsandbox/hcl.py`)

Students learning Terraform meet these features in week one. Each ticket widens what the engine accepts **without guessing**.

### Clear error for references to undeclared resources ([#12](https://github.com/TarenceY/terraform-learner/issues/12)) · priority: high

- **Goal:** `aws_instance.app` pointing at an undeclared `aws_subnet.private` gets "aws_instance.app refers to aws_subnet.private, which isn't declared", with its line, instead of a misleading verdict.
- **Touches:** `hcl.py` (check every collected ref against declared addresses, including ignored-but-declared types); `web.py`; `web/src/types.ts` (a new error kind `"reference"`, or reuse `"unsupported"`, the builder's call); the panel's error rendering; tests.
- **Done when:** typo'd resource references are reported with their line; references to declared-but-not-drawn types (an S3 bucket) are not.
- **Effort:** small. **Blocked by:** nothing, start any time. **Design pass:** no.

### Variables with defaults, and string interpolation of known values ([#13](https://github.com/TarenceY/terraform-learner/issues/13)) · priority: high

- **Goal:** `variable "db_port" { default = 5432 }` and `from_port = var.db_port` work. So does `cidr_block = "10.0.${var.n}.0/24"` once every part is known.
- **Rules:**
  - **Allowed:** literal defaults (string, number, bool, list, map).
  - **Refused, naming the variable:** a variable with no default ("give it a default to see it here").
  - **Also refused:** a default that is itself an expression.
- **Touches:** `hcl.py` (collect `variable` blocks instead of skipping them; resolve `var.x` in `_convert_string` and `_resolve`); tests; one new example config.
- **Done when:** `three-tier` rewritten with a port variable gives identical verdicts; the refusal message names the variable and its line.
- **Effort:** medium. **Blocked by:** nothing, start any time. **Design pass:** no.

### `locals` ([#14](https://github.com/TarenceY/terraform-learner/issues/14)) · priority: medium

- **Goal:** `locals { web_port = 443 }` and `local.web_port` work. Locals may refer to variables, other locals and pure resource references.
- **Refused:** a local that uses a function, a cycle between locals, or a self-reference.
- **Touches:** `hcl.py`; tests.
- **Effort:** small to medium. **Blocked by:** #13. **Design pass:** no.

### `count` with a known number ([#15](https://github.com/TarenceY/terraform-learner/issues/15)) · priority: medium

- **Goal:** `count = 3` (or `count = var.web_count` with a default) expands into `aws_instance.web[0..2]`.
- **Must handle:**
  - `count.index` in values (e.g. in `cidr_block`);
  - references such as `aws_instance.web[0].id`;
  - splats such as `aws_subnet.app[*].id` in lists.
- **Refused:** a count that can't be worked out exactly.
- **Touches:**
  - `hcl.py`;
  - `scene.py` and the board/map labels, because addresses now contain `[0]`;
  - `resource_spans` (every copy shares the block's lines);
  - tests.
- **Done when:** a three-server `count` config shows three servers and their trips; the "Show the Terraform" dropdown points at the single block.
- **Effort:** large. **Blocked by:** #13. **Design pass:** yes. How copies are drawn and labelled, and what happens when `count` pushes trips past `MAX_CARS` (60).

### `for_each` over a known set or map ([#16](https://github.com/TarenceY/terraform-learner/issues/16)) · priority: low

- **Goal:** like #15, with `each.key` / `each.value` and addresses like `web["a"]`.
- **Effort:** medium. **Blocked by:** #15. **Design pass:** a short one, reusing #15's.

### A small set of exact functions ([#17](https://github.com/TarenceY/terraform-learner/issues/17)) · priority: low

- **Goal:** evaluate only functions that teaching configs commonly use and that have one exact answer: `cidrsubnet`, `length`, `concat`, `tolist`, `toset`, `lookup`, `format`. Every other function stays refused by name.
- **Effort:** medium. **Blocked by:** #13. **Design pass:** no (the list above is the scope).

### Local modules (multi-file) ([#18](https://github.com/TarenceY/terraform-learner/issues/18)) · priority: low

- **Goal:** `module "web" { source = "./modules/web" }` with the module's files present.
- **Owner decision:** modules are supported in the site's editor, so the editor gains several files (tabs). Registry modules stay refused, because they need the network.
- **Effort:** large. **Blocked by:** #13, #14. **Design pass:** yes.

## Area: challenges, graded by the engine

The feature that most clearly beats the other site: their puzzles check that the code was edited; these check that the traffic actually behaves.

### Challenge format and checker (Python) ([#19](https://github.com/TarenceY/terraform-learner/issues/19)) · priority: high

- **Goal:** a challenge has a title, a story, starter Terraform, a solution, hints, an explanation, and **goals** checked only through the engine:
  - `arrives` / `blocked` for a trip (`web → db:5432`), via `reach.between` / `reach.to_internet`;
  - optionally `blocked_at` (the gate that must stop it);
  - rule constraints, e.g. "no security group ingress open to 0.0.0.0/0 on port 22", via `rules.sg_rules`.

  The checker returns pass/fail per goal, with the engine's own reason.
- **Touches:** new `tfsandbox/challenge.py`; `web.py` (a `check(text, challenge_json)` entry); `web/build.mjs` (add the module to `PY_MODULES`); tests.
- **Done when:** a test proves that every challenge's starter fails at least one goal and its solution passes all of them. The test runs over the whole challenge folder, so content can't rot.
- **Effort:** medium. **Blocked by:** nothing, start any time. **Design pass:** a short one (the goal vocabulary).

### Challenges page ([#20](https://github.com/TarenceY/terraform-learner/issues/20)) · priority: high

- **Goal:** `challenges.html` from the shared template. It has:
  - a challenge list;
  - an editor seeded with the starter;
  - the metro map and board as today;
  - a goal checklist that ticks live as you type;
  - Hint, Reveal solution, and the explanation once solved.

  Progress is saved in the browser (localStorage). There are no accounts. A "Challenges" link goes in the header.
- **Touches:** `web/page.html`, `web/pages.mjs` (a third mode), `web/src/` (a challenge view), `web/build.mjs` (copy challenge files), web tests.
- **Effort:** medium to large. **Blocked by:** #19. **Design pass:** yes (a page sketch, like the metro spec's).

### First challenge pack: networking basics (8–10 challenges) ([#21](https://github.com/TarenceY/terraform-learner/issues/21)) · priority: high

- **Goal:** beginner to harder, each fixing one idea:
  1. missing route to the internet gateway;
  2. no internet gateway at all;
  3. a subnet not associated with the public route table;
  4. a security group with no egress;
  5. the security group source set to the wrong group;
  6. NACL reply ports (1024–65535);
  7. NACL rule-number shadowing;
  8. least privilege: open 5432 only from the app's security group;
  9. a private subnet reaching out via NAT.
- **Touches:** a `challenges/` content folder only.
- **Effort:** medium. **Blocked by:** #19. Content can be written alongside #20.

### "Fix the AI's Terraform" pack ([#22](https://github.com/TarenceY/terraform-learner/issues/22)) · priority: medium

- **Goal:** 5+ challenges whose starter is plausible, confident-looking AI-style Terraform with a subtle networking flaw. All are written by hand and labelled as such. The story frames the skill as "check what the AI gave you".
- **Effort:** small to medium. **Blocked by:** #19. Reads best once #13 and #15 land, since AI-written code uses variables and `count`.

### Terraform-language challenge pack ([#23](https://github.com/TarenceY/terraform-learner/issues/23)) · priority: low

- **Goal:** challenges that teach variables, locals and `count` through a connection goal, e.g. "three web servers, one can't reach the database: fix the `count`".
- **Effort:** small to medium. **Blocked by:** #13, #14, #15.

## Area: lessons on the map

### "What changed" after each edit ([#24](https://github.com/TarenceY/terraform-learner/issues/24)) · priority: medium

- **Goal:** after a redraw on any page, a short line says which trips flipped ("2 trips now stop, 1 now arrives"), with each flipped trip highlighted briefly on the board. The comparison is between the previous scene and the new one.
- **Touches:** `web/src/view.ts` / `main.ts` / `board.ts`; web tests.
- **Effort:** small to medium. **Blocked by:** nothing, start any time. **Design pass:** no.

### Lesson format and player ([#25](https://github.com/TarenceY/terraform-learner/issues/25)) · priority: medium

- **Goal:** a lesson is a sequence of steps. Each step has:
  - short text;
  - the code for that step, shown as a change from the previous step;
  - what to look at (highlight a trip or station);
  - optionally a mini-goal using the #19 checker ("now make this trip arrive").

  The page is `learn.html`, with next and back, and replay showing #24's "what changed" between steps. Progress is stored in localStorage.
- **Effort:** large. **Blocked by:** #19, #24. **Design pass:** yes.

### First course: "Terraform through traffic" ([#26](https://github.com/TarenceY/terraform-learner/issues/26)) · priority: medium

- **Goal:** about 6 lessons:
  1. resources and references;
  2. VPC, subnet and route;
  3. security groups (stateful);
  4. NACLs (stateless, and the reply ports);
  5. variables;
  6. `count`.

  Lessons 5–6 wait for #13 and #15. Each lesson can carry an optional "AWS cert note" pointing out the related exam topic.
- **Effort:** medium. **Blocked by:** #25.

## Area: run-it-locally kit (option C)

### Spike: can a fake AWS take a real `terraform apply`? ([#27](https://github.com/TarenceY/terraform-learner/issues/27)) · priority: medium

- **Goal:** prove, or disprove, that Moto in server mode (`pip install "moto[server]"`, `moto_server`) accepts `init` / `plan` / `apply` / `destroy` from the Terraform AWS provider for every resource type the engine supports, using `examples/three-tier`.
- **Fallbacks, in order:** Floci, LocalEmu, a pinned LocalStack Community 4.12 image. Web sources say LocalStack's current image needs an account since March 2026, which would rule it out as the default. This is unconfirmed, and the spike should check it.
- **Done when:** a short written result: works / gaps / chosen tool.
- **Effort:** small to medium. **Blocked by:** nothing, start any time.

### The kit ([#28](https://github.com/TarenceY/terraform-learner/issues/28)) · priority: low

- **Goal:** a `kit/` folder that students download. It contains:
  - a provider override file pointing the AWS provider at the fake (fake credentials, custom endpoints);
  - start scripts for PowerShell and bash;
  - a walkthrough: `init` → `plan` → `apply` → `terraform state list` → change a rule → `plan` again and read the diff → `tfsandbox check` on the same folder → `destroy`.
- **Owner decision (confirmed 2026-12-17):** **students run `apply` themselves, against the fake.** tfsandbox's own CLI stays plan-only and `safety.py` is unchanged, which keeps the existing "never apply" constraint true.
- **Effort:** medium. **Blocked by:** #27.

### "Run it for real" page ([#29](https://github.com/TarenceY/terraform-learner/issues/29)) · priority: low

- **Goal:** a page from the shared template explaining the kit, with a zip that `web/build.mjs` builds.
- **Effort:** small. **Blocked by:** #28.

## Area: website

### Publish the site ([#30](https://github.com/TarenceY/terraform-learner/issues/30)) · priority: high

- **Goal:** `web/dist` deployed to GitHub Pages on each push to `master`, via a GitHub Actions workflow.
- **Owner decision:** go public now.
- **Effort:** small. **Blocked by:** nothing, start any time.

### Header navigation for four sections ([#31](https://github.com/TarenceY/terraform-learner/issues/31)) · priority: medium

- **Goal:** the header grows from two links to Explore | Challenges | Learn | Run it for real. Each section's ticket (#20, #25, #29) adds its own link when it lands. The template stays the single source (`pages.mjs`).
- **Effort:** small. **Blocked by:** nothing, start any time.

---

## Priorities and blockers

| Priority | Ready now | Blocked |
|---|---|---|
| High | #30 publish the site, #12 undeclared references, #13 variables, #19 challenge checker | #20 challenges page (by #19), #21 first challenge pack (by #19) |
| Medium | #24 "what changed", #31 header navigation, #27 fake-AWS spike | #14 `locals`, #15 `count` (by #13); #22 AI pack (by #19); #25 lesson player (by #19, #24); #26 first course (by #25) |
| Low | — | #16 `for_each` (by #15); #17 functions (by #13); #18 modules (by #13, #14); #23 language pack (by #13–#15); #28 kit (by #27); #29 kit page (by #28) |

Tickets that are ready can run in parallel, each in its own git worktree. Watch for overlap in two places: `tfsandbox/web.py` (Terraform support and challenges both touch it; merge one at a time) and `web/page.html` / `web/pages.mjs` (challenges, lessons and the kit page all add a page).

## Not in scope

Accounts and sign-in, cost estimates, Azure, drift, an AI chatbot, server-side Terraform runs, and a phone layout.
