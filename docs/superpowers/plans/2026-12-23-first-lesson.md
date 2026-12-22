# First Lesson and Challenge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A friend with no Terraform goes from Home through a five-step lesson and one challenge on a new Learn page.

**Architecture:** Python checks goals (`tfsandbox/challenge.py`) in the same engine run that draws the map. The lesson is content files under `lessons/first-lesson/`. The Learn page is a third page built from `web/page.html`; `lesson.ts` holds its state (pure), `lessonPane.ts` draws it, and `main.ts` only wires them up.

**Tech Stack:** Python 3.11+, pytest, TypeScript, node:test, jsdom, CodeMirror 6, Pyodide.

**Spec:** `docs/superpowers/specs/2026-12-23-first-lesson-design.md`

**Before starting:** #24 ("What changed") is merged and this branch is rebased on it. It lives in the shared page code, so Learn gets it with no extra work. Line numbers below are from `6ad9d5d`; find functions by name.

## Global Constraints

- Goals are decided by the Python engine only. TypeScript never decides one.
- The engine stays exact or refused. No change to `hcl.py`, `expr.py`, `project.py`, `unfold.py`, `routes.py` or `safety.py`.
- Lesson progress uses localStorage key `cloudvane-learn` only. It never reads or writes `cloudvane-project` or `tfsandbox-draft`.
- Visitor text: AWS term first with the analogy in brackets, sentence case, `…` not three dots, no ` -- `, never "tfsandbox".
- Lesson `.tf` files have no provider block, no fake keys and no developer notes.
- No new dependencies. Commit messages start with `Engine:`, `Page:` or `Design:`.
- Run Python tests with the venv's `python -m pytest -q`, web tests with `npm test` in `web/`.

## Review Focus

1. **Deleting a server a goal names** ("web stays blocked" with no web): not met, with a note, never an internal error. Tasks 1 and 2.
2. **A route that isn't 0.0.0.0/0** (`8.8.8.0/24` to the gateway): step 4 isn't met. Task 1.
3. **Saved progress that doesn't fit the lesson** (bad JSON, unknown step, step out of range): start fresh, don't crash. Task 4.
4. **A correct answer written another way** (`aws_route`, `aws_vpc_security_group_ingress_rule`): accepted. Tasks 1 and 2.
5. **The engine fails to load** (offline): text, hints, Show me and Next still work. Task 4 (`showMe` unlocks without results).

---

### Task 1: Check goals in the engine

**Files:**
- Create: `tfsandbox/challenge.py`, `tests/test_challenge.py`
- Modify: `tfsandbox/web.py` (`run`), `tfsandbox/scene.py` (`build_scene`), `web/build.mjs` (`PY_MODULES`: add `"challenge"` before `"web"`), `tests/test_web.py`

**Interfaces:**
- Consumes: `reach.to_internet`, `reach.between`, `gates.gate_default_route(model, rt) -> (Gate, dict | None)`, `gates.default_route_target(model, rt) -> str | None`, `Model.referrers`.
- Produces:
  - `check_goals(model: Model, goals: list[dict]) -> list[dict]`, each `{"met": bool, "note": str | None}`, in goal order.
  - `goal_probes(goals: list[dict]) -> list[dict]`: `{"source", "destination", "port"}` for each `trip` goal.
  - `web.run(files_json, extra_probes_json="[]", goals_json="[]")`. On success the JSON gains `"goals": [...]` only when goals were given.
- Goal shapes (each also carries a display `text`, which the checker ignores):
  - `{"kind": "trip", "source", "destination", "port", "want": "arrives" | "blocked"}`; destination may be `"internet"`.
  - `{"kind": "has_gateway", "vpc": "aws_vpc.town"}`
  - `{"kind": "has_route", "vpc": "aws_vpc.town"}`

- [ ] **Step 1: Write failing tests in `tests/test_challenge.py`**

Build models with `model_from_files({"main.tf": text}).model`. Use a small network: `aws_vpc.town`, `aws_subnet.public`, `aws_security_group.web` (all egress), `aws_instance.web`; add the gateway, route table and association as separate snippets.

```python
GOALS = [
    {"kind": "has_gateway", "vpc": "aws_vpc.town"},
    {"kind": "has_route", "vpc": "aws_vpc.town"},
    {"kind": "trip", "source": "aws_instance.web", "destination": "internet", "port": 443, "want": "arrives"},
]

@pytest.mark.parametrize("text, met", [
    (START, [False, False, False]),
    (START + GATE, [True, False, False]),
    (START + GATE_WITHOUT_VPC_ID, [False, False, False]),
    (START + GATE + TABLE, [True, True, False]),
    (START + GATE + TABLE_VIA_AWS_ROUTE, [True, True, False]),
    (START + GATE + TABLE_WITHOUT_ROUTE, [True, False, False]),
    (START + GATE + TABLE.replace("0.0.0.0/0", "8.8.8.0/24"), [True, False, False]),
    (START + GATE + TABLE + LINK, [True, True, True]),
])
def test_goals(text, met):
    assert [g["met"] for g in check_goals(model(text), GOALS)] == met

@pytest.mark.parametrize("want", ["arrives", "blocked"])
def test_a_missing_server_is_never_met(want):
    goal = {"kind": "trip", "source": "aws_instance.gone", "destination": "internet", "port": 443, "want": want}
    assert check_goals(model(START), [goal]) == [{"met": False, "note": "There's no server called gone any more."}]

def test_an_unknown_goal_kind_is_an_error():
    with pytest.raises(ValueError):
        check_goals(model(START), [{"kind": "nope"}])
```

- [ ] **Step 2: Write failing tests in `tests/test_web.py`**

```python
def test_run_checks_goals():
    goal = {"kind": "trip", "source": "aws_instance.web", "destination": "aws_instance.db", "port": 5432, "want": "blocked"}
    out = json.loads(run(json.dumps({"main.tf": three_tier_text}), "[]", json.dumps([goal])))
    assert out["goals"] == [{"met": True, "note": None}]
    assert out["scene"]["cars"][0]["id"] == "aws_instance.web>aws_instance.db:5432"

def test_run_without_goals_has_no_goals_key():
    assert "goals" not in json.loads(run_text(three_tier_text))

def test_a_probe_for_a_deleted_server_is_skipped():
    probe = json.dumps([{"source": "aws_instance.gone", "destination": "internet", "port": 443}])
    out = json.loads(run_text(three_tier_text, probe))
    assert out["ok"] and all(c["source"] != "aws_instance.gone" for c in out["scene"]["cars"])
```

- [ ] **Step 3: Run both files.** Expected: FAIL (`No module named 'tfsandbox.challenge'`, and an `internal` error for the deleted server).

- [ ] **Step 4: Implement**
  - `has_gateway`: an `aws_internet_gateway` refers to the VPC via `vpc_id`.
  - `has_route`: a route table in that VPC passes `gate_default_route` **and** its `default_route_target` is one of those gateways. `default_route_target` alone falls back to any reference, so it accepts `8.8.8.0/24`.
  - `web.run` passes `goal_probes(goals) + extra_probes` to `build_scene`, so a goal's connection is always in the table.
  - `build_scene` skips an extra probe whose source or destination (unless `"internet"`) isn't in the model. This also fixes the same error on Your Terraform after "Add a connection".

- [ ] **Step 5: Run the whole Python suite.** Expected: PASS.
- [ ] **Step 6: Commit** `Engine: check lesson goals, and skip connections to deleted servers`

---

### Task 2: The lesson and challenge content

**Files:**
- Create: `lessons/first-lesson/lesson.json`, `start.tf`, `3-gate.tf`, `4-signs.tf`, `5-link.tf`, `challenge.tf`, `challenge-solved.tf`
- Create: `tests/test_lessons.py`
- Modify: `web/build.mjs` (copy `lessons/` to `dist/lessons/`), `web/test/copy.test.mjs`

**Interfaces:**
- Consumes: goal shapes and `check_goals` from Task 1.
- Produces: `lesson.json`:

```ts
{ title: string, steps: {
    id: string, title: string, text: string[],   // one string per paragraph
    goals: Goal[],                                // Task 1's shapes plus text: string
    start?: string,                               // file that begins a new piece of code
    select?: string,                              // connection to select on arrival
    hint?: string, solution?: string,             // solution is a file name
    done?: string }[] }                           // shown once every goal is met
```

- [ ] **Step 1: Write failing tests in `tests/test_lessons.py`**, over every folder in `lessons/`:
  - `test_starter_fails_and_solution_passes`: for each step with goals, the code before it (its own `start`, else the previous step's `solution`, else the last `start`) misses at least one goal, and its `solution` meets all of them. Both are read by the engine without a refusal.
  - `test_steps_with_goals_can_be_unstuck`: each has a non-empty `hint` and `solution`.
  - `test_code_is_clean`: no lesson `.tf` contains `provider`, `access_key`, `between(` or ` -- `.
  - `test_challenge_answers`: put each ingress rule into `aws_security_group.db_sg` in `challenge.tf` and compare both goals:

```python
ANSWERS = {
    "security_groups = [aws_security_group.app_sg.id]": (5432, [True, True]),
    'cidr_blocks = ["10.0.2.0/24"]': (5432, [True, True]),
    'cidr_blocks = ["10.0.0.0/16"]': (5432, [True, False]),
    'cidr_blocks = ["0.0.0.0/0"]': (5432, [True, False]),
    "security_groups = [aws_security_group.web_sg.id]": (5432, [False, False]),
}
# plus: app_sg on port 3306 -> [False, True]; challenge.tf unchanged -> [False, True]
# plus: aws_vpc_security_group_ingress_rule naming app_sg on 5432 -> [True, True]
```

  - `test_deleting_a_server_never_solves_it`: from `challenge-solved.tf`, rename each of `web`, `app`, `db` in its `resource "aws_instance"` line; the goals are never all met and `web.run` never returns kind `internal`.

- [ ] **Step 2: Run.** Expected: FAIL, no lessons found (assert the folder list isn't empty).

- [ ] **Step 3: Write the Terraform.** `start.tf` exactly:

```hcl
# The town: a private network of your own
resource "aws_vpc" "town" {
  cidr_block = "10.0.0.0/16"
}

# A neighbourhood inside the town
resource "aws_subnet" "public" {
  vpc_id     = aws_vpc.town.id
  cidr_block = "10.0.1.0/24"
}

# The turnstile on the server's door: anything may leave, nothing may come in
resource "aws_security_group" "web" {
  vpc_id = aws_vpc.town.id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# The server
resource "aws_instance" "web" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.web.id]

  tags = { Name = "web" }
}
```

Each later file is the one before plus one commented block: `3-gate.tf` adds `aws_internet_gateway.gate`; `4-signs.tf` adds `aws_route_table.public` with an inline 0.0.0.0/0 route to `aws_internet_gateway.gate.id`; `5-link.tf` adds `aws_route_table_association.public`.

`challenge.tf` is `examples/three-tier/main.tf` from `resource "aws_vpc"` on, with the ingress block of `db_sg` removed and all comments replaced by one short plain comment per resource. `challenge-solved.tf` adds to `db_sg` an ingress on tcp 5432 from `aws_security_group.app_sg.id`.

- [ ] **Step 4: Write `lesson.json`** with title "Get your server online" and this copy. Hints show the block to type, because the friend has never seen one.

| id | Title | Text (paragraphs split by ¶) |
|---|---|---|
| `meet` | Meet the town | This is Terraform: a text file that describes what you want in AWS. Each block starting with `resource` describes one thing. ¶ This file has four: a VPC (town), a subnet (neighbourhood), a security group (turnstile) and an EC2 instance (building), which is a server. ¶ Find each one on the map. Nothing here is real, so you can't break anything. |
| `blocked` | Why can't it get out? | Your server wants to reach the internet on port 443, the port websites use. The ✕ shows where it stops. ¶ AWS checks a connection one step at a time and stops at the first "no". The checks are listed next to the map. ¶ This one stops at the route table (road signs): nothing tells traffic how to leave town. You'll fix that in three small steps. |
| `gate` | Build the town gate | A VPC is closed until you add an internet gateway (town gate). Add one at the end of the code. ¶ `vpc_id` says which VPC it belongs to. |
| `signs` | Put up road signs | You have a gate, but the connection is still blocked. Nothing sends traffic to it yet. ¶ Add a route table (road signs) with one route. `0.0.0.0/0` means "anywhere on the internet", and `gateway_id` points at your gate. |
| `link` | Link them | It's still blocked. The road signs exist, but no neighbourhood uses them. ¶ Add an association. It links your subnet to your route table. |
| `challenge` | Challenge: let the app in, keep the web out | This town has three servers. The app needs the database on port 5432, but the database lets nobody in. ¶ Let the app in. The web server must stay blocked: it faces the internet, so it should never reach the database directly. ¶ Change `aws_security_group.db_sg`. |

  - `meet`: `start: "start.tf"`. `blocked`: `select: "aws_instance.web>internet:443"`. `challenge`: `start: "challenge.tf"`.
  - Goal text: `gate` "The VPC has an internet gateway"; `signs` "A route sends 0.0.0.0/0 to the gateway"; `link` "web → internet : 443 arrives"; `challenge` "app → db : 5432 arrives" and "web → db : 5432 stays blocked".
  - Hints for `gate`, `signs`, `link`: "Type this at the end of the code:" then the block. Hint for `challenge`: "Add an `ingress` block to `db_sg`. In `app_sg`, look at how the app lets the web server in, and do the same for the database."
  - `done`: `gate` "The gate is there. The connection is still blocked, and that's expected: next, the road signs." `signs` "The road signs are up. One link is missing." `link` "Your server is online. A subnet with a route to an internet gateway is what AWS calls a public subnet." `challenge` "Solved. You let in the app's security group and nobody else. web → db is still blocked, and that's the design working: not every ✕ is a mistake."

- [ ] **Step 5: Copy `lessons/` in the build,** and check every string in `lesson.json` with `problems()` and `INTERNAL` in `copy.test.mjs`.
- [ ] **Step 6: Run both suites.** Expected: PASS.
- [ ] **Step 7: Commit** `Page: the first lesson and challenge, checked by the engine`

---

### Task 3: Move the map drawing out of main.ts

No change in behaviour. This is its own commit so it can be reviewed alone.

**Files:**
- Create: `web/src/stage.ts`
- Modify: `web/src/main.ts`

**Interfaces:**
- Produces:

```ts
export interface StageHost {
  scene(): Scene | null;
  view(): View;
  setView(view: View): void;
  hovered(): string | null;
  setHovered(id: string | null): void;
  networkName(): string | null;  // exampleName today; part of networkKey
  stopPicked(): void;            // main sets revealPending
  redraw(): void;                // main's draw()
}
export interface Stage {
  drawMap(): void;
  clear(): void;                 // no scene: empty svg, no room
  busy(): boolean;               // a train is running (stopTrain !== null)
  drawnRoute(): string | null;
  fitNext(): void;
  escape(): void;                // sets leaving, drops the pending story
}
export function createStage(host: StageHost): Stage;
```

- [ ] **Step 1: Move these from `main.ts` unchanged,** apart from reading shared state through `host`: `trackBuild`, `finishBuild`, `drawMap`, `scheduleGates`, `dropBarrier`, `afterRun`, `typing`, `showHint`, `enterRoom`, `drawRoom`, `leave`, `backOut`, `frame`, `setMapMode`; the state and constants only they use; and the wiring in `init` for 3D/2D, zoom, Fit, Replay and `finishBuild`. `main.ts` keeps the project, editor, engine, panel, table and Escape's `pressEscape`.
- [ ] **Step 2: Run `npm test`.** Expected: PASS with no test edited.
- [ ] **Step 3: Check by hand** on Examples (three-tier) and Your Terraform: pick web → db (it zooms into the room), Back, Escape twice, Replay, 3D/2D, zoom, Fit; type while a train runs; hover a row while one runs; repeat with reduced motion on. No console errors, and the same behaviour as `master`.
- [ ] **Step 4: Commit** `Page: move the map drawing into its own module`

---

### Task 4: Lesson state

**Files:**
- Create: `web/src/lesson.ts`, `web/test/lesson.test.mjs`
- Modify: `web/src/types.ts`, `web/src/engine.ts`

**Interfaces:**
- `types.ts`: `Goal` (`kind`, `text`, and optional fields for each shape); `GoalResult { met: boolean; note: string | null }`; the success branch of `EngineResult` gains `goals?: GoalResult[]`.
- `engine.ts`: `run(project, extraProbes?, goals?: Goal[])`, passed as the third JSON argument.
- `lesson.ts`, all pure; every change returns a new `Progress`:

```ts
export const LEARN_KEY = "cloudvane-learn";
export interface Step { id: string; title: string; text: string[]; goals: Goal[]; start?: string; select?: string; hint?: string; solution?: string; done?: string }
export interface Lesson { title: string; steps: Step[] }  // start and solution hold file contents here
export interface Progress { step: number; code: Record<string, string>; entered: string; passed: string[] }
export async function loadLesson(getText: (path: string) => Promise<string>): Promise<Lesson>;
export function newProgress(lesson: Lesson): Progress;
export function loadProgress(storage: Pick<Storage, "getItem"> | null, lesson: Lesson): Progress;
export function saveProgress(storage: Pick<Storage, "setItem"> | null, p: Progress): void;
export function codeOf(lesson: Lesson, p: Progress): string;
export function edit(lesson: Lesson, p: Progress, text: string): Progress;
export function record(lesson: Lesson, p: Progress, results: GoalResult[] | null): Progress;  // null: the code can't be read
export function canGoNext(lesson: Lesson, p: Progress): boolean;
export function go(lesson: Lesson, p: Progress, by: 1 | -1): Progress;
export function wouldLoseEdits(lesson: Lesson, p: Progress): boolean;
export function showMe(lesson: Lesson, p: Progress): Progress;
export function startAgain(lesson: Lesson, p: Progress): Progress;
export function stepLabel(lesson: Lesson, p: Progress): string;
```

`code` is keyed by the id of the step whose `start` began that code (`meet`, `challenge`), so going back from the challenge finds the lesson's code untouched. `entered` is the code when the step opened. `passed` holds step ids and is sticky.

- [ ] **Step 1: Write failing tests** with a small three-step lesson: `a` (start, no goals), `b` (goal, solution), `c` (own start, goal, solution).
  - `canGoNext`: true on `a`; false on `b`; true after `record(..., [{ met: true, note: null }])`; stays true after `record(..., null)`; false on the last step.
  - `record` with one goal unmet out of two doesn't pass the step.
  - `edit` then `go(1)` keeps the text when the next step has no `start`. `go(1)` into `c` shows its own start. `go(-1)` from `c` shows `b`'s edited code.
  - `go` past either end returns the same step.
  - `wouldLoseEdits`: false on arrival, true after an edit, false when the code already equals the solution.
  - `showMe` sets the code to the solution and `canGoNext` is true with no engine result.
  - `startAgain` on `b` returns to `a` with its start code and keeps `c`'s code and pass. On `c` it resets only `c`.
  - `stepLabel`: "Step 2 of 2" on `b`, "Challenge" on `c` (steps before the second `start` are counted).
  - Saved and loaded progress is equal. `loadProgress` returns `newProgress` for: null storage, a throwing `getItem`, bad JSON, `step: 99`, a missing `code` entry, a non-string code.
  - `saveProgress` writes only `LEARN_KEY`, and a throwing `setItem` is ignored.
  - `loadLesson` replaces `start` and `solution` file names with contents.
- [ ] **Step 2: Run.** Expected: FAIL, module missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** `Page: lesson steps, progress and unlocking`

---

### Task 5: The Learn page

**Files:**
- Create: `web/src/lessonPane.ts`, `web/test/lessonPane.test.mjs`
- Modify: `web/src/main.ts`, `web/src/sources.ts` (`Page` gains `"learn"`), `web/page.html` (`{{LESSON}}` as the first child of `section.editor`), `web/pages.mjs`, `web/build.mjs`, `web/style.css`, `web/test/pages.test.mjs`

**Interfaces:**
- Consumes: Task 4's functions; `Stage` from Task 3.
- Produces:

```ts
export interface PaneHandlers { next(): void; back(): void; showMe(): void; startAgain(): void }
export function renderStep(root: HTMLElement, lesson: Lesson, p: Progress, on: PaneHandlers): void;
export function renderGoals(root: HTMLElement, lesson: Lesson, p: Progress, results: GoalResult[] | null): void;
```

- [ ] **Step 1: Write failing tests**
  - `lessonPane.test.mjs` (jsdom): a step shows its label, an `h2` title and its paragraphs, with `` `code` `` drawn as `<code>` and everything else as text (a `<b>` in the copy is not parsed). The hint is a closed `<details>`; a line break in it is kept. No Hint or Show me on a step without them. Back is disabled on the first step. The last step has no Next, and once solved links to `explore.html` ("Try your own Terraform") and `examples.html`.
  - `renderGoals`: a met goal shows ✓ and "Done", an unmet one ○ and "Not yet", so colour isn't the only sign. A `note` is shown. `null` results show every goal as not yet. It enables Next and shows `done`, and doesn't close an open hint. The goal list has `aria-live="polite"`.
  - `pages.test.mjs`: `learn.html` has `data-page="learn"`, title "Learn · CloudVane: see where your traffic stops", `#lesson`, and no picker, starting card or import. The other pages have no `#lesson`. Nav on every page is Home, Learn, Examples, Your Terraform.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement the pane and page.** On a step change, focus moves to the `h2` (`tabindex="-1"`), but not on first load.
- [ ] **Step 4: Wire `main.ts`** for `page === "learn"`:
  - Load `lessons/first-lesson/` through `versioned()`, then progress from localStorage. If the lesson can't be fetched, the banner says "Couldn't load the lesson: …".
  - The project is `{ "main.tf": codeOf(...) }`. The editor is read-only on steps with no goals. The file bar is read-only (no delete ✕).
  - Editing saves progress and never calls `saveProject`.
  - `runNow` passes the step's goals, then calls `record` with `result.goals ?? null` and `renderGoals`.
  - Changing step, Show me and Start again set the code, clear added connections, run at once and save. A new `start` also fits the map. `select` picks that connection once the scene exists.
  - Show me asks first when `wouldLoseEdits`: "Replace your code with the answer?" Start again always asks: "Start again? Your code here goes back to the beginning."
- [ ] **Step 5: Style it.** On Learn the left column is `minmax(320px, 400px)`, the lesson scrolls inside at most half its height, and `#toggle-code` is hidden (it would hide the lesson too). At 1100px and below the lesson isn't height-limited and the order is text, code, map, reason. The header wraps at 600px and below, on every page.
- [ ] **Step 6: Run `npm test`.** Expected: PASS.
- [ ] **Step 7: Commit** `Page: Learn, with the first lesson and challenge`

---

### Task 6: Send beginners there, and check the whole path

**Files:**
- Modify: `web/home.html`, `web/style.css`, `web/test/pages.test.mjs`, `README.md`

- [ ] **Step 1: Change the Home tests first.** The hero has `<a class="button primary" href="learn.html">Start the first lesson</a>` then `<a class="button" href="explore.html">Open the explorer</a>`. The header button is also "Start the first lesson". The three-tier link moves to the picture's caption: `<a href="examples.html#three-tier">The three-tier example</a>, drawn by CloudVane.` The closing band is unchanged.
- [ ] **Step 2: Run.** Expected: FAIL. Change `home.html`, run again. Expected: PASS.
- [ ] **Step 3: Update the README:** a Learn paragraph beside Examples and Your Terraform, the header's four links, and how to add a lesson folder.
- [ ] **Step 4: Check by hand** in a browser at desktop width and at 375px, from Home:
  - Finish the lesson by typing each hint, then the challenge. Next unlocks only when it should.
  - In the challenge, `0.0.0.0/0` leaves "stays blocked" unmet; deleting web shows the note and no internal error.
  - Reload mid-lesson: same step and code. Back from the challenge: the lesson's code is still there.
  - Put a draft in Your Terraform first; it's unchanged at the end.
  - At 375px, `document.documentElement.scrollWidth` equals `innerWidth` on all four pages.
  - Block `cdn.jsdelivr.net`: the text, hints, Show me and Next still work.
- [ ] **Step 5: Run both suites.** Expected: PASS.
- [ ] **Step 6: Commit** `Page: Home starts with the first lesson`

The pull request says "Lane A step 2" and lists #19, #20, #25 and #26 as partly done, without closing them.
