// The train that runs the selected trip, shared by both views: where it is
// along the route, how long a run takes, and whether a redraw runs it at
// all. Each view draws the train itself (city.ts, plain.ts); this file only
// does the timing. Pure apart from runTrain, which drives the frames.

import type { Point } from "./layout.js";

// Where the train is: the point, the leg it's on (index into the points,
// and how far along it), and which way that leg runs, so the train can lie
// along it. t is time, 0..1; the distance is eased by t·(2 − t), so the
// train slows as it pulls in.
export type TrainAt = { at: Point; along: "x" | "y"; leg: number; f: number };

export function trainAt(points: Point[], t: number): TrainAt {
  const clamped = Math.min(1, Math.max(0, t));
  const lengths = points.slice(1).map((b, i) => Math.hypot(b.x - points[i].x, b.y - points[i].y));
  const total = lengths.reduce((a, b) => a + b, 0);
  let left = total * clamped * (2 - clamped);
  let last: TrainAt = { at: { ...points[0] }, along: "x", leg: 0, f: 0 };
  for (let i = 0; i < lengths.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (lengths[i] === 0) continue;
    const along = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? "x" : "y";
    if (left <= lengths[i]) {
      const f = left / lengths[i];
      return { at: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, along, leg: i, f };
    }
    left -= lengths[i];
    last = { at: { ...b }, along, leg: i, f: 1 };
  }
  return last;
}

export function pointAlong(points: Point[], t: number): { at: Point; along: "x" | "y" } {
  const { at, along } = trainAt(points, t);
  return { at, along };
}

function length(points: Point[]): number {
  return points.slice(1).reduce((sum, b, i) => sum + Math.hypot(b.x - points[i].x, b.y - points[i].y), 0);
}

// The path with its last `by` units cut off (never past its start), so a
// stopped train can halt just short of its gate and leave it in view.
export function trimEnd(points: Point[], by: number): Point[] {
  const out = [...points];
  let left = by;
  while (left > 0 && out.length > 1) {
    const b = out[out.length - 1];
    const a = out[out.length - 2];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > left) {
      const f = (len - left) / len;
      out[out.length - 1] = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      return out;
    }
    out.pop();
    left -= len;
  }
  return out;
}

// In ms: none with reduced motion, otherwise about 1–3 seconds.
export function trainDuration(points: Point[], reduced: boolean): number {
  if (reduced) return 0;
  return Math.min(3600, Math.max(1200, length(points) * 3.2));
}

// A redraw runs the train only for a newly picked trip, or after Replay. The
// page redraws on every keystroke; with the same trip still picked it shows
// the finished route instead.
export function shouldAnimate(prev: string | null, next: string | null, replay: boolean): boolean {
  return replay || (next !== null && next !== prev);
}

// Calls frame(t) on each animation frame, t going 0 to 1 over duration ms,
// ending with frame(1). Returns a function that stops it.
export function runTrain(duration: number, frame: (t: number) => void): () => void {
  let start: number | null = null;
  let id = 0;
  const step = (now: number) => {
    if (start === null) start = now;
    const t = Math.min(1, (now - start) / duration);
    frame(t);
    if (t < 1) id = requestAnimationFrame(step);
  };
  frame(0);
  id = requestAnimationFrame(step);
  return () => cancelAnimationFrame(id);
}
