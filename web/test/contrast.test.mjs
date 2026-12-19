// New text must reach 4.5:1 on the light surfaces it sits on; focus rings 3:1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SURFACES, MAP_GROUND, ARRIVED } from "../dist/js/palette.js";

// Comments stripped, so a rule's selector list is exactly what precedes its brace.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [16, 8, 0]
    .map((s) => ((n >> s) & 255) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
}
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
function vars() {
  const out = {};
  for (const m of css.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]] = m[2];
  return out;
}
// The declared value of `prop` in the rule whose selector list contains `selector`.
function declared(selector, prop) {
  const v = vars();
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!m[1].split(",").map((s) => s.trim()).includes(selector)) continue;
    const d = m[2].match(new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;]+)`));
    if (!d) continue;
    const val = d[1].trim();
    const ref = val.match(/^var\((--[\w-]+)\)$/);
    return ref ? v[ref[1]] : val;
  }
  throw new Error(`no ${prop} for ${selector}`);
}

const BACKGROUNDS = { white: "#ffffff", selected: "#e8eefb" };
const TEXT = [
  [".connections-table tr.ok .conn-result", "color"],
  [".connections-table tr.blocked .conn-result", "color"],
  [".checks .unreached", "color"],
  ["ol.checks .unreached small", "color"],
  [".checks .stopped", "color"],
  [".checks .passed .mark", "color"],
];
for (const [selector, prop] of TEXT) {
  test(`${selector} has 4.5:1 contrast`, () => {
    const colour = declared(selector, prop);
    // The table's rows can be selected; the panel's checks sit on white.
    const on = selector.includes("conn-result") ? BACKGROUNDS : { white: BACKGROUNDS.white };
    for (const [name, bg] of Object.entries(on)) {
      assert.ok(ratio(colour, bg) >= 4.5, `${colour} on ${name}: ${ratio(colour, bg).toFixed(2)}`);
    }
  });
}

test("the table's focus ring is blue, not yellow on white", () => {
  const rule = css.match(/([^{}]*\.connections-table button:focus-visible[^{}]*)\{([^}]*)\}/);
  assert.ok(rule);
  const colour = rule[2].match(/outline:[^;]*(#[0-9a-fA-F]{6})/)[1];
  assert.ok(ratio(colour, "#ffffff") >= 3, colour);
});

test("the focused editor shows a ring that stands out on the dark editor", () => {
  const rule = css.match(/\.editor-body \.cm-editor\.cm-focused\s*\{([^}]*)\}/);
  assert.ok(rule, "rule exists");
  assert.doesNotMatch(rule[1], /outline:\s*none/);
  const colour = rule[1].match(/outline:[^;]*(#[0-9a-fA-F]{6})/)[1];
  assert.ok(ratio(colour, "#282c34") >= 3, colour);
});

// Map text sits on the ground, the VPC floor, both subnet tops and white.
const MAP_TEXT = [
  "svg.iso .internet-label", "svg.iso .city-label", "svg.iso .city-label .aws", "svg.iso .city-label .analogy",
  "svg.iso .district-label", "svg.iso .district-kind .aws", "svg.iso .district-cidr", "svg.iso .building-label",
  "svg.iso .sg-label", "svg.iso .gate-label", "svg.iso .booth-label", "svg.iso .analogy-label",
  "svg.iso .road-label.local", "svg.iso .road-label.igw", "svg.iso .road-label.nat",
  "svg .look-inside-label",
  "svg.flat .internet-label", "svg.flat .city-label", "svg.flat .district-label", "svg.flat .district-cidr",
  "svg.flat .small-label", "svg.flat .aws-analogy .aws", "svg.flat .aws-analogy.gate-words .aws", "svg.flat .aws-analogy .analogy",
  "svg.flat .booth-label", "svg.flat .analogy-label",
  "svg.flat .road-label.local", "svg.flat .road-label.igw", "svg.flat .road-label.nat", "svg.flat .building-label",
  "svg.room .room-title.in .aws", "svg.room .room-title.out .aws", "svg.room .room-title .analogy",
  "svg.room .room-header .aws", "svg.room .room-header .analogy", "svg.room .plaque-text", "svg.room .room-empty",
  "svg.room .missing-text", "svg.room.through .plaque.lit .plaque-text", "svg.room .room-back-text",
];
for (const selector of MAP_TEXT) {
  test(`${selector} reads on every map surface`, () => {
    const colour = declared(selector, "fill");
    for (const [name, bg] of Object.entries(SURFACES)) {
      assert.ok(ratio(colour, bg) >= 4.5, `${colour} on ${name} ${bg}: ${ratio(colour, bg).toFixed(2)}`);
    }
  });
}

test("the map sits on a light, gridded ground", () => {
  assert.equal(declared(".map-scroll", "background-color"), MAP_GROUND);
  const rule = css.match(/\.map-scroll\s*\{([^}]*)\}/)[1];
  assert.ok(rule.includes("linear-gradient(var(--map-grid)"));
  assert.ok(!rule.includes("var(--night)"));
});

test("every map label keeps a white halo", () => {
  assert.equal(declared("svg.iso text", "stroke"), "#ffffff");
  assert.equal(declared("svg.flat text", "stroke"), "#ffffff");
});

test("map focus rings, the arrived trail and road beds show 3:1 on the ground", () => {
  for (const colour of [
    declared(":root", "--map-focus"), declared(":root", "--arrived"),
    declared("svg.iso .road.local .road-bed", "stroke"), declared("svg.flat .road.local .road-bed", "stroke"),
  ]) {
    assert.ok(ratio(colour, MAP_GROUND) >= 3, `${colour}: ${ratio(colour, MAP_GROUND).toFixed(2)}`);
  }
});

test("--arrived is the palette's ARRIVED", () => {
  assert.equal(declared(":root", "--arrived"), ARRIVED);
});

test("no map rule still paints the old yellow ring", () => {
  assert.doesNotMatch(css, /#facc15/i);
});

// The home page: its text sits on the page background and on white.
const PAGE_BG = declared(":root", "--bg");
const HOME_TEXT = [".home-eyebrow", ".home-title", ".home-lead", ".home-assure", ".home-steps p", ".home-steps h3", ".home-picture figcaption", ".button"];
for (const selector of HOME_TEXT) {
  test(`${selector} reads on the home page`, () => {
    const colour = declared(selector, "color");
    for (const [name, bg] of Object.entries({ page: PAGE_BG, white: "#ffffff" })) {
      assert.ok(ratio(colour, bg) >= 4.5, `${selector} ${colour} on ${name}: ${ratio(colour, bg).toFixed(2)}`);
    }
  });
}

test("the primary button's words read on its own fill", () => {
  const colour = declared(".button.primary", "color");
  const fill = declared(".button.primary", "background");
  assert.ok(ratio(colour, fill) >= 4.5, `${colour} on ${fill}: ${ratio(colour, fill).toFixed(2)}`);
});

test("the home buttons show a focus ring", () => {
  const colour = declared(".button:focus-visible", "outline").match(/#[0-9a-fA-F]{6}/)[0];
  assert.ok(ratio(colour, PAGE_BG) >= 3, colour);
});

// --- the dark look's role colours (Task 2) ---
const ROLES = [
  "--bg", "--surface", "--raised", "--line", "--line-strong",
  "--text-strong", "--text", "--text-dim", "--accent", "--accent-fill", "--on-accent",
  "--map-ground", "--map-grid", "--map-halo", "--map-label",
  "--stopped", "--arrived", "--focus",
];

test("the roles are defined once, in :root", () => {
  const blocks = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)];
  for (const role of ROLES) {
    const decl = new RegExp(`(?:^|[;\\s])${role}\\s*:\\s*([^;]+)`);
    const where = blocks.filter((m) => decl.test(m[2])).map((m) => m[1].trim());
    assert.deepEqual(where, [":root"], `${role} is declared in ${JSON.stringify(where)}`);
    assert.match(css.match(new RegExp(`${role}\\s*:\\s*([^;]+)`))[1].trim(), /^#[0-9a-fA-F]{6}\b/, `${role} is a 6-digit hex`);
  }
});

// --arrived stays light until Task 4 darkens the map, so it is left out here.
// --bg and --surface stay light until Task 8 darkens the chrome; it adds them to SURFACES_NOW.
const SURFACES_NOW = ["--raised"];
test("text roles read on every page surface", () => {
  const v = vars();
  for (const role of ["--text-strong", "--text", "--text-dim", "--accent", "--stopped"]) {
    for (const on of SURFACES_NOW) {
      assert.ok(ratio(v[role], v[on]) >= 4.5, `${role} ${v[role]} on ${on} ${v[on]}: ${ratio(v[role], v[on]).toFixed(2)}`);
    }
  }
});

test("the primary fill carries its text", () => {
  const v = vars();
  assert.ok(ratio(v["--on-accent"], v["--accent-fill"]) >= 4.5, ratio(v["--on-accent"], v["--accent-fill"]).toFixed(2));
});

test("--focus shows 3:1 on every surface", () => {
  const v = vars();
  for (const on of SURFACES_NOW) {
    assert.ok(ratio(v["--focus"], v[on]) >= 3, `--focus on ${on}: ${ratio(v["--focus"], v[on]).toFixed(2)}`);
  }
});
