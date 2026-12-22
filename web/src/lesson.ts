// A lesson: its steps, and how far this visitor has got. Pure: the page
// passes in its storage, so blocked storage is just "no saved progress".
//
// A step with `start` begins a new piece of code (the lesson's, then the
// challenge's). Code is kept per piece, under the id of the step that began it.

import type { Goal, GoalResult } from "./types.js";

export interface Step {
  id: string;
  title: string;
  text: string[]; // one string per paragraph
  goals: Goal[];
  start?: string; // the code this piece begins with
  select?: string; // the connection to select on arrival
  hint?: string;
  solution?: string;
  done?: string; // shown once every goal is met
}

export interface Lesson {
  title: string;
  steps: Step[];
}

export interface Progress {
  step: number;
  code: Record<string, string>;
  entered: string; // the code when this step opened
  passed: string[]; // ids of steps whose goals were met once, or shown
}

export const LEARN_KEY = "cloudvane-learn";

/** Reads lesson.json and swaps its file names for the files' text. */
export async function loadLesson(getText: (path: string) => Promise<string>): Promise<Lesson> {
  const lesson = JSON.parse(await getText("lesson.json")) as Lesson;
  // The editor uses \n, so the files must too, or untouched code would look edited.
  const read = async (path: string | undefined) => (path === undefined ? undefined : (await getText(path)).replace(/\r\n/g, "\n"));
  const steps = await Promise.all(
    lesson.steps.map(async (s) => ({ ...s, start: await read(s.start), solution: await read(s.solution) })),
  );
  return { ...lesson, steps };
}

export function newProgress(lesson: Lesson): Progress {
  const code: Record<string, string> = {};
  for (const s of lesson.steps) if (s.start !== undefined) code[s.id] = s.start;
  return { step: 0, code, entered: lesson.steps[0].start ?? "", passed: [] };
}

/** The saved progress, or a fresh start if there is none or it doesn't fit this lesson. */
export function loadProgress(storage: Pick<Storage, "getItem"> | null, lesson: Lesson): Progress {
  const fresh = newProgress(lesson);
  try {
    const saved = JSON.parse(storage?.getItem(LEARN_KEY) ?? "null") as Progress | null;
    const fits =
      saved !== null &&
      lesson.steps[saved.step] !== undefined &&
      typeof saved.step === "number" &&
      typeof saved.entered === "string" &&
      Array.isArray(saved.passed) &&
      Object.keys(fresh.code).every((id) => typeof saved.code[id] === "string");
    return fits ? saved : fresh;
  } catch {
    return fresh; // storage blocked, or not something this page wrote
  }
}

export function saveProgress(storage: Pick<Storage, "setItem"> | null, p: Progress): void {
  try {
    storage?.setItem(LEARN_KEY, JSON.stringify(p));
  } catch {
    // storage full or blocked: the progress just isn't kept
  }
}

// The step that began the code on show.
function pieceStart(lesson: Lesson, step: number): number {
  let i = step;
  while (i > 0 && lesson.steps[i].start === undefined) i--;
  return i;
}

export function codeOf(lesson: Lesson, p: Progress): string {
  return p.code[lesson.steps[pieceStart(lesson, p.step)].id];
}

export function edit(lesson: Lesson, p: Progress, text: string): Progress {
  return { ...p, code: { ...p.code, [lesson.steps[pieceStart(lesson, p.step)].id]: text } };
}

function pass(p: Progress, id: string): Progress {
  return p.passed.includes(id) ? p : { ...p, passed: [...p.passed, id] };
}

/** Notes the engine's results for this step's goals; null when the code can't be read. */
export function record(lesson: Lesson, p: Progress, results: GoalResult[] | null): Progress {
  const { id, goals } = lesson.steps[p.step];
  const met = goals.length > 0 && results?.length === goals.length && results.every((r) => r.met);
  return met ? pass(p, id) : p;
}

export function canGoNext(lesson: Lesson, p: Progress): boolean {
  const { id, goals } = lesson.steps[p.step];
  return p.step < lesson.steps.length - 1 && (goals.length === 0 || p.passed.includes(id));
}

export function go(lesson: Lesson, p: Progress, by: 1 | -1): Progress {
  if (by === 1 ? !canGoNext(lesson, p) : p.step === 0) return p;
  const next = { ...p, step: p.step + by };
  return { ...next, entered: codeOf(lesson, next) };
}

/** True when Show me would replace something the visitor wrote on this step. */
export function wouldLoseEdits(lesson: Lesson, p: Progress): boolean {
  const code = codeOf(lesson, p);
  return code !== p.entered && code !== lesson.steps[p.step].solution;
}

export function showMe(lesson: Lesson, p: Progress): Progress {
  const { id, solution } = lesson.steps[p.step];
  return solution === undefined ? p : pass(edit(lesson, p, solution), id);
}

/** Back to the beginning of the code on show: the lesson, or just the challenge. */
export function startAgain(lesson: Lesson, p: Progress): Progress {
  const first = pieceStart(lesson, p.step);
  const start = lesson.steps[first].start ?? "";
  const inPiece = new Set(lesson.steps.filter((_, i) => pieceStart(lesson, i) === first).map((s) => s.id));
  return { ...edit(lesson, p, start), step: first, entered: start, passed: p.passed.filter((id) => !inPiece.has(id)) };
}

export function stepLabel(lesson: Lesson, p: Progress): string {
  if (pieceStart(lesson, p.step) > 0) return "Challenge";
  return `Step ${p.step + 1} of ${lesson.steps.filter((_, i) => pieceStart(lesson, i) === 0).length}`;
}
