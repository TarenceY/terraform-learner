// What the two pages show: "Your Terraform" (a draft kept in this browser
// tab, never sent anywhere) or one of the built-in examples, read-only. Pure:
// the page passes in its storage, so blocked storage is just "no draft".

export const EXAMPLES = ["three-tier", "guarded-db", "nacl-trap", "broken-net"] as const;
export type Example = (typeof EXAMPLES)[number];
export type Page = "yours" | "examples";
export const DEFAULT_EXAMPLE: Example = "three-tier";
// Unchanged from the old "Your Terraform" page, so today's drafts survive.
export const DRAFT_KEY = "tfsandbox-draft";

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

/** The starting card shows while the draft is empty or only blank space. */
export function showStartCard(text: string): boolean {
  return text.trim() === "";
}

export function loadDraft(storage: Pick<Storage, "getItem"> | null): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(DRAFT_KEY);
  } catch {
    return null; // storage blocked: there is no draft
  }
}

export function saveDraft(storage: Pick<Storage, "setItem"> | null, text: string): void {
  if (!storage) return;
  try {
    storage.setItem(DRAFT_KEY, text);
  } catch {
    // storage full or blocked: the draft just isn't kept
  }
}

/** Copying an example over the draft asks first only when the draft is the person's own work. */
export function copyNeedsConfirm(draft: string | null, example: string): boolean {
  if (draft === null || draft.trim() === "") return false;
  return draft !== example;
}
