import { test } from "node:test";
import assert from "node:assert/strict";
import { useDom } from "./dom.mjs";

useDom();
const { renderFileBar } = await import("../dist/js/filebar.js");

const NOOP = { pickDir() {}, pickFile() {}, addFile() {}, deleteFile() {} };
function bar(state, on = NOOP) {
  const root = document.createElement("div");
  renderFileBar(root, { dir: "", file: "main.tf", marked: null, readOnly: false, ...state }, on);
  return root;
}
const texts = (nodes) => [...nodes].map((n) => n.firstChild.textContent);
const MODULES = { "main.tf": "", "vars.tf": "", "modules/network/main.tf": "", "modules/network/ports.tf": "", "modules/web/main.tf": "" };

test("one-module project: no chips, tabs only", () => {
  const root = bar({ project: { "main.tf": "", "variables.tf": "" } });
  assert.equal(root.querySelectorAll(".chip").length, 0);
  assert.deepEqual(texts(root.querySelectorAll('[role="tab"]')), ["main.tf", "variables.tf"]);
});

test("chips read root then folder names; the picked one is pressed", () => {
  const picked = [];
  const root = bar({ project: MODULES, dir: "modules/web" }, { ...NOOP, pickDir: (d) => picked.push(d) });
  const chips = [...root.querySelectorAll(".chip")];
  assert.deepEqual(texts(chips), ["root", "network", "web"]);
  assert.deepEqual(chips.map((c) => c.getAttribute("aria-pressed")), ["false", "false", "true"]);
  chips[1].click();
  assert.deepEqual(picked, ["modules/network"]);
  assert.deepEqual(texts(root.querySelectorAll('[role="tab"]')), ["main.tf"]);
});

test("tabs follow the folder, mark the open file and pick by full path", () => {
  const picked = [];
  const root = bar({ project: MODULES, dir: "modules/network", file: "modules/network/ports.tf" }, { ...NOOP, pickFile: (p) => picked.push(p) });
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  assert.deepEqual(texts(tabs), ["main.tf", "ports.tf"]);
  assert.deepEqual(tabs.map((t) => t.getAttribute("aria-selected")), ["false", "true"]);
  tabs[0].click();
  assert.deepEqual(picked, ["modules/network/main.tf"]);
});

test("the marked file's tab and its module's chip carry the dot and its words", () => {
  const root = bar({ project: MODULES, dir: "modules/network", marked: "modules/network/ports.tf" });
  const marked = [...root.querySelectorAll(".marked")];
  assert.equal(marked.length, 2);
  assert.deepEqual(marked.map((m) => m.classList.contains("chip") || m.getAttribute("role")), [true, "tab"]);
  for (const m of marked) assert.match(m.textContent, /, holds the rule that stops this connection/);
  assert.match(marked[0].textContent, /^network/);
  assert.match(marked[1].textContent, /^ports\.tf/);
});

test("a root file marks the root chip", () => {
  const root = bar({ project: MODULES, marked: "main.tf" });
  assert.equal(root.querySelector(".chip.marked").firstChild.textContent, "root");
});

test("× deletes by full path", () => {
  const calls = [];
  const root = bar({ project: MODULES, dir: "modules/web" }, { ...NOOP, deleteFile: (p) => calls.push(p) });
  root.querySelector(".tab-x").click();
  assert.deepEqual(calls, ["modules/web/main.tf"]);
});

test("the trailing button (Hide) ends the chip row, or the tab row when there are no chips", () => {
  const hide = document.createElement("button");
  const withChips = bar({ project: MODULES, trailing: hide });
  assert.equal(hide.parentElement, withChips.querySelector(".chips"));
  assert.equal(hide, withChips.querySelector(".chips").lastElementChild);
  const plain = bar({ project: { "main.tf": "" }, trailing: hide });
  assert.equal(hide.parentElement, plain.querySelector(".tabrow"));
  assert.equal(plain.querySelector(".add-file"), null, "+ File lives in the tools row, not the bar");
});

test("read-only: no + File, no ×", () => {
  const root = bar({ project: MODULES, readOnly: true });
  assert.equal(root.querySelector(".tab-x"), null);
  assert.equal(root.querySelectorAll('[role="tab"]').length, 2);
});

test("no bare .chip rule: the glossary swatch must not size the module chips", async () => {
  const { css } = await import("./css.mjs");
  const bare = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1].split(",").map((s) => s.trim())).filter((s) => s === ".chip");
  assert.deepEqual(bare, []);
});
