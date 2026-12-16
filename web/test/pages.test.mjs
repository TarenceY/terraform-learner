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

test("pages use no city words", () => {
  for (const page of [live, examples]) assert.doesNotMatch(page.replace(/<[^>]+>/g, " "), CITY_WORDS);
});

test("the map is a group, so screen readers reach its buttons", () => {
  assert.match(live, /<svg id="map"[^>]*role="group"/);
});

test("the page loads its styles and script with the build version", () => {
  const page = renderPage(template, "live", "abc1234567");
  assert.ok(page.includes('href="style.css?v=abc1234567"'));
  assert.ok(page.includes('src="js/main.js?v=abc1234567"'));
});
