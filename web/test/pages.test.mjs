// Both pages come from one template, so they can't drift apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { renderPage } from "../pages.mjs";
import { STALE_WORDS } from "../dist/js/words.js";

const here = dirname(fileURLToPath(import.meta.url));
const template = readFileSync(join(here, "..", "page.html"), "utf8");
const live = renderPage(template, "live");
const examples = renderPage(template, "examples");
const FOOTER = "Shows only what your Terraform can prove: whether traffic is allowed, and where it stops. It doesn't measure load, speed or cost.";
const TAGLINE = "Every trip is a connection attempt. A red ✕ marks where it stops.";

test("main page is live and editable", () => {
  assert.ok(live.includes('data-mode="live"'));
  assert.ok(live.includes('<a href="index.html" class="here">Your Terraform</a>'));
  assert.ok(!live.includes('id="examples"'));
});

test("examples page has the menu and is marked examples", () => {
  assert.ok(examples.includes('data-mode="examples"'));
  assert.ok(examples.includes('<select id="examples"'));
  assert.ok(examples.includes('<a href="examples.html" class="here">Examples</a>'));
  assert.match(examples, /<title>Examples: /);
});

test("both pages share the same body apart from the marked spots", () => {
  for (const page of [live, examples]) {
    assert.ok(!page.includes("{{"));
    assert.ok(page.includes(FOOTER));
    assert.ok(page.includes(TAGLINE));
  }
});

test("pages use no leftover words", () => {
  for (const page of [live, examples]) assert.doesNotMatch(page.replace(/<[^>]+>/g, " "), STALE_WORDS);
});

// Every string and template literal in the compiled scripts, comments left
// out: TypeScript's own parser finds them, so a quote inside a regex or a
// "//" inside a string can't fool the scan.
function literals(code) {
  const out = [];
  const visit = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n)
      || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile("x.js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
  return out;
}

test("compiled scripts use no leftover words in their strings", () => {
  const dir = join(here, "..", "dist", "js");
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.ok(files.length > 5, "the scripts are built");
  for (const file of files) {
    for (const text of literals(readFileSync(join(dir, file), "utf8"))) {
      assert.doesNotMatch(text, STALE_WORDS, `${file}: ${JSON.stringify(text)}`);
    }
  }
});

test("the site is called CloudVane", () => {
  for (const page of [live, examples]) {
    assert.match(page, /<title>[^<]*CloudVane[^<]*<\/title>/);
    assert.match(page, /<h1>CloudVane<\/h1>/);
  }
});

test("the map's header row has the City | Plain switch, Replay and a five-row legend", () => {
  for (const page of [live, examples]) {
    assert.match(page, /<button type="button" id="mode-city" aria-pressed="true">City<\/button>/);
    assert.match(page, /<button type="button" id="mode-plain" aria-pressed="false">Plain<\/button>/);
    assert.match(page, /<button type="button" id="replay"[^>]*hidden>/);
    const legend = page.match(/<details class="legend">([\s\S]*?)<\/details>/);
    assert.ok(legend, "a collapsible legend");
    assert.equal(legend[1].match(/<div><svg /g).length, 5);
    for (const words of ["Two-way road", "One-way road (NAT gateway)", "Low fence", "Fence + guard", "Turnstile lights"]) {
      assert.ok(legend[1].includes(`<b>${words}</b>`), words);
    }
    const fenceRow = legend[1].split("<div>").find((row) => row.includes("<b>Fence + guard</b>"));
    assert.ok(fenceRow.includes("network ACL (fence)"), fenceRow);
  }
});

test("the map has +, − and Fit buttons in its corner, each labelled", () => {
  for (const page of [live, examples]) {
    const area = page.slice(page.indexOf('<div class="map-scroll">'), page.indexOf('<div id="board"'));
    assert.match(area, /<button type="button" id="zoom-in" aria-label="Zoom in"[^>]*>\+<\/button>/);
    assert.match(area, /<button type="button" id="zoom-out" aria-label="Zoom out"[^>]*>−<\/button>/);
    assert.match(area, /<button type="button" id="zoom-fit" aria-label="Fit the whole map"[^>]*>Fit<\/button>/);
  }
});

test("the map is a group, so screen readers reach its buttons", () => {
  assert.match(live, /<svg id="map"[^>]*role="group"/);
});

test("the page loads its styles and script with the build version", () => {
  const page = renderPage(template, "live", "abc1234567");
  assert.ok(page.includes('href="style.css?v=abc1234567"'));
  assert.ok(page.includes('src="js/main.js?v=abc1234567"'));
});
