// Both pages come from one template, so they can't drift apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderPage } from "../pages.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const template = readFileSync(join(here, "..", "page.html"), "utf8");
const live = renderPage(template, "live");
const examples = renderPage(template, "examples");
const FOOTER = "Shows only what your Terraform can prove: whether traffic is allowed, and where it stops. It doesn't measure load, speed or cost.";
const TAGLINE = "Every trip is a connection attempt. A red ✕ marks where it stops.";
const CITY_WORDS = /\b(doors?|guards?|roads?|cars?|districts?|city|cities|buildings?|streets?|bridges?)\b/i;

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

// The map's header row is the exception: the City | Plain switch and the
// legend's words (two-way road, guard post) come from the city view's
// design, so the check skips that row and still covers the rest.
const withoutMapHead = (page) => {
  const start = page.indexOf('<div class="map-head">');
  const end = page.indexOf('<div class="map-scroll">');
  assert.ok(start > 0 && end > start, "the map's header row sits just above the map");
  return page.slice(0, start) + page.slice(end);
};

test("pages use no city words outside the map's header row", () => {
  for (const page of [live, examples]) assert.doesNotMatch(withoutMapHead(page).replace(/<[^>]+>/g, " "), CITY_WORDS);
});

test("the map's header row has the City | Plain switch, Replay and a five-row legend", () => {
  for (const page of [live, examples]) {
    assert.match(page, /<button type="button" id="mode-city" aria-pressed="true">City<\/button>/);
    assert.match(page, /<button type="button" id="mode-plain" aria-pressed="false">Plain<\/button>/);
    assert.match(page, /<button type="button" id="replay"[^>]*hidden>/);
    const legend = page.match(/<details class="legend">([\s\S]*?)<\/details>/);
    assert.ok(legend, "a collapsible legend");
    assert.equal(legend[1].match(/<div><svg /g).length, 5);
    for (const words of ["Two-way road", "One-way road", "Low picket fence", "Metal fence + guard post", "Turnstile lights"]) {
      assert.ok(legend[1].includes(`<b>${words}</b>`), words);
    }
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
