// Which lines of the editor to highlight for the selected connection.
import type { Span } from "./editor.js";
import type { Car } from "./types.js";

// The engine's line span belongs to the text it last read (sceneText). While the
// editor holds anything else (mid-edit), no lines are highlighted.
export function highlightFor(car: Car | null, sceneText: string, editorText: string): Span | null {
  if (!car || !car.blocked || !car.blocked.lines) return null;
  return editorText === sceneText ? car.blocked.lines : null;
}
