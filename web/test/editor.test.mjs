import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { useDom } from "./dom.mjs";

useDom();
const { createEditor } = await import("../dist/js/editor.js");

function make(text = "", onChange = () => {}) {
  const div = document.createElement("div");
  document.body.appendChild(div);
  const editor = createEditor(div, { label: "Terraform", onChange });
  if (text) editor.setText(text);
  return { div, editor };
}
const blocked = (div) => [...div.querySelectorAll(".cm-line.cm-blocked")].map((l) => l.textContent);
const FIVE = "l1\nl2\nl3\nl4\nl5";

test("the editor shows the text with line numbers", () => {
  const { div, editor } = make("a\nb\nc");
  assert.equal(editor.getText(), "a\nb\nc");
  const nums = [...div.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].map((e) => e.textContent);
  for (const n of ["1", "2", "3"]) assert.ok(nums.includes(n), `line number ${n}`);
});

test("a span highlights exactly its lines", () => {
  const { div, editor } = make(FIVE);
  editor.highlight([2, 4]);
  assert.deepEqual(blocked(div), ["l2", "l3", "l4"]);
  editor.highlight(null);
  assert.deepEqual(blocked(div), []);
});

test("setText clears the highlight and doesn't call onChange", () => {
  let calls = 0;
  const { div, editor } = make("", () => calls++);
  editor.setText(FIVE);
  editor.highlight([1, 1]);
  editor.setText("x");
  assert.deepEqual(blocked(div), []);
  assert.equal(calls, 0);
});

test("setText starts a fresh undo history: undo never brings back the text before it", () => {
  const { editor } = make("first");
  editor.setText("second");
  editor.view.dispatch({ changes: { from: 0, insert: "z" }, userEvent: "input.type" });
  const undo = () => editor.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
  undo();
  assert.equal(editor.getText(), "second", "undo takes back the typing");
  undo();
  undo();
  assert.equal(editor.getText(), "second", "but not the text setText put in");
});

test("typing calls onChange with the new text", () => {
  const seen = [];
  const { editor } = make("old", (t) => seen.push(t));
  editor.view.dispatch({ changes: { from: 0, insert: "z" }, userEvent: "input.type" });
  assert.deepEqual(seen, ["zold"]);
});

test("a change with no user event (comment toggle) calls onChange; setText doesn't", () => {
  const seen = [];
  const { editor } = make("old", (t) => seen.push(t));
  editor.view.dispatch({ changes: { from: 0, insert: "# " } });
  assert.deepEqual(seen, ["# old"]);
  editor.setText("fresh");
  assert.deepEqual(seen, ["# old"]);
});

test("read-only refuses typing", () => {
  const { div, editor } = make("a");
  editor.setReadOnly(true);
  assert.equal(editor.view.state.readOnly, true);
  assert.equal(div.querySelector(".cm-content").getAttribute("contenteditable"), "false");
  editor.setReadOnly(false);
  assert.equal(editor.view.state.readOnly, false);
  assert.equal(div.querySelector(".cm-content").getAttribute("contenteditable"), "true");
});

test("a span past the end is clamped", () => {
  const { div, editor } = make("l1\nl2\nl3");
  editor.highlight([2, 9]);
  assert.deepEqual(blocked(div), ["l2", "l3"]);
  editor.highlight([7, 9]);
  assert.deepEqual(blocked(div), []);
});

test("the bundle is self-contained and makes no requests", () => {
  const file = join(dirname(fileURLToPath(import.meta.url)), "../dist/js/editor.js");
  assert.ok(existsSync(file));
  const src = readFileSync(file, "utf8");
  assert.ok(statSync(file).size < 600000, "under 600 kB");
  assert.doesNotMatch(src, /\bimport\s*\(/, "no dynamic import");
  assert.doesNotMatch(src, /(^|[;}])\s*import\s*[\w{*"']/, "no import statement");
  assert.doesNotMatch(src, /(^|[;}])\s*export\s*[\w{*]+[^;]*\bfrom\s*["']/, "no re-export from");
  assert.doesNotMatch(src, /\bfrom\s*["'](\.|[a-z@])/, "no module specifier");
  assert.doesNotMatch(src, /\bfetch\s*\(/, "no fetch");
});

test("highlight scrolls only when the span changed since the last call", () => {
  const { editor } = make(FIVE);
  const scrolls = [];
  const dispatch = editor.view.dispatch.bind(editor.view);
  editor.view.dispatch = (...args) => {
    const spec = args[0];
    const n = (spec && spec.effects ? [].concat(spec.effects) : []).filter((e) => e.value && e.value.range && "yMargin" in e.value).length;
    scrolls.push(n);
    return dispatch(...args);
  };
  editor.highlight([2, 3]);
  editor.highlight([2, 3]);
  editor.highlight([3, 4]);
  assert.deepEqual(scrolls, [1, 0, 1]);
});

test("highlight brings the whole block into view, centred when it fits", () => {
  const { editor } = make(FIVE);
  const seen = [];
  const dispatch = editor.view.dispatch.bind(editor.view);
  editor.view.dispatch = (...args) => {
    seen.push(...(args[0] && args[0].effects ? [].concat(args[0].effects) : []).filter((e) => e.value && e.value.range && "yMargin" in e.value).map((e) => e.value));
    return dispatch(...args);
  };
  Object.defineProperty(editor.view.scrollDOM, "clientHeight", { value: 100000, configurable: true }); // jsdom has no layout
  editor.highlight([2, 4]);
  const doc = editor.view.state.doc;
  assert.equal(seen[0].range.from, doc.line(2).from);
  assert.equal(seen[0].range.to, doc.line(4).to);
  assert.equal(seen[0].y, "center");
  Object.defineProperty(editor.view.scrollDOM, "clientHeight", { value: 1, configurable: true });
  editor.highlight([1, 5]);
  assert.equal(seen[1].y, "start");
  assert.ok(seen[1].yMargin > 0);
});

test("a read-only editor is a tab stop", () => {
  const { div, editor } = make("a");
  const content = div.querySelector(".cm-content");
  editor.setReadOnly(true);
  assert.equal(content.getAttribute("tabindex"), "0");
  assert.equal(content.getAttribute("contenteditable"), "false");
  assert.ok(content.getAttribute("aria-label"));
  editor.setReadOnly(false);
  assert.equal(content.getAttribute("contenteditable"), "true");
});

test("the editor uses the surface colour and JetBrains Mono, and oneDark does not win", () => {
  const { div } = make("a");
  // jsdom resolves the real cascade, so this fails when oneDark's #282c34 wins.
  const scroller = div.querySelector(".cm-scroller");
  assert.match(getComputedStyle(scroller).fontFamily, /^"?JetBrains Mono"?/);
  assert.equal(getComputedStyle(div.querySelector(".cm-editor")).backgroundColor.replace(/\s/g, ""), "rgb(15,21,34)");
  assert.equal(getComputedStyle(div.querySelector(".cm-gutters")).backgroundColor.replace(/\s/g, ""), "rgb(15,21,34)");
});

test("the active line and its gutter cell are marked", () => {
  const { div } = make("a\nb");
  assert.ok(div.querySelector(".cm-activeLine"), "active line");
  assert.ok(div.querySelector(".cm-activeLineGutter"), "active line gutter");
});
