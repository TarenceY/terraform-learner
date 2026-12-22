// The lesson's words, goals and buttons, above the code on Learn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { useDom } from "./dom.mjs";

useDom();
const { renderGoals, renderStep } = await import("../dist/js/lessonPane.js");
const { go, newProgress, record } = await import("../dist/js/lesson.js");

const goal = { kind: "has_gateway", vpc: "aws_vpc.town", text: "The VPC has a gateway" };
const lesson = {
  title: "Get online",
  steps: [
    { id: "a", title: "Meet", text: ["Read `resource` and <b>this</b>.", "Second."], goals: [], start: "s" },
    { id: "b", title: "Gate", text: ["Add it."], goals: [goal], hint: "Type this:\n\nresource {\n\n  x\n}\n", solution: "s2", done: "It's there." },
    { id: "c", title: "Last", text: ["Go."], goals: [goal, { ...goal, text: "Second goal" }], start: "c", hint: "Look at `app_sg`.", solution: "c2", done: "Solved." },
  ],
};
const yes = { met: true, note: null }, no = { met: false, note: null };
const atA = newProgress(lesson), atB = go(lesson, atA, 1), atC = go(lesson, record(lesson, atB, [yes]), 1);

function draw(p, results = null) {
  const calls = [];
  const on = Object.fromEntries(["next", "back", "showMe", "startAgain"].map((k) => [k, () => calls.push(k)]));
  const root = document.createElement("div");
  renderStep(root, lesson, p, on);
  renderGoals(root, lesson, p, results);
  const button = (name) => [...root.querySelectorAll("button")].find((b) => b.textContent.includes(name));
  return { root, button, calls };
}

test("a step shows where you are, its title and its words", () => {
  const { root } = draw(atA);
  assert.equal(root.querySelector(".lesson-label").textContent, "Get online · Step 1 of 2");
  assert.equal(root.querySelector("h2").textContent, "Meet");
  assert.equal(root.querySelector("h2").getAttribute("tabindex"), "-1");
  const words = [...root.querySelectorAll(".lesson-text p")];
  assert.equal(words[0].textContent, "Read resource and <b>this</b>.");
  assert.equal(words[0].querySelector("code").textContent, "resource");
  assert.equal(words[0].querySelector("b"), null, "words are text, never markup");
  assert.equal(words[1].textContent, "Second.");
});

test("a reading step has no goals, hint or Show me, and Next is open", () => {
  const { root, button } = draw(atA);
  assert.equal(root.querySelectorAll(".lesson-goals li").length, 0);
  assert.equal(root.querySelector("details"), null);
  assert.equal(button("Show me"), undefined);
  assert.equal(button("Back").disabled, true);
  assert.equal(button("Next").disabled, false);
});

test("a hint is closed, with its code kept as written", () => {
  const { root } = draw(atB);
  const hint = root.querySelector("details");
  assert.equal(hint.open, false);
  assert.equal(hint.querySelector("p").textContent, "Type this:");
  assert.equal(hint.querySelector("pre").textContent, "resource {\n\n  x\n}\n");
  assert.equal(draw(atC).root.querySelector("details pre"), null);
});

test("what a solved step says comes last, just above the buttons, so the end of the pane shows it", () => {
  const { root } = draw(atC);
  assert.deepEqual([...root.children].map((n) => n.className).slice(-5), ["lesson-hint", "lesson-goals", "lesson-done", "lesson-after", "lesson-buttons"]);
});

test("each goal says in words whether it's met", () => {
  const { root } = draw(atC, [yes, no]);
  const [first, second] = root.querySelectorAll(".lesson-goals li");
  assert.match(first.textContent, /✓.*The VPC has a gateway.*Done/s);
  assert.match(second.textContent, /○.*Second goal.*Not yet/s);
  assert.equal(root.querySelector(".lesson-goals").getAttribute("aria-live"), "polite");
});

test("no results means not yet; a note says why", () => {
  assert.match(draw(atB, null).root.querySelector("li").textContent, /Not yet/);
  const { root } = draw(atB, [{ met: false, note: "There's no server called web any more." }]);
  assert.match(root.querySelector("li").textContent, /There's no server called web any more\./);
});

test("meeting the goals opens Next and says so, and leaves an open hint open", () => {
  const { root, button } = draw(atB);
  assert.equal(button("Next").disabled, true);
  assert.equal(root.querySelector(".lesson-done").textContent, "");
  root.querySelector("details").open = true;
  renderGoals(root, lesson, record(lesson, atB, [yes]), [yes]);
  assert.equal(button("Next").disabled, false);
  assert.equal(root.querySelector(".lesson-done").textContent, "It's there.");
  assert.equal(root.querySelector("details").open, true);
});

test("breaking a met goal takes the message away but keeps Next open", () => {
  const passed = record(lesson, atB, [yes]);
  const { root, button } = draw(passed, [no]);
  assert.equal(root.querySelector(".lesson-done").textContent, "");
  assert.equal(button("Next").disabled, false);
});

test("a run that changes nothing leaves the goals alone, so nothing is read out twice", () => {
  const { root } = draw(atB, [no]);
  const before = root.querySelector(".goal-state").firstChild;
  renderGoals(root, lesson, atB, [no]);
  assert.equal(root.querySelector(".goal-state").firstChild, before);
});

test("the last step has no Next; solving it offers what to do next", () => {
  const { root, button } = draw(atC, [no, yes]);
  assert.equal(button("Next"), undefined);
  assert.equal(root.querySelector(".lesson-after").hidden, true);
  const solved = record(lesson, atC, [yes, yes]);
  renderGoals(root, lesson, solved, [yes, yes]);
  const after = root.querySelector(".lesson-after");
  assert.equal(after.hidden, false);
  assert.deepEqual([...after.querySelectorAll("a")].map((a) => [a.getAttribute("href"), a.textContent]), [
    ["explore.html", "Try your own Terraform"],
    ["examples.html", "See the examples"],
  ]);
});

test("every button does its job", () => {
  const { button, calls } = draw(record(lesson, atB, [yes]), [yes]);
  for (const name of ["Back", "Show me", "Start again", "Next"]) button(name).click();
  assert.deepEqual(calls, ["back", "showMe", "startAgain", "next"]);
});
