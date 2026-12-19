// The Terraform editor: CodeMirror 6 with HCL colouring and a red band over the
// lines of the block that stops a connection. Bundled by esbuild (see build.mjs).
import { Annotation, Compartment, EditorSelection, EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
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
  setText(text: string): void;
  setReadOnly(readOnly: boolean): void;
  highlight(span: Span | null): void;
}

const fromSetText = Annotation.define<boolean>();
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

export function createEditor(parent: HTMLElement, options: { label: string; onChange: (text: string) => void }): CodeEditor {
  const accessibility = new Compartment();
  const undoHistory = new Compartment(); // emptied by setText: undo never goes back past new text
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: "",
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        undoHistory.of(history()),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        hcl(),
        oneDark,
        Prec.highest(editorTheme),
        EditorView.contentAttributes.of({ "aria-label": options.label }),
        accessibility.of(access(false)),
        blockedField,
        EditorView.updateListener.of((update) => {
          // Every document change counts (typing, undo, comment toggle, re-indent...) except setText's own.
          if (update.docChanged && update.transactions.some((t) => t.docChanged && !t.annotation(fromSetText))) {
            options.onChange(update.state.doc.toString());
          }
        }),
      ],
    }),
  });
  let lastSpan: Span | null = null; // what highlight() last drew, to scroll only on a change
  return {
    view,
    getText: () => view.state.doc.toString(),
    setText(text) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        effects: [setSpan.of(null), undoHistory.reconfigure([])],
        annotations: fromSetText.of(true),
      });
      lastSpan = null;
      view.dispatch({ effects: undoHistory.reconfigure(history()) });
    },
    setReadOnly(readOnly) {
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
