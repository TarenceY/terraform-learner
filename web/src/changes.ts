// "What changed": the connections whose result flipped between two runs, and
// the line that says so. Pure: main.ts keeps the last flips between runs.

import type { Scene } from "./types.js";

export type Flip = { id: string; arrives: boolean };

// The flips to show after a run. A run that flips nothing keeps the last ones
// (typing on shouldn't wipe the line), less any whose connection is gone.
export function nextFlips(last: Flip[], before: Scene | null, after: Scene): Flip[] {
  if (!before) return [];
  const was = new Map(before.cars.map((c) => [c.id, c.reachable]));
  const flips = after.cars
    .filter((c) => was.has(c.id) && was.get(c.id) !== c.reachable)
    .map((c) => ({ id: c.id, arrives: c.reachable }));
  if (flips.length > 0) return flips;
  const present = new Set(after.cars.map((c) => c.id));
  return last.filter((f) => present.has(f.id));
}

export function changeLine(flips: Flip[]): string {
  const arrive = flips.filter((f) => f.arrives).length;
  const block = flips.length - arrive;
  const noun = (n: number): string => `${n} connection${n === 1 ? "" : "s"}`;
  const arrives = `now arrive${arrive === 1 ? "s" : ""}`;
  const blocked = `${block === 1 ? "is" : "are"} now blocked`;
  if (arrive && block) return `What changed: ${noun(arrive)} ${arrives}, and ${block} ${blocked}.`;
  if (arrive) return `What changed: ${noun(arrive)} ${arrives}.`;
  if (block) return `What changed: ${noun(block)} ${blocked}.`;
  return "";
}
