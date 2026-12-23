# CLAUDE.md

Read this first in every chat, local or cloud. It says what we're building
now, in what order, and the rules every chat follows.

## What this is

- **CloudVane** (`web/`): a static site. You paste or import AWS Terraform,
  and it draws the network as a small town and shows, connection by
  connection, where traffic stops and which line of code stops it. The
  Python engine runs in the browser through Pyodide. Nothing is sent
  anywhere.
- **tfsandbox** (`tfsandbox/`): the Python engine, plus the original CLI
  that runs a real `terraform plan`. The package and the CLI keep this
  name. Visitors never see it.
- GitHub: `TarenceY/terraform-learner`. The main branch is `master`.

## The goal right now (set 2026-12-22)

**Make CloudVane usable by friends who have never seen Terraform. Then
share it.** It works today for someone who already has Terraform to paste.
It doesn't yet walk a complete beginner in.

**Finish line:** a friend who knows nothing can go from the home page,
through the first lesson, and solve one challenge without asking the owner
anything. Until then, **don't publish the site (#30)** unless the owner
asks.

## Priorities

GitHub issues are the source of truth for status. The overview and the
reasoning are in
`docs/superpowers/specs/2026-12-17-learning-platform-tickets.md`, but its
"Where things stand" section is out of date.

**Lane A, the learning layer (first):**
1. #24 "What changed" after each edit. Small, and nothing blocks it.
2. One lesson and one challenge on a single Learn page: thin versions of #19,
   #25, #20 and #26. Design:
   `docs/superpowers/specs/2026-12-23-first-lesson-design.md`.
3. #63 Watch one friend use it. What trips them up decides what comes next.
4. Then the rest: more lessons (#26), the challenges page (#20) and first
   challenge pack (#21), and whatever is left of #19 and #25.
5. #22 "Fix the AI's Terraform" pack.

**Lane B, Terraform support (second):** follow the order in issue #52
(#46 drawing a network with no servers is next). Friends won't bring their own Terraform, so
this lane matters less until the share. Keep it running only when Lane A
isn't blocked on it.

**Parked:** the run-it-locally kit (#27–#29), and publishing (#30) until
the finish line.

## How chats work together

**Starting, naming and ending chats** (so the sidebar stays short):

- **Name the chat after its issue:** `24 · What changed`. The owner's one
  planning chat is `00 · Planning`: priorities, tickets and questions go
  there, and it builds nothing.
- **At most three chats open:** `00 · Planning`, one Lane A, one Lane B.
- **Stay in one chat from design to merge.** Don't open another for the
  plan, the build or the fixes. If it gets long, use `/compact`.
- **Don't start another chat yourself** unless the owner asks. That's what
  makes nested chats. Put follow-up work in a GitHub issue instead.
- **Pick local or cloud at the start.** If a chat does move, push its
  branch first, then archive the old copy so there aren't two.
- **End it when its pull request merges.** Check that nothing is unpushed,
  put anything left over in an issue, then tell the owner it's ready to
  archive.

**While you work:**

- **One chat, one issue, one branch.** Name the branch after the issue
  (`24-what-changed`). Open a pull request with `Closes #24` in its
  description. Claude never merges; the owner does.
- **Start from the latest `master`.** Fetch first. Work in your own git
  worktree, never in another chat's.
- **Two lanes, two sets of files.** Two chats can run at once only if they
  touch different files:
  - Lane B owns `tfsandbox/hcl.py`, `expr.py`, `project.py`, `unfold.py`
    and `routes.py`.
  - Lane A owns new lesson and challenge files, `web/page.html`,
    `web/pages.mjs` and most of `web/src/`.
  - Both touch `tfsandbox/web.py` and `web/build.mjs`. Merge one pull
    request, then rebase the other.
- **Design, plan, build.** For anything bigger than a small fix:
  - write a design in `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`
    and get the owner's OK;
  - then write a plan in `docs/superpowers/plans/YYYY-MM-DD-<topic>.md`;
  - then build it test-first.
- **When you finish,** tick the issue's box in #52 (Lane B) or say in the
  pull request which Lane A step is done. If the order in this file
  changes, update this file in the same pull request.
- **Commit messages** start with the area: `Engine: …`, `Page: …`,
  `Design: …`, `Plan: …`, `Corpus: …`. Say what changed, not how.

## Rules that never bend

- **Exact or refused.** The engine accepts only what it can work out
  exactly from the text. Everything else is refused, naming the construct,
  the file and the line. Never guess a value.
- **No invented numbers.** No cost, load, latency or other metric that a
  static read of the config can't give.
- **Never deploy anything.** The CLI runs `terraform plan` only. Don't
  loosen `tfsandbox/safety.py`, and never run `apply` or `destroy`.
- **The site stays static.** It has no server, no accounts and no AI
  chatbot. AI appears only as "fix the AI's Terraform" challenges.
  Progress is kept in the browser (localStorage).
- **Tests are the spec.** Engine tests assert the outcome and the blocking
  gate, never the wording of the reason.

## Words visitors see

`web/test/copy.test.mjs` enforces part of this:

- **AWS term first, analogy in brackets:** "Security group (turnstile)",
  "Network ACL (fence)", "Public subnet (neighbourhood with a road out)".
  The full list is in the README.
- **Sentence case**, a real ellipsis (…) rather than three dots, and no
  " -- ".
- **Plain, short sentences,** with contractions. Never "tfsandbox" in
  visitor text.
- **The owner is still learning AWS.** When you explain a gate, say what
  AWS does in plain terms.

## Commands

Python (3.11+), from the repo root:

```bash
python -m venv .venv
.venv/Scripts/pip install -e .      # Mac/Linux: .venv/bin/pip
.venv/Scripts/python -m pytest -q
```

After every pull, re-run `pip install -e .`. If tests fail with
`No module named 'hcl2'`, it was skipped.

Beginner corpus: `UPDATE_CORPUS=1 python -m pytest tests/test_corpus.py`
rewrites `tests/corpus/SCORE.md`. `passing.txt` is a ratchet: a snippet that
goes through must keep going through.

Web (Node 20.19+ or 22.13+), in `web/`:

```bash
npm install
npm run build        # into web/dist
npm test             # builds, then runs every test in web/test
python -m http.server 8000 -d dist
```

## Gotchas

- **A new Python module needs adding to `PY_MODULES` in `web/build.mjs`.**
  Otherwise it never reaches the browser.
- **`tfsandbox/settings.py` is generated.** It lists every setting the AWS
  provider takes, so a misspelt one can be refused. If a real setting is
  refused, or you start drawing a new resource type, refresh it with
  `tools/aws_settings.py`. Don't edit it by hand.
- **The first page load takes several seconds,** while Pyodide and the HCL
  parser download. Don't mistake that for a hang.
- **Real Terraform is slow on the owner's PC.** One `plan` takes about 18
  seconds, because the 686 MB AWS provider is scanned. Prefer the saved
  plan files in `tests/fixtures/`.
- **Examples** live in `examples/<name>/`, one folder each. A new one also
  needs adding to `EXAMPLES` in `web/src/sources.ts`, which sets the order
  and is what the build copies.
