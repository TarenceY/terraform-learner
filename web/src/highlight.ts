// Which lines of the editor to highlight for the selected connection.
import type { Span } from "./editor.js";
import type { Car, Project } from "./types.js";

export function sameProject(a: Project, b: Project): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
}

// The engine's line span belongs to the project it last read (sceneProject) and
// names one file of it. While the editor holds anything else (mid-edit, or a
// renamed or deleted file), or shows another file, no lines are highlighted.
export function highlightFor(car: Car | null, sceneProject: Project, editorProject: Project, openFile: string): Span | null {
  const lines = car?.blocked?.lines;
  if (!lines || lines.file !== openFile || !sameProject(sceneProject, editorProject)) return null;
  return [lines.first, lines.last];
}
