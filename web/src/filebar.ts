// The file bar above the editor: a chip per module folder, then that folder's file tabs.
// Plain DOM, redrawn whole each time; the page owns what is picked.
import { chipLabel, filesIn, moduleDirs } from "./project.js";
import type { Project } from "./types.js";

export interface FileBarState {
  project: Project;
  dir: string; // the module folder shown ("" is the root)
  file: string; // the open file's path
  marked: string | null; // the file holding the rule that stops the selected connection
  readOnly: boolean;
}

export interface FileBarHandlers {
  pickDir(dir: string): void;
  pickFile(path: string): void;
  addFile(): void;
  deleteFile(path: string): void;
}

const STOPS_WORDS = ", holds the rule that stops this connection";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

// The red dot on a chip or tab, and its words for a screen reader.
function mark(target: HTMLElement): void {
  target.classList.add("marked");
  target.append(el("span", "sr-only", STOPS_WORDS));
}

export function renderFileBar(root: HTMLElement, s: FileBarState, on: FileBarHandlers): void {
  root.replaceChildren();
  const dirs = moduleDirs(s.project);
  const markedDir = s.marked === null ? null : s.marked.includes("/") ? s.marked.slice(0, s.marked.lastIndexOf("/")) : "";

  if (dirs.length > 1) {
    const chips = el("div", "chips");
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", "Modules");
    for (const dir of dirs) {
      const chip = button("chip", chipLabel(dir), () => on.pickDir(dir));
      chip.setAttribute("aria-pressed", String(dir === s.dir));
      if (dir === markedDir) mark(chip);
      chips.append(chip);
    }
    root.append(chips);
  }

  const row = el("div", "tabrow");
  const tabs = el("div", "tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Files");
  for (const name of filesIn(s.project, s.dir)) {
    const path = s.dir === "" ? name : `${s.dir}/${name}`;
    const wrap = el("span", "tab-wrap");
    const tab = button("tab", name, () => on.pickFile(path));
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(path === s.file));
    if (path === s.marked) mark(tab);
    wrap.append(tab);
    if (!s.readOnly) {
      const x = button("tab-x", "×", () => on.deleteFile(path));
      x.setAttribute("aria-label", `Delete ${name}`);
      wrap.append(x);
    }
    tabs.append(wrap);
  }
  row.append(tabs);
  if (!s.readOnly) row.append(button("add-file", "+ File", () => on.addFile()));
  root.append(row);
}
