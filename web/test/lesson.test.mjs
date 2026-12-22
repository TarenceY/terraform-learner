// The lesson's state: which step, whose code, what's unlocked, what's saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LEARN_KEY, canGoNext, codeOf, edit, go, loadLesson, loadProgress, newProgress, record, saveProgress, showMe, startAgain, stepLabel, wouldLoseEdits,
} from "../dist/js/lesson.js";

const goal = { kind: "has_gateway", vpc: "aws_vpc.town", text: "A gate" };
const lesson = {
  title: "T",
  steps: [
    { id: "a", title: "A", text: ["x"], goals: [], start: "start" },
    { id: "b", title: "B", text: ["x"], goals: [goal], hint: "h", solution: "b solved" },
    { id: "c", title: "C", text: ["x"], goals: [goal, goal], start: "c start", hint: "h", solution: "c solved" },
  ],
};
const yes = { met: true, note: null }, no = { met: false, note: null };
const atA = newProgress(lesson);
const atB = go(lesson, atA, 1);
const atC = go(lesson, record(lesson, atB, [yes]), 1);

test("a step with no goals is open; one with goals opens once they're met, and stays open", () => {
  assert.equal(canGoNext(lesson, atA), true);
  assert.equal(canGoNext(lesson, atB), false);
  const passed = record(lesson, atB, [yes]);
  assert.equal(canGoNext(lesson, passed), true);
  assert.equal(canGoNext(lesson, record(lesson, passed, null)), true);
  assert.equal(canGoNext(lesson, record(lesson, passed, [no])), true);
});

test("one goal of two isn't enough, and results for another step's goals don't count", () => {
  assert.deepEqual(record(lesson, atC, [yes, no]).passed, ["b"]);
  assert.deepEqual(record(lesson, atC, [yes]).passed, ["b"]);
  assert.deepEqual(record(lesson, atC, [yes, yes]).passed, ["b", "c"]);
});

test("the last step has no next", () => {
  assert.equal(canGoNext(lesson, record(lesson, atC, [yes, yes])), false);
});

test("a locked step can't be left forwards; the ends stay put", () => {
  assert.equal(go(lesson, atB, 1).step, 1);
  assert.equal(go(lesson, atA, -1).step, 0);
  assert.equal(go(lesson, record(lesson, atC, [yes, yes]), 1).step, 2);
});

test("code carries forward, and a new start doesn't touch the code before it", () => {
  assert.equal(codeOf(lesson, atB), "start");
  const edited = edit(lesson, atB, "mine");
  assert.equal(codeOf(lesson, edited), "mine");
  const c = go(lesson, record(lesson, edited, [yes]), 1);
  assert.equal(codeOf(lesson, c), "c start");
  assert.equal(codeOf(lesson, go(lesson, edit(lesson, c, "c mine"), -1)), "mine");
});

test("Show me would lose edits only if there are some", () => {
  assert.equal(wouldLoseEdits(lesson, atB), false);
  assert.equal(wouldLoseEdits(lesson, edit(lesson, atB, "mine")), true);
  assert.equal(wouldLoseEdits(lesson, edit(lesson, atB, "b solved")), false);
  assert.equal(wouldLoseEdits(lesson, go(lesson, go(lesson, record(lesson, edit(lesson, atB, "mine"), [yes]), -1), 1)), false);
});

test("Show me fills in the answer and opens the next step without the engine", () => {
  const shown = showMe(lesson, atB);
  assert.equal(codeOf(lesson, shown), "b solved");
  assert.equal(canGoNext(lesson, shown), true);
});

test("Start again resets the piece of code on show, and only that", () => {
  const all = record(lesson, edit(lesson, atC, "c mine"), [yes, yes]);
  const lessonAgain = startAgain(lesson, go(lesson, all, -1));
  assert.equal(lessonAgain.step, 0);
  assert.equal(codeOf(lesson, lessonAgain), "start");
  assert.deepEqual(lessonAgain.passed, ["c"]);
  assert.equal(lessonAgain.code.c, "c mine");
  const challengeAgain = startAgain(lesson, all);
  assert.equal(challengeAgain.step, 2);
  assert.equal(codeOf(lesson, challengeAgain), "c start");
  assert.deepEqual(challengeAgain.passed, ["b"]);
});

test("the label counts the lesson's steps; what follows is the challenge", () => {
  assert.equal(stepLabel(lesson, atA), "Step 1 of 2");
  assert.equal(stepLabel(lesson, atB), "Step 2 of 2");
  assert.equal(stepLabel(lesson, atC), "Challenge");
});

function memory(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

test("progress is saved under its own key and comes back the same", () => {
  const storage = memory({ "cloudvane-project": "draft", "tfsandbox-draft": "old" });
  const p = edit(lesson, atC, "c mine");
  saveProgress(storage, p);
  assert.deepEqual(loadProgress(storage, lesson), p);
  assert.deepEqual(Object.keys(storage.data).sort(), ["cloudvane-project", LEARN_KEY, "tfsandbox-draft"].sort());
  assert.equal(storage.data["cloudvane-project"], "draft");
});

for (const [name, saved] of Object.entries({
  "bad JSON": "{",
  "not an object": "7",
  null: "null",
  "a step that isn't there": JSON.stringify({ ...atB, step: 99 }),
  "a step that isn't a number": JSON.stringify({ ...atB, step: "1" }),
  "missing code": JSON.stringify({ ...atB, code: { a: "start" } }),
  "code that isn't text": JSON.stringify({ ...atB, code: { a: "start", c: 3 } }),
  "no list of passed steps": JSON.stringify({ ...atB, passed: "b" }),
  "no entered text": JSON.stringify({ ...atB, entered: 1 }),
})) {
  test(`saved progress with ${name} starts the lesson fresh`, () => {
    assert.deepEqual(loadProgress(memory({ [LEARN_KEY]: saved }), lesson), atA);
  });
}

test("blocked or full storage is just no saved progress", () => {
  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); } };
  assert.deepEqual(loadProgress(null, lesson), atA);
  assert.deepEqual(loadProgress(broken, lesson), atA);
  saveProgress(broken, atA);
  saveProgress(null, atA);
});

test("loading a lesson swaps file names for their text, with plain line ends", async () => {
  const files = {
    "lesson.json": JSON.stringify({ title: "T", steps: [{ id: "a", title: "A", text: [], goals: [], start: "s.tf" }, { id: "b", title: "B", text: [], goals: [goal], hint: "h", solution: "b.tf" }] }),
    "s.tf": "one\r\ntwo\r\n",
    "b.tf": "three\n",
  };
  const loaded = await loadLesson(async (path) => files[path]);
  assert.equal(loaded.steps[0].start, "one\ntwo\n");
  assert.equal(loaded.steps[1].solution, "three\n");
  assert.equal(loaded.steps[1].start, undefined);
});
