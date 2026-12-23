import type { EngineError } from "./types.js";

// "<file>, line <n>: " when both are known, "<file>: " for a file alone,
// "Line <n>: " for a line alone, nothing when neither.
export function errorPlace(error: EngineError): string {
  if (error.file && error.line) return `${error.file}, line ${error.line}: `;
  if (error.file) return `${error.file}: `;
  if (error.line) return `Line ${error.line}: `;
  return "";
}

// Whether the last good map stays up under this error. It does for a slip or
// something unsupported. "empty" was read fine and has no network in it, so an
// old map above its message would be wrong.
export function keepsMap(error: EngineError): boolean {
  return error.kind !== "empty";
}

// `hasScene` adds the note that the last working map is still on show.
export function errorMessage(error: EngineError, hasScene: boolean): string {
  switch (error.kind) {
    case "parse": {
      const tail = hasScene ? " Showing your last working map." : "";
      if (error.file && error.line) return `Can't read ${error.file}, line ${error.line} yet.${tail}`;
      if (error.file) return `Can't read ${error.file} yet.${tail}`;
      if (error.line) return `Can't read line ${error.line} yet.${tail}`;
      return `Can't read this Terraform yet.${tail}`;
    }
    case "unsupported":
      // The engine's message already names the construct and says "isn't supported yet".
      return `${errorPlace(error)}${error.message}`;
    case "empty":
      return error.message;
    default:
      return `The engine hit a problem: ${error.message}`;
  }
}
