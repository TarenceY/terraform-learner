// What the two pages show: "Your Terraform" (a draft kept in this browser
// tab, never sent anywhere) or one of the built-in examples, read-only. Pure:
// the page passes in its storage, so blocked storage is just "no draft".

import type { Project } from "./types.js";

export const EXAMPLES = ["three-tier", "guarded-db", "nacl-trap", "broken-net", "three-tier-modules"] as const;
export type Example = (typeof EXAMPLES)[number];
export type Page = "yours" | "examples" | "learn";
export const DEFAULT_EXAMPLE: Example = "three-tier";
// Unchanged from the old "Your Terraform" page, so today's drafts survive.
// The project is stored as JSON under its own key; the old text draft is still read.
export const DRAFT_KEY = "tfsandbox-draft";
export const PROJECT_KEY = "cloudvane-project";

/** "#nacl-trap" → "nacl-trap"; anything else (unknown, empty, extra text) → three-tier. */
export function exampleFromHash(hash: string): Example {
  const match = /^#([a-z0-9-]+)$/.exec(hash);
  const name = match?.[1];
  return name && (EXAMPLES as readonly string[]).includes(name) ? (name as Example) : DEFAULT_EXAMPLE;
}

/** The address hash for an example. */
export function hashFor(example: Example): string {
  return `#${example}`;
}

/** An old "#example=nacl-trap" link → "examples.html#nacl-trap"; anything else → null. */
export function legacyExampleRedirect(hash: string): string | null {
  const match = /^#example=([a-z0-9-]+)$/.exec(hash);
  const name = match?.[1];
  return name && (EXAMPLES as readonly string[]).includes(name) ? `examples.html#${name}` : null;
}

/** The starting card shows while there is no project or every file is only blank space. */
export function showStartCard(p: Project | null): boolean {
  return p === null || Object.values(p).every((t) => t.trim() === "");
}

/** The saved project; an old single-text draft opens as main.tf. */
export function loadProject(storage: Pick<Storage, "getItem"> | null): Project | null {
  if (!storage) return null;
  try {
    const saved = storage.getItem(PROJECT_KEY);
    if (saved !== null) {
      const parsed: unknown = JSON.parse(saved);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.values(parsed).every((v) => typeof v === "string")) {
        return parsed as Project;
      }
    }
    const old = storage.getItem(DRAFT_KEY);
    return old === null ? null : { "main.tf": old };
  } catch {
    return null; // storage blocked or unreadable: there is no draft
  }
}

export function saveProject(storage: Pick<Storage, "setItem"> | null, p: Project): void {
  if (!storage) return;
  try {
    storage.setItem(PROJECT_KEY, JSON.stringify(p));
  } catch {
    // storage full or blocked: the draft just isn't kept
  }
}

/** Copying an example over the draft asks first only when the draft is the person's own work. */
export function copyNeedsConfirm(draft: Project | null, example: Project): boolean {
  if (showStartCard(draft)) return false;
  return JSON.stringify(sorted(draft as Project)) !== JSON.stringify(sorted(example));
}

function sorted(p: Project): [string, string][] {
  return Object.entries(p).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
