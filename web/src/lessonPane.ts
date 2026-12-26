// The lesson above the code on Learn: a step's words, its goals and its
// buttons. renderStep draws a step; renderGoals updates it after each run,
// touching only what changed, so an open hint stays open and a screen reader
// hears each change once. The words scroll; the goals and buttons under them
// don't, so they're always in view.

import { canGoNext, stepLabel, type Lesson, type Progress } from "./lesson.js";
import type { GoalResult } from "./types.js";

export interface PaneHandlers {
  next(): void;
  back(): void;
  showMe(): void;
  startAgain(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// A paragraph, with `backticks` drawn as code. Everything else is plain text.
function words(text: string): HTMLParagraphElement {
  const p = el("p");
  text.split("`").forEach((part, i) => p.append(i % 2 ? el("code", "", part) : part));
  return p;
}

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

// Words, then (after a blank line) code to type, if there is any.
function hintBox(hint: string): HTMLDivElement {
  const box = el("div", "lesson-hint");
  box.id = "lesson-hint";
  box.hidden = true;
  const gap = hint.indexOf("\n\n");
  box.append(words(gap < 0 ? hint : hint.slice(0, gap)));
  if (gap >= 0) box.append(el("pre", "", hint.slice(gap + 2)));
  return box;
}

// Opens and closes the hint, and scrolls the words so an opened one is in view.
function hintButton(box: HTMLElement, scroller: HTMLElement): HTMLButtonElement {
  const b = button("lesson-hint-toggle", "Hint", () => {
    box.hidden = !box.hidden;
    b.setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) scroller.scrollTop = box.offsetTop - scroller.offsetTop;
  });
  b.setAttribute("aria-expanded", "false");
  b.setAttribute("aria-controls", box.id);
  return b;
}

export function renderStep(root: HTMLElement, lesson: Lesson, p: Progress, on: PaneHandlers): void {
  const step = lesson.steps[p.step];
  const title = el("h2", "", step.title);
  title.tabIndex = -1; // the page moves focus here when the step changes
  const text = el("div", "lesson-text");
  text.append(...step.text.map(words));

  const goals = el("ul", "lesson-goals");
  goals.setAttribute("aria-live", "polite");
  for (const goal of step.goals) {
    const item = el("li");
    const mark = el("span", "goal-mark");
    mark.setAttribute("aria-hidden", "true");
    item.append(mark, " ", el("span", "goal-text", goal.text), " ", el("span", "goal-state"), " ", el("span", "goal-note"));
    goals.append(item);
  }
  const done = el("p", "lesson-done");
  done.setAttribute("role", "status");

  const scroller = el("div", "lesson-words");
  const buttons = el("div", "lesson-buttons");
  const back = button("lesson-back", "← Back", on.back);
  back.disabled = p.step === 0;
  buttons.append(back);
  const hint = step.hint === undefined ? null : hintBox(step.hint);
  if (hint) buttons.append(hintButton(hint, scroller));
  if (step.solution !== undefined) buttons.append(button("lesson-show", "Show me", on.showMe));
  buttons.append(button("lesson-again", "Start again", on.startAgain));

  const last = p.step === lesson.steps.length - 1;
  if (!last) buttons.append(button("lesson-next", "Next →", on.next));
  const after = el("p", "lesson-after");
  if (last) {
    for (const [href, label] of [["explore.html", "Try your own Terraform"], ["examples.html", "See the examples"]]) {
      const link = el("a", "button", label);
      link.href = href;
      after.append(link);
    }
  }

  scroller.append(
    el("p", "lesson-label", `${lesson.title} · ${stepLabel(lesson, p)}`),
    title,
    text,
    ...(hint ? [hint] : []),
    done,
    after,
  );
  const foot = el("div", "lesson-foot");
  foot.append(goals, buttons);
  root.replaceChildren(scroller, foot);
}

/** Brings the end of the words into view: what a solved step says. */
export function showEnd(root: HTMLElement): void {
  const scroller = root.querySelector(".lesson-words");
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
}

function setText(node: Element | null, text: string): void {
  if (node && node.textContent !== text) node.textContent = text;
}

/** Shows the engine's results for this step's goals; null when there are none to show. */
export function renderGoals(root: HTMLElement, lesson: Lesson, p: Progress, results: GoalResult[] | null): void {
  const step = lesson.steps[p.step];
  root.querySelectorAll(".lesson-goals li").forEach((item, i) => {
    const result = results?.[i];
    const met = result?.met === true;
    item.classList.toggle("met", met);
    setText(item.querySelector(".goal-mark"), met ? "✓" : "○");
    setText(item.querySelector(".goal-state"), met ? "Done" : "Not yet");
    setText(item.querySelector(".goal-note"), result?.note ?? "");
  });
  const allMet = step.goals.length > 0 && results?.length === step.goals.length && results.every((r) => r.met);
  setText(root.querySelector(".lesson-done"), allMet ? (step.done ?? "") : "");
  const next = root.querySelector<HTMLButtonElement>(".lesson-next");
  if (next) next.disabled = !canGoNext(lesson, p);
  const after = root.querySelector<HTMLElement>(".lesson-after");
  if (after) after.hidden = next !== null || !p.passed.includes(step.id);
}
