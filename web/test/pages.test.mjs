// Two pages, Examples and Your Terraform, filled in from page.html; Home from home.html.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { explorerPages, navHtml, renderPage } from "../pages.mjs";
import { EXAMPLES } from "../dist/js/sources.js";
import { STALE_WORDS } from "../dist/js/words.js";
import { TOWN_GATE } from "../dist/js/palette.js";
import { LIGHT } from "../dist/js/look.js";
import { declared } from "./css.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "..", "dist");
const template = readFileSync(join(here, "..", "page.html"), "utf8");
const pages = explorerPages(template, "abc1234567", EXAMPLES);
const page = pages["explore.html"];
const examplesPage = pages["examples.html"];
const learnPage = pages["learn.html"];
const BRAND = '<h1><a href="index.html" class="brand"><img src="brand/cloudvane-logo.svg" alt="CloudVane" height="32"></a></h1>';
const FOOTER = "CloudVane shows only what your Terraform can prove: whether traffic is allowed, and where it stops. It doesn't measure load, speed or cost.";

test("each page marks itself in the nav: Home · Learn · Examples · Your Terraform", () => {
  const links = (html) => [...html.match(/<nav aria-label="Sections">([\s\S]*?)<\/nav>/)[1].matchAll(/<a href="([^"]+)"([^>]*)>([^<]+)<\/a>/g)].map((m) => [m[1], m[3], m[2]]);
  for (const [html, here] of [[page, "Your Terraform"], [examplesPage, "Examples"], [learnPage, "Learn"]]) {
    const nav = links(html);
    assert.deepEqual(nav.map((l) => l[1]), ["Home", "Learn", "Examples", "Your Terraform"]);
    assert.deepEqual(nav.map((l) => l[0]), ["index.html", "learn.html", "examples.html", "explore.html"]);
    for (const [, label, attrs] of nav) {
      assert.equal(attrs.includes('class="here"') && attrs.includes('aria-current="page"'), label === here, label);
    }
  }
  assert.ok(!page.includes("<textarea"));
});

test("the page fills every placeholder and keeps the footer", () => {
  for (const html of [page, examplesPage]) {
    assert.ok(!html.includes("{{"));
    assert.ok(html.includes(FOOTER));
  }
  assert.throws(() => renderPage("{{NOPE}}", "v"), /unknown placeholder/);
});

test("only Examples has the picker, listing the five examples", () => {
  assert.ok(!page.includes('id="source-pick"'));
  const header = examplesPage.match(/<header>([\s\S]*?)<\/header>/);
  assert.ok(header, "a header");
  const select = header[1].match(/<select id="source-pick"[^>]*aria-label="Example to show"[^>]*>([\s\S]*?)<\/select>/);
  assert.ok(select, "#source-pick in the header");
  const options = [...select[1].matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(options, ["three-tier", "guarded-db", "nacl-trap", "broken-net", "three-tier-modules"].map((n) => [n, n]));
});

test("the editor has a filebar, Copy to edit (hidden) and Hide", () => {
  for (const html of [page, examplesPage]) {
    assert.match(html, /<div id="editor"/);
    assert.match(html, /<div id="filebar" class="filebar"><\/div>/);
    assert.match(html, /<button type="button" id="copy-to-edit"[^>]*hidden>Copy to edit<\/button>/);
    assert.match(html, /<button type="button" id="toggle-code"/);
    assert.match(html, /<button type="button" id="show-code"[^>]*hidden>/);
  }
});

test("Your Terraform has the starting card, hidden, linking to examples.html", () => {
  const card = page.match(/<div id="start-card" class="start-card" hidden>([\s\S]*?)<\/div>/);
  assert.ok(card, "a hidden start card");
  assert.ok(page.indexOf('id="start-card"') > page.indexOf('class="map"'), "inside .map");
  assert.match(card[1], /<h2>Your Terraform<\/h2>/);
  assert.ok(card[1].includes("New here? See how CloudVane reads a network in the examples."));
  assert.ok(card[1].includes('<a class="button" href="examples.html">Open examples →</a>'));
  assert.ok(card[1].includes("Then try your own: paste or type your Terraform into the editor on the left."));
  assert.ok(!examplesPage.includes('id="start-card"'));
});

test("the starting card sits on the map itself, not over the connections", () => {
  const scroll = page.indexOf('<div class="map-scroll">');
  const card = page.indexOf('id="start-card"');
  assert.ok(scroll > -1 && card > scroll, "inside .map-scroll");
  assert.ok(card < page.indexOf('id="connections"'), "before the connections");
  const css = readFileSync(join(here, "..", "style.css"), "utf8");
  const rule = css.match(/\.start-card\s*\{([^}]*)\}/)[1];
  assert.match(rule, /max-height:\s*calc\(100% - 32px\)/, "never taller than the map");
  assert.match(rule, /overflow-y:\s*auto/, "scrolls on a short screen");
});

test("Your Terraform's starting card offers Import folder", () => {
  const card = page.match(/<div id="start-card"[\s\S]*?<\/div>/)[0];
  assert.match(card, /<button type="button" id="import-folder"[^>]*>Import folder<\/button>/);
  const tools = page.match(/<div id="editor-tools"[\s\S]*?<\/div>/)[0];
  assert.match(tools, /<button type="button" id="import-folder-bar"[^>]*>Import folder<\/button>/);
  assert.match(tools, /<button type="button" id="add-file-bar"[^>]*>\+ File<\/button>/);
  const head = page.match(/<div class="editor-head">[\s\S]*?<\/div>\s*<div id="read-only-note"/)[0];
  assert.doesNotMatch(head, /Import folder/);
  assert.ok(page.indexOf('id="editor-tools"') > page.indexOf('id="editor"'), "tools row sits below the code");
  assert.match(page, /<input type="file" id="import-input" webkitdirectory multiple hidden>/);
});

test("Examples has no Import folder", () => {
  assert.doesNotMatch(examplesPage, /Import folder|import-input|editor-tools|add-file-bar/);
});

test("the build copies each example as a folder with files.json", () => {
  const dir = join(dist, "examples", "three-tier");
  assert.ok(existsSync(join(dir, "main.tf")));
  assert.ok(!existsSync(join(dist, "examples", "three-tier.tf")), "no flat copy");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "files.json"), "utf8")), ["main.tf"]); // the lock file is not kept
  assert.ok(!existsSync(join(dir, ".terraform.lock.hcl")));
  for (const name of ["guarded-db", "nacl-trap", "broken-net", "three-tier-modules"]) assert.ok(existsSync(join(dist, "examples", name, "files.json")));
});

test("Learn has the lesson above its code, and nothing of the other pages'", () => {
  assert.match(learnPage, /<body data-page="learn">/);
  assert.match(learnPage, /<title>Learn · CloudVane: see where your traffic stops<\/title>/);
  const lesson = learnPage.indexOf('id="lesson"');
  assert.ok(lesson > learnPage.indexOf('class="editor"') && lesson < learnPage.indexOf('class="editor-head"'));
  assert.doesNotMatch(learnPage, /source-pick|start-card|import-folder|add-file-bar|\{\{/);
  for (const html of [page, examplesPage]) assert.ok(!html.includes('id="lesson"'));
  assert.ok(existsSync(join(dist, "learn.html")));
});

test("each page sets its body's data-page", () => {
  assert.match(page, /<body data-page="yours">/);
  assert.match(examplesPage, /<body data-page="examples">/);
});

test("the map toolbar reads 3D, 2D, −, +, Fit, Replay, Legend in that order", () => {
  const marks = ['id="mode-city"', 'id="mode-plain"', 'id="zoom-out"', 'id="zoom-in"', 'id="zoom-fit"', 'id="replay"', 'class="legend"'];
  const at = marks.map((m) => page.indexOf(m));
  for (let i = 0; i < at.length; i++) assert.ok(at[i] > 0, marks[i]);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], `${marks[i - 1]} before ${marks[i]}`);
  assert.match(page, /<button type="button" id="mode-city" aria-pressed="true">3D<\/button>/);
  assert.match(page, /<button type="button" id="mode-plain" aria-pressed="false">2D<\/button>/);
  assert.match(page, /<button type="button" id="zoom-out" aria-label="Zoom out"[^>]*>−<\/button>/);
  assert.match(page, /<button type="button" id="zoom-in" aria-label="Zoom in"[^>]*>\+<\/button>/);
  assert.match(page, /<button type="button" id="zoom-fit" aria-label="Fit the whole map"[^>]*>Fit<\/button>/);
  assert.match(page, /<button type="button" id="replay"[^>]*hidden>/);
});

test("connections sit under the map and hold Add a connection", () => {
  const scroll = page.indexOf('class="map-scroll"');
  const connections = page.indexOf('id="connections"');
  assert.ok(scroll > 0 && connections > scroll, "#connections after .map-scroll");
  assert.ok(page.indexOf('class="connections-body"') > connections);
  const add = page.indexOf('<details class="add">');
  assert.ok(add > page.indexOf('class="connections-body"'), "Add a connection after the table");
  assert.ok(page.indexOf('id="custom"') > connections);
  assert.match(page, /<details class="add">\s*<summary>Add a connection<\/summary>/);
  assert.match(page, /<button type="submit">Add connection<\/button>/);
});

test("the What changed line sits above the connections, outside the part each redraw rebuilds", () => {
  for (const html of [page, examplesPage]) {
    const line = html.indexOf('<p id="changes" class="changes" role="status"></p>');
    assert.ok(line > html.indexOf('id="connections"'), "inside #connections");
    assert.ok(line < html.indexOf('class="connections-body"'), "before the table");
  }
});

test("the panel is the selected connection", () => {
  assert.match(page, /<aside id="panel"[^>]*aria-label="Selected connection"/);
});

test("the page uses no leftover words", () => {
  assert.doesNotMatch(page.replace(/<[^>]+>/g, " "), STALE_WORDS);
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
  const dir = join(dist, "js");
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.ok(files.length > 5, "the scripts are built");
  for (const file of files) {
    for (const text of literals(readFileSync(join(dir, file), "utf8"))) {
      assert.doesNotMatch(text, STALE_WORDS, `${file}: ${JSON.stringify(text)}`);
    }
  }
});

test("the site is called CloudVane", () => {
  assert.match(page, /<title>[^<]*CloudVane[^<]*<\/title>/);
  assert.ok(page.includes(BRAND));
});

test("every page has the favicon", () => {
  const icon = '<link rel="icon" href="favicon.svg" type="image/svg+xml">';
  assert.ok(page.includes(icon));
  assert.ok(home.includes(icon));
});

test("the header's logo is the brand file, unchanged", () => {
  for (const html of [page, home]) {
    const img = html.match(/<header>[\s\S]*?<img ([^>]*)>/)[1];
    assert.match(img, /src="brand\/cloudvane-logo\.svg"/);
    assert.match(img, /alt="CloudVane"/);
    assert.match(img, /height="32"/);
  }
  assert.equal(
    readFileSync(join(dist, "brand", "cloudvane-logo.svg"), "utf8"),
    readFileSync(join(here, "..", "..", "docs", "brand", "cloudvane-logo.svg"), "utf8"),
  );
});

test("the legend keeps its six rows", () => {
  const legend = page.match(/<details class="legend">([\s\S]*?)<\/details>/);
  assert.ok(legend, "a collapsible legend");
  assert.equal(legend[1].match(/<div><svg /g).length, 6);
  for (const words of ["Internet gateway (town gate)", "Two-way road", "One-way road (NAT gateway)", "Low fence", "Fence and guard", "Turnstile lights"]) {
    assert.ok(legend[1].includes(`<b>${words}</b>`), words);
  }
  const fenceRow = legend[1].split("<div>").find((row) => row.includes("<b>Fence and guard</b>"));
  assert.ok(fenceRow.includes("network ACL (fence)"), fenceRow);
});

test("the map is a group, so screen readers reach its buttons", () => {
  assert.match(page, /<svg id="map"[^>]*role="group"/);
});

test("the page loads its styles and script with the build version", () => {
  assert.ok(page.includes('href="style.css?v=abc1234567"'));
  assert.ok(page.includes('src="js/main.js?v=abc1234567"'));
});

test("the page loads nothing from other sites", () => {
  assert.doesNotMatch(page, /src="http/);
  assert.doesNotMatch(page, /href="http/);
});

test("examples.html is a real page, not a redirect", () => {
  const built = readFileSync(join(dist, "examples.html"), "utf8");
  assert.doesNotMatch(built, /http-equiv="refresh"/);
  assert.ok(built.includes('id="source-pick"'));
  assert.ok(built.includes('<script type="module" src="js/main.js'));
  assert.match(built, /<title>Examples · CloudVane[^<]*<\/title>/);
  assert.doesNotMatch(built, /\{\{/);
});

test("the built Your Terraform page is the template filled in", () => {
  const built = readFileSync(join(dist, "explore.html"), "utf8");
  assert.ok(!built.includes('id="source-pick"'));
  assert.ok(built.includes('id="start-card"'));
  assert.match(built, /<title>Your Terraform · CloudVane[^<]*<\/title>/);
  assert.doesNotMatch(built, /\{\{/);
});

test("the legend's swatches match the map", () => {
  const legend = page.match(/<details class="legend">([\s\S]*?)<\/details>/)[1];
  const rowOf = (words) => legend.split("<div>").find((r) => r.includes(`<b>${words}</b>`));
  const attr = (tag, name) => tag.match(new RegExp(`${name}="([^"]+)"`))[1];
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  const turn = rowOf("Turnstile lights");
  const box = turn.match(/<rect [^>]*>/)[0];
  assert.ok(same(attr(box, "fill"), declared("svg.iso .turnstile-box", "fill")), box);
  assert.ok(same(attr(box, "stroke"), declared("svg.iso .turnstile-box", "stroke")), box);
  const lamps = [...turn.matchAll(/<circle [^>]*>/g)].map((m) => attr(m[0], "fill"));
  assert.deepEqual(lamps, [LIGHT.anything.colour, LIGHT.nothing.colour]);
  for (const m of turn.matchAll(/<text [^>]*>/g)) assert.ok(same(attr(m[0], "fill"), "#0A0E17"), m[0]);

  const igw = rowOf("Internet gateway (town gate)");
  assert.ok(same(attr(igw.match(/<path [^>]*>/)[0], "stroke"), declared("svg.iso .road.igw .road-bed", "stroke")));
  const faces = Object.values(TOWN_GATE).map((c) => c.toLowerCase());
  const gateRects = [...igw.matchAll(/<rect [^>]*>/g)].map((m) => attr(m[0], "fill").toLowerCase());
  assert.equal(gateRects.length, 3);
  for (const f of gateRects) assert.ok(faces.includes(f), f);

  const local = rowOf("Two-way road");
  assert.ok(same(attr(local.match(/<path [^>]*>/)[0], "stroke"), declared("svg.iso .road.local .road-bed", "stroke")));
  const nat = rowOf("One-way road (NAT gateway)");
  assert.ok(same(attr(nat.match(/<path [^>]*>/)[0], "stroke"), declared("svg.iso .road.nat .road-bed", "stroke")));
});

test("the legend paints no light-world colour", () => {
  const legend = page.match(/<details class="legend">([\s\S]*?)<\/details>/)[1];
  assert.doesNotMatch(legend, /#ffffff|#fff\b|#0e7490|#6d28d9|#334155/i);
});

// --- the home page (home.html) ---
import { glossaryHtml } from "../glossary.mjs";
const homeTemplate = readFileSync(join(here, "..", "home.html"), "utf8");
const home = renderPage(homeTemplate, "abc1234567", { MAP: '<svg class="iso home-map"></svg>', GLOSSARY: glossaryHtml(), NAV: navHtml("home") });
// the screen-reader brackets are spans of their own; read them as part of the text
const homeText = home.replace(/<span class="sr-only">([^<]*)<\/span>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const GITHUB = "https://github.com/TarenceY/terraform-learner";

test("the home page says what the spec says, in order", () => {
  const lines = [
    "Learn AWS networking with Terraform",
    "See where your AWS traffic stops, and why.",
    "Paste or import your Terraform. CloudVane draws your network as a small town, follows every connection the way AWS checks it, and points to the line that blocks one.",
    "Start the first lesson",
    "Open the explorer",
    "No AWS account · nothing is deployed · runs in your browser",
    "Examples · three-tier",
    "The three-tier example", "drawn by CloudVane.",
    "01", "Paste your Terraform", "02", "See every connection", "03", "Find the line", "04", "Bring the whole project",
    "Every AWS term has a place in town.",
    "The AWS name always comes first; the town name helps it stick.",
    "VPC (town)",
    "NAT gateway (exit booth)",
    "Paste your Terraform and see where your traffic stops.",
    "Open the explorer",
    FOOTER,
    "Source on GitHub",
  ];
  let at = -1;
  for (const line of lines) {
    const next = homeText.indexOf(line, at + 1);
    assert.ok(next > at, `"${line}" missing or out of order`);
    at = next;
  }
});

test("the header sends beginners to the first lesson", () => {
  const header = home.match(/<header>([\s\S]*?)<\/header>/)[1];
  assert.ok(header.includes('<a class="button primary" href="learn.html">Start the first lesson</a>'));
});

test("Home offers the first lesson, then the explorer; the picture links to its example", () => {
  assert.match(home, /<p class="home-actions">\s*<a class="button primary" href="learn.html">Start the first lesson<\/a>\s*<a class="button" href="explore.html">Open the explorer<\/a>\s*<\/p>/);
  assert.ok(home.includes('<figcaption><a href="examples.html#three-tier">The three-tier example</a>, drawn by CloudVane.</figcaption>'));
});

test("the footer has the symbol and the source link", () => {
  const footer = home.match(/<footer[\s\S]*?<\/footer>/)[0];
  assert.ok(footer.includes('<img src="brand/cloudvane-symbol.svg" alt=""'));
  assert.ok(footer.includes(`<a href="${GITHUB}">Source on GitHub</a>`));
  assert.ok(footer.includes(FOOTER));
});

test("no play button or clip", () => {
  assert.doesNotMatch(home, /<video/);
  assert.doesNotMatch(home, /aria-label="[^"]*(play|pause)/i);
  assert.doesNotMatch(homeText, /12 s loop|sandbox|architecture/i);
});

function outsideRequests(html) {
  const bad = [];
  if (/<script/i.test(html)) bad.push("script");
  if (/pyodide/i.test(html)) bad.push("pyodide");
  if (/src="(https?:)?\/\//.test(html)) bad.push("outside src");
  if (/<link[^>]*href="(https?:)?\/\//.test(html)) bad.push("outside link href");
  if (/@import/.test(html)) bad.push("@import");
  if (/url\(\s*["']?(https?:)?\/\//.test(html)) bad.push("url(http");
  for (const m of html.matchAll(/<(\w+)[^>]*\shref="(https?:[^"]*)"/g)) {
    if (m[1] !== "a" || m[2] !== GITHUB) bad.push(`href ${m[2]}`);
  }
  return bad;
}

test("the home page runs no script and loads nothing from other sites", () => {
  assert.deepEqual(outsideRequests(home), []);
  assert.deepEqual(outsideRequests(readFileSync(join(dist, "index.html"), "utf8")), []);
  assert.deepEqual(outsideRequests(readFileSync(join(here, "..", "style.css"), "utf8")), []);
});

test("the home page loads its styles with the build version", () => {
  assert.ok(home.includes('href="style.css?v=abc1234567"'));
});

test("the home page uses no leftover words", () => {
  assert.doesNotMatch(homeText, STALE_WORDS);
});

test("the home page keeps the site's name and footer", () => {
  assert.ok(home.includes(BRAND));
  assert.ok(home.includes(FOOTER));
  assert.match(home, /<title>[^<]*CloudVane[^<]*<\/title>/);
  assert.ok(!home.includes("{{"));
});

test("every page links to the others", () => {
  const all = { Home: "index.html", Learn: "learn.html", Examples: "examples.html", "Your Terraform": "explore.html" };
  for (const [html, here] of [[home, "Home"], [learnPage, "Learn"], [examplesPage, "Examples"], [page, "Your Terraform"]]) {
    for (const [label, href] of Object.entries(all)) {
      assert.ok(html.includes(`<a href="${href}"`) && html.includes(`>${label}</a>`), `${here} links to ${label}`);
    }
  }
  assert.ok(home.includes('<a href="index.html" class="here" aria-current="page">Home</a>'));
});

test("renderPage fills given values and refuses unknown ones", () => {
  assert.equal(renderPage("a{{MAP}}b{{VERSION}}", "v1", { MAP: "<svg></svg>" }), "a<svg></svg>bv1");
  assert.throws(() => renderPage("{{NOPE}}"), /unknown placeholder \{\{NOPE\}\}/);
});

test("the built home page holds the real map", () => {
  const built = readFileSync(join(dist, "index.html"), "utf8");
  assert.ok(built.includes('class="iso home-map"'));
  assert.ok(built.includes('class="glossary"'));
  assert.ok(built.includes('class="city-gate"'));
  assert.ok(built.includes('role="img"'));
  assert.ok(!built.includes("{{"));
  assert.ok(!built.includes('http-equiv="refresh"'));
  assert.doesNotMatch(built, /<script/);
});

test("step 01 lists what to add, not a single main.tf", () => {
  assert.ok(homeText.includes("Add your VPC, subnets, route tables, security groups and EC2 instances. Nothing leaves your browser."));
  assert.ok(!homeText.includes("main.tf"));
});

test("the steps strip lays out any number of steps in one row from 960px", () => {
  const css = readFileSync(join(here, "..", "style.css"), "utf8");
  const wide = css.match(/@media \(min-width: 960px\)\s*\{([\s\S]*?)\n\}/)[1];
  const rule = wide.match(/\.home-steps\s*\{([^}]*)\}/);
  assert.ok(rule, ".home-steps in the 960px block");
  assert.match(rule[1], /grid-auto-flow:\s*column/);
  assert.match(rule[1], /grid-auto-columns:\s*minmax\(0, 1fr\)/);
  assert.doesNotMatch(rule[1], /repeat\(3/);
});

test("the home page stacks to one column under 960px", () => {
  const css = readFileSync(join(here, "..", "style.css"), "utf8");
  const wide = css.match(/@media \(min-width: 960px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(wide, "a min-width: 960px rule");
  const two = wide[1].match(/\.home-hero\s*\{[^}]*grid-template-columns:\s*([^;]+);/);
  assert.ok(two, "the hero sets its columns from 960px");
  assert.equal(two[1].trim().split(/\s+(?=minmax)/).length, 2, "two tracks");
  // Outside it, the hero has one track.
  const base = css.replace(wide[0], "").match(/\.home-hero\s*\{[^}]*grid-template-columns:\s*([^;]+);/);
  assert.ok(base, "a base .home-hero grid");
  assert.equal(base[1].trim(), "minmax(0, 1fr)");
});

test("the home picture takes no pointer: no hand cursor, no hover", () => {
  const css = readFileSync(join(here, "..", "style.css"), "utf8");
  assert.match(css, /svg\.home-map\s*\{[^}]*pointer-events:\s*none/);
});
