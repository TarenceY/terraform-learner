// What the Explore page shows: "Your Terraform" (a draft kept in this browser
// tab, never sent anywhere) or one of the built-in examples, read-only. Pure:
// the page passes in its storage, so blocked storage is just "no draft".

export const EXAMPLES = ["three-tier", "guarded-db", "nacl-trap", "broken-net"] as const;
export type Example = (typeof EXAMPLES)[number];
export type Choice = "yours" | Example;
export const STARTER = "three-tier";
// Unchanged from the old "Your Terraform" page, so today's drafts survive.
export const DRAFT_KEY = "tfsandbox-draft";

/** "#example=nacl-trap" → "nacl-trap"; anything else (unknown, empty, extra text) → null. */
export function exampleFromHash(hash: string): Example | null {
  const match = /^#example=([a-z0-9-]+)$/.exec(hash);
  const name = match?.[1];
  return name && (EXAMPLES as readonly string[]).includes(name) ? (name as Example) : null;
}

/** The address hash for a choice: none for your Terraform. */
export function hashFor(choice: Choice): string {
  return choice === "yours" ? "" : `#example=${choice}`;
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
export function copyNeedsConfirm(draft: string | null, starter: string, example: string): boolean {
  if (draft === null || draft.trim() === "") return false;
  return draft !== starter && draft !== example;
}
