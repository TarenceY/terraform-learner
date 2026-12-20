// The Terraform editor: CodeMirror 6 with HCL colouring and a red band over the
// lines of the block that stops a connection. Bundled by esbuild (see build.mjs).
import { Compartment, EditorSelection, EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { Decoration, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { oneDark } from "@codemirror/theme-one-dark";
import { hcl } from "codemirror-lang-hcl";

export type Span = [first: number, last: number]; // 1-based, inclusive, as the engine reports

export interface CodeEditor {
  view: EditorView;
  getText(): string;
  showFile(path: string, text: string): void;
  forget(path: string): void;
  setReadOnly(readOnly: boolean): void;
  highlight(span: Span | null): void;
}

const setSpan = StateEffect.define<Span | null>();
const blockedLine = Decoration.line({ class: "cm-blocked" });

const blockedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = tr.docChanged ? Decoration.none : value;
    for (const e of tr.effects) {
      if (!e.is(setSpan)) continue;
      const span = e.value;
      if (!span) {
        next = Decoration.none;
        continue;
      }
      const lines = tr.state.doc.lines;
      const first = Math.max(1, span[0]);
      const last = Math.min(lines, span[1]);
      const marks = [];
      for (let n = first; n <= last; n++) marks.push(blockedLine.range(tr.state.doc.line(n).from));
      next = Decoration.set(marks);
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function access(readOnly: boolean): Extension {
  // A read-only editor is still a tab stop, so the code can be read and scrolled by keyboard.
  return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly), EditorView.contentAttributes.of(readOnly ? { tabindex: "0" } : {})];
}

// The editor's colours are the page's: --surface, --line, --raised. One Dark keeps its syntax colours.
export const editorTheme: Extension = EditorView.theme({
  "&": { backgroundColor: "#0F1522" },
  ".cm-gutters": { backgroundColor: "#0F1522", borderRight: "1px solid #1C2433" },
  ".cm-scroller": { fontFamily: '"JetBrains Mono", ui-monospace, monospace' },
  ".cm-content": { fontFamily: '"JetBrains Mono", ui-monospace, monospace' },
  ".cm-activeLine": { backgroundColor: "#131B2B" },
  ".cm-activeLineGutter": { backgroundColor: "#131B2B" },
}, { dark: true });

export function createEditor(parent: HTMLElement, options: { label: string; onChange: (path: string, text: string) => void }): CodeEditor {
  const accessibility = new Compartment();
  let readOnly = false;
  let current: string | null = null; // the path the view shows
  const states = new Map<string, EditorState>(); // one state per file: its own undo history
  const newState = (doc: string): EditorState =>
    EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        hcl(),
        oneDark,
        Prec.highest(editorTheme),
        EditorView.contentAttributes.of({ "aria-label": options.label }),
        accessibility.of(access(readOnly)),
        blockedField,
        // Dropped files are the page's to import, never CodeMirror's to read into the text.
        EditorView.domEventHandlers({
          drop: (event) => (event.dataTransfer?.files?.length ?? 0) > 0,
          dragover: (event) => (event.dataTransfer?.types ?? []).includes("Files"),
        }),
        EditorView.updateListener.of((update) => {
          // Every document change counts (typing, undo, comment toggle, re-indent...). Swapping files isn't one.
          if (update.docChanged && current !== null) options.onChange(current, update.state.doc.toString());
        }),
      ],
    });
  const view = new EditorView({ parent, state: newState("") });
  let lastSpan: Span | null = null; // what highlight() last drew, to scroll only on a change
  return {
    view,
    getText: () => view.state.doc.toString(),
    showFile(path, text) {
      if (current !== null) states.set(current, view.state);
      const kept = states.get(path);
      const state = kept && kept.doc.toString() === text ? kept : newState(text);
      current = path;
      view.setState(state);
      // A kept state may still hold an old band, and the access rule can have changed since it was stored.
      view.dispatch({ effects: [setSpan.of(null), accessibility.reconfigure(access(readOnly))] });
      lastSpan = null;
    },
    forget(path) {
      states.delete(path);
      if (current === path) current = null;
    },
    setReadOnly(value) {
      readOnly = value;
      view.dispatch({ effects: accessibility.reconfigure(access(readOnly)) });
    },
    highlight(span) {
      const lines = view.state.doc.lines;
      const shown = span && span[0] <= lines ? span : null;
      const changed = !shown !== !lastSpan || (shown !== null && lastSpan !== null && (shown[0] !== lastSpan[0] || shown[1] !== lastSpan[1]));
      lastSpan = shown;
      const effects: StateEffect<unknown>[] = [setSpan.of(shown)];
      if (shown && changed) {
        // The whole block: centred when it fits, else its first line at the top.
        const doc = view.state.doc;
        const from = doc.line(Math.max(1, shown[0])).from;
        const to = doc.line(Math.min(lines, shown[1])).to;
        const height = view.lineBlockAt(to).bottom - view.lineBlockAt(from).top;
        const fits = height <= view.scrollDOM.clientHeight;
        effects.push(EditorView.scrollIntoView(EditorSelection.range(from, to), fits ? { y: "center" } : { y: "start", yMargin: 8 }));
      }
      view.dispatch({ effects });
    },
  };
}
