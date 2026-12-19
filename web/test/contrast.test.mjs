// New text must reach 4.5:1 on the light surfaces it sits on; focus rings 3:1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SURFACES, MAP_GROUND, ARRIVED, STOPPED, GLOBE, VPC_FLOOR, PUBLIC_TOP, PRIVATE_TOP, EC2_ROOF } from "../dist/js/palette.js";
import { css, ratio, vars, declared } from "./css.mjs";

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
  test(`${selector} reads on its halo`, () => {
    const colour = declared(selector, "fill");
    const halo = declared(":root", "--map-halo");
    assert.ok(ratio(colour, halo) >= 4.5, `${colour} on ${halo}: ${ratio(colour, halo).toFixed(2)}`);
  });
}

test("every map label keeps a dark halo, wide enough", () => {
  for (const [sel, min] of [["svg.iso text", 4], ["svg.flat text", 3]]) {
    assert.equal(declared(sel, "stroke"), MAP_GROUND, sel);
    assert.ok(parseFloat(declared(sel, "stroke-width")) >= min, `${sel} stroke-width ${declared(sel, "stroke-width")}`);
    assert.equal(declared(sel, "paint-order"), "stroke", sel);
  }
});

test("the map sits on a dark, gridded ground", () => {
  assert.equal(declared(".map-scroll", "background-color"), MAP_GROUND);
  const rule = css.match(/\.map-scroll\s*\{([^}]*)\}/)[1];
  assert.ok(rule.includes("linear-gradient(var(--map-grid)"));
  assert.ok(!rule.includes("var(--night)"));
});

test("map focus rings, the arrived trail and road beds show 3:1 on every surface", () => {
  for (const colour of [
    declared(":root", "--focus"), declared(":root", "--arrived"),
    ...["local", "igw", "nat"].flatMap((k) => ["iso", "flat"].map((v) => declared(`svg.${v} .road.${k} .road-bed`, "stroke"))),
  ]) {
    for (const [name, bg] of Object.entries(SURFACES)) {
      assert.ok(ratio(colour, bg) >= 3, `${colour} on ${name} ${bg}: ${ratio(colour, bg).toFixed(2)}`);
    }
  }
});

test("the 3D streets show 3:1 on every map surface", () => {
  const colour = declared("svg.iso .street", "stroke");
  for (const [name, bg] of Object.entries(SURFACES)) {
    assert.ok(ratio(colour, bg) >= 3, `${colour} on ${name} ${bg}: ${ratio(colour, bg).toFixed(2)}`);
  }
});

test("the map's shadow is a dark one", () => {
  assert.match(css.match(/\.map-scroll\s*\{([^}]*)\}/)[1], /box-shadow:[^;]*rgba\(0, 0, 0, \.4\)/);
});

test("--focus shows 3:1 on every map surface", () => {
  for (const [name, bg] of Object.entries(SURFACES)) {
    assert.ok(ratio(vars()["--focus"], bg) >= 3, `--focus on ${name} ${bg}`);
  }
});

test("--arrived is the palette's ARRIVED", () => {
  assert.equal(declared(":root", "--arrived"), ARRIVED);
});
test("--stopped is the palette's STOPPED", () => {
  assert.equal(declared(":root", "--stopped"), STOPPED);
});
test("--map-ground is MAP_GROUND", () => {
  assert.equal(declared(":root", "--map-ground"), MAP_GROUND);
  assert.equal(declared(":root", "--map-halo"), MAP_GROUND);
});
test("the 3D globe's stroke is the palette's GLOBE", () => {
  assert.equal(declared("svg.iso .internet .globe", "stroke"), GLOBE);
});

test("the 3D map paints no light-world literal", () => {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!/svg\.iso/.test(m[1])) continue;
    assert.doesNotMatch(m[2], /#fff(fff)?\b|#0f172a/i, `${m[1].trim()} paints a light-world literal`);
  }
});

test("the 2D view paints no light-world literal", () => {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!/svg\.flat/.test(m[1])) continue;
    assert.doesNotMatch(m[2], /#fff(fff)?\b|#0f172a/i, `${m[1].trim()} paints a light-world literal`);
    assert.doesNotMatch(m[2], /var\(--(ink|muted|line-soft|block|night|map-focus)\)/, `${m[1].trim()} uses an old property`);
  }
});

test("2D and 3D agree on each road's colour", () => {
  for (const k of ["local", "igw", "nat"]) {
    assert.equal(declared(`svg.flat .road.${k} .road-bed`, "stroke"), declared(`svg.iso .road.${k} .road-bed`, "stroke"), k);
  }
});

test("the 2D city, districts and buildings use the palette", () => {
  assert.equal(declared("svg.flat .city > rect", "fill"), VPC_FLOOR.top);
  assert.equal(declared("svg.flat .city > rect", "stroke"), VPC_FLOOR.edge);
  assert.equal(declared("svg.flat .district.public > rect", "fill"), PUBLIC_TOP.top);
  assert.equal(declared("svg.flat .district.public > rect", "stroke"), PUBLIC_TOP.edge);
  assert.equal(declared("svg.flat .district.private > rect", "fill"), PRIVATE_TOP.top);
  assert.equal(declared("svg.flat .district.private > rect", "stroke"), PRIVATE_TOP.edge);
  assert.equal(declared("svg.flat .building > rect", "stroke"), EC2_ROOF.top);
  assert.equal(declared("svg.flat .internet .globe-line", "stroke"), GLOBE);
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

// --bg and --surface stay light until Task 8 darkens the chrome; it adds them to SURFACES_NOW.
const SURFACES_NOW = ["--raised"];
test("text roles read on every page surface", () => {
  const v = vars();
  for (const role of ["--text-strong", "--text", "--text-dim", "--accent", "--stopped", "--arrived"]) {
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
