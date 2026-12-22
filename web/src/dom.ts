// The page's own elements. A missing one is a mistake in page.html.
export function byId<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
}

// The browser's storage, or null where it's blocked.
export function local(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
