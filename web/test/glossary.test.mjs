// Home's eight glossary cards, filled in at build time from words.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { glossaryHtml } from "../glossary.mjs";
import { named, TERMS } from "../dist/js/words.js";
import { EC2_ROOF, GUARD_POST, NAT_BOOTH, PUBLIC_TOP, TOWN_GATE, VPC_FLOOR } from "../dist/js/palette.js";
import { LIGHT } from "../dist/js/look.js";
import { css, declared, ratio, vars } from "./css.mjs";

const CARDS = [
  ["vpc", "Your own private network. Everything else sits inside it.", VPC_FLOOR.edge],
  ["subnet", "A range of addresses inside the VPC. A public subnet has a route to the internet.", PUBLIC_TOP.edge],
  ["instance", "A virtual server. Every connection starts or ends at one.", EC2_ROOF.top],
  ["securityGroup", "A firewall at each EC2 instance's door. It lets in only what its rules allow, and replies always get back out.", LIGHT.anything.colour],
  ["networkAcl", "A firewall around the whole subnet, like a fence around the neighbourhood. It checks traffic both ways, replies included.", GUARD_POST.top],
  ["routeTable", "Tells a subnet where to send traffic. No route, no road out.", declared("svg.iso .road.local .road-bed", "stroke")],
  ["internetGateway", "Connects the VPC to the internet. Traffic can start from either side.", TOWN_GATE.top],
  ["natGateway", "A one-way exit. Private servers can reach the internet, but the internet can't start connections in.", NAT_BOOTH.top],
];

const html = glossaryHtml();
const items = [...html.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]);

test("a list of eight cards, in order", () => {
  assert.match(html, /^<ul class="glossary">/);
  assert.equal(items.length, 8);
});

for (const [i, [term, line, colour]] of CARDS.entries()) {
  test(`card ${i + 1}: ${term}`, () => {
    const card = items[i];
    const h3 = card.match(/<h3>([\s\S]*?)<\/h3>/)[1];
    const text = (h) => h.replace(/<[^>]+>/g, "");
    const aws = h3.match(/<span class="aws">([^<]*)<\/span>/);
    assert.ok(aws, "an .aws span");
    assert.equal(aws[1], TERMS[term].aws);
    const an = h3.match(/<span class="analogy">((?:<span class="sr-only">[()]<\/span>|[^<])*)<\/span>/);
    assert.ok(an, "an .analogy span");
    assert.equal(an[1].replace(/<span class="sr-only">[()]<\/span>/g, ""), TERMS[term].analogy);
    assert.match(an[1], /^<span class="sr-only">\(<\/span>.*<span class="sr-only">\)<\/span>$/);
    assert.equal(text(h3).replace(/\s+/g, " "), named(term));
    assert.ok(card.includes(`<p>${line.replace(/'/g, "&#39;")}</p>`) || card.includes(`<p>${line}</p>`), card);
    const chip = card.match(/<span class="chip" style="background:(#[0-9a-fA-F]{6})"><\/span>/);
    assert.ok(chip, "a chip with a 6-digit hex");
    assert.equal(chip[1].toLowerCase(), colour.toLowerCase());
  });
}

test("the route table chip equals the local road bed", () => {
  const chip = items[5].match(/background:(#[0-9a-fA-F]{6})/)[1];
  assert.equal(chip.toLowerCase(), declared("svg.iso .road.local .road-bed", "stroke").toLowerCase());
});

test("no script and no style but the chip colours", () => {
  assert.doesNotMatch(html, /<script/);
  const styles = [...html.matchAll(/style="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(styles.length, 8);
  for (const s of styles) assert.match(s, /^background:#[0-9a-fA-F]{6}$/);
});

test("every chip reads on a card: at least 3:1 on --surface", () => {
  for (const [, , colour] of CARDS) {
    const r = ratio(colour, vars()["--surface"]);
    assert.ok(r >= 3, `${colour}: ${r.toFixed(2)}`);
  }
});

test("all eight chip colours are different", () => {
  const chips = [...html.matchAll(/background:(#[0-9a-fA-F]{6})/g)].map((m) => m[1].toLowerCase());
  assert.equal(chips.length, 8);
  assert.equal(new Set(chips).size, 8, chips.join(" "));
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const MIN = 47; // RGB distance: the closest pair is VPC (#8B7BE0) vs IGW (#A99CF0), 47.4
  for (let i = 0; i < chips.length; i++) for (let j = i + 1; j < chips.length; j++) {
    const d = Math.hypot(...rgb(chips[i]).map((v, k) => v - rgb(chips[j])[k]));
    assert.ok(d >= MIN, `${chips[i]} vs ${chips[j]}: distance ${d.toFixed(1)}`);
  }
});

test(".glossary .analogy: dim, italic, smaller, on its own line, readable on --surface", () => {
  assert.equal(declared(".glossary .analogy", "color"), vars()["--text-dim"]);
  const rule = css.match(/\.glossary \.analogy\s*\{([^}]*)\}/)[1];
  assert.match(rule, /display:\s*block/);
  assert.match(rule, /font-style:\s*italic/);
  assert.match(rule, /font-size:\s*\.85em/);
  assert.ok(ratio(declared(".glossary .analogy", "color"), vars()["--surface"]) >= 4.5);
});

test(".sr-only hides visually but stays readable", () => {
  const rule = css.match(/\.sr-only\s*\{([^}]*)\}/)[1];
  assert.match(rule, /position:\s*absolute/);
  assert.match(rule, /clip:\s*rect\(0,\s*0,\s*0,\s*0\)/);
  assert.doesNotMatch(rule, /display:\s*none|visibility:\s*hidden/);
});

test("phones: .glossary is one compact list", () => {
  const block = css.match(/@media \(max-width: 600px\)\s*\{([\s\S]*?\n)\}/)[1];
  assert.match(block, /\.glossary\s*\{[^}]*background:\s*var\(--surface\)/);
  assert.match(block, /\.glossary\s*\{[^}]*border:\s*1px solid var\(--line\)/);
  assert.match(block, /\.glossary li\s*\{[^}]*padding:\s*12px 14px/);
  assert.match(block, /\.glossary li\s*\{[^}]*border:\s*0/);
  assert.match(block, /\.glossary li \+ li\s*\{[^}]*border-top:\s*1px solid var\(--line\)/);
  assert.match(block, /\.chip\s*\{[^}]*display:\s*inline-block/);
});

test("phones: the compact list keeps its rules inside .glossary, and the analogy stays on its own line", () => {
  const start = css.indexOf("@media (max-width: 600px)");
  const block = css.slice(start, css.indexOf("\n}\n", start));
  assert.match(block, /\.glossary \.chip \{/);
  assert.doesNotMatch(block, /^\s*\.chip\b/m);
  assert.doesNotMatch(block, /\.glossary \.analogy/);
  assert.match(css, /\.glossary \.analogy \{ display: block;/);
});
