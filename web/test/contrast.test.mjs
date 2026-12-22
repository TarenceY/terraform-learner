// New text must reach 4.5:1 on the light surfaces it sits on; focus rings 3:1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SURFACES, MAP_GROUND, ARRIVED, STOPPED, GLOBE, VPC_FLOOR, PUBLIC_TOP, PRIVATE_TOP, EC2_ROOF, GUARD_POST, TOWN_GATE, ROOM_WALL, ROOM_FLOOR } from "../dist/js/palette.js";
import { css, ratio, vars, declared } from "./css.mjs";

const TEXT = [
  [".connections-table tr.ok .conn-result", "color"],
  [".connections-table tr.blocked .conn-result", "color"],
  [".step-name", "color"],
  [".steps small", "color"],
  [".steps .unreached .step-name", "color"],
];
for (const [selector, prop] of TEXT) {
  test(`${selector} has 4.5:1 contrast`, () => {
    const colour = declared(selector, prop);
    const v = vars();
    for (const on of ["--surface", "--raised"]) {
      assert.ok(ratio(colour, v[on]) >= 4.5, `${colour} on ${on}: ${ratio(colour, v[on]).toFixed(2)}`);
    }
  });
}

const STOP_FILL = "#2B1519";
for (const selector of [".stop-label", ".stop-name", ".stop-why"]) {
  test(`${selector} reads on the stop card`, () => {
    const colour = declared(selector, "color");
    assert.ok(ratio(colour, STOP_FILL) >= 4.5, `${colour}: ${ratio(colour, STOP_FILL).toFixed(2)}`);
  });
}

test("the stop card is the red tint with a red border", () => {
  assert.equal(declared(".stop-card", "background"), STOP_FILL);
  const card = css.match(/\.stop-card\s*\{([^}]*)\}/)[1];
  assert.match(card, /border:[^;]*var\(--stopped\)/);
  assert.match(card, /overflow-wrap:\s*anywhere/, "long resource names wrap inside the card");
});

test("the code pointer stays inside the stop card, at small type", () => {
  const rule = css.match(/\.panel \.stop-card \.culprit\s*\{([^}]*)\}/);
  assert.ok(rule, "a .panel .stop-card .culprit rule");
  assert.match(rule[1], /display:\s*block/);
  assert.match(rule[1], /overflow-wrap:\s*anywhere/);
  assert.match(rule[1], /font-size:\s*\.7\drem/);
});

test("the step dots and the line show 3:1 on the panel", () => {
  const surface = vars()["--surface"];
  for (const [sel, prop] of [[".steps .passed .step-dot", "background"], [".steps .stopped .step-dot", "background"], [".steps .unreached .step-dot", "border-color"], [".steps .passed::before", "background"], [".steps .stopped::before", "border-color"]]) {
    const colour = declared(sel, prop);
    assert.ok(ratio(colour, surface) >= 3, `${sel} ${prop} ${colour}: ${ratio(colour, surface).toFixed(2)}`);
  }
});

test("the table's focus ring is the focus colour, 3:1 on the surface", () => {
  const rule = css.match(/([^{}]*\.connections-table button:focus-visible[^{}]*)\{([^}]*)\}/);
  assert.ok(rule);
  assert.match(rule[2], /outline:[^;]*var\(--focus\)/);
  assert.ok(ratio(vars()["--focus"], vars()["--surface"]) >= 3);
});

test("the focused editor shows a ring that stands out on the dark editor", () => {
  const rule = css.match(/\.editor-body \.cm-editor\.cm-focused\s*\{([^}]*)\}/);
  assert.ok(rule, "rule exists");
  assert.doesNotMatch(rule[1], /outline:\s*none/);
  assert.match(rule[1], /outline:[^;]*var\(--focus\)/);
  assert.ok(ratio(vars()["--focus"], vars()["--surface"]) >= 3);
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
    assert.doesNotMatch(m[2], /#fff(fff)?\b|#0f172a|#1e3a8a/i, `${m[1].trim()} paints a light-world literal`);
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
const HOME_TEXT = [
  ".home-eyebrow", ".home-title", ".home-lead", ".home-assure", ".window-bar", ".home-window figcaption",
  ".step-num", ".home-steps h3", ".home-steps p", ".home-steps code", ".home-terms h2", ".home-terms .sub",
  ".glossary h3", ".glossary p", ".glossary .analogy", ".home-band p", ".home-footer p", ".home-footer a", ".button",
];
for (const selector of HOME_TEXT) {
  test(`${selector} reads on the home page`, () => {
    const colour = declared(selector, "color");
    for (const [name, bg] of Object.entries({ page: PAGE_BG, surface: declared(":root", "--surface") })) {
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
  assert.match(declared(".button:focus-visible", "outline"), /var\(--focus\)/);
  assert.ok(ratio(vars()["--focus"], PAGE_BG) >= 3);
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

const SURFACES_NOW = ["--bg", "--surface", "--raised"];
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

test("room text without a halo reads on what's behind it", () => {
  const r = ratio(declared("svg.room .room-back-text", "fill"), declared("svg.room .room-back rect", "fill"));
  assert.ok(r >= 4.5, r.toFixed(2));
});

test("the hover card's text reads on the card", () => {
  const bg = declared(".hover-card", "background");
  for (const sel of [".hover-card", ".hover-card dt", ".hover-card-hint"]) {
    const r = ratio(declared(sel, "color"), bg);
    assert.ok(r >= 4.5, `${sel} ${r.toFixed(2)}`);
  }
});

test("the legend's text reads on the legend", () => {
  const bg = declared(".legend-rows", "background");
  for (const sel of [".legend-rows", ".legend-rows b"]) {
    const r = ratio(declared(sel, "color"), bg);
    assert.ok(r >= 4.5, `${sel} ${r.toFixed(2)}`);
  }
});

test("the lamp symbol is the dark ink look.test.mjs checks on every lamp", () => {
  for (const sel of ["svg.iso .light-symbol", "svg.flat .light-symbol"]) {
    assert.equal(declared(sel, "fill").toLowerCase(), "#0a0e17", sel);
  }
});

test("the 2D guard post stands apart from its fence and from the ground", () => {
  const ground = vars()["--map-ground"];
  const stroke = declared("svg.flat .guard-post", "stroke");
  const fill = declared("svg.flat .guard-post", "fill");
  const fence = declared("svg.flat .fence.metal .fence-line", "stroke");
  assert.ok(ratio(stroke, ground) >= 3, `outline ${ratio(stroke, ground).toFixed(2)}`);
  assert.ok(ratio(fill, fence) >= 2, `fill vs fence ${ratio(fill, fence).toFixed(2)}`);
});

test("the 3D guard post's cap and the fence post differ, and the cap reads on the ground", () => {
  const ground = vars()["--map-ground"];
  assert.ok(ratio(GUARD_POST.top, ground) >= 3);
  assert.ok(ratio(GUARD_POST.top, declared("svg.iso .fence.metal .fence-post", "stroke")) >= 1.4, "cap vs fence post");
});

test("the 2D gate posts read on the ground", () => {
  const ground = vars()["--map-ground"];
  const post = declared("svg.flat .city-gate .gate-post", "fill");
  assert.ok(Object.values(TOWN_GATE).includes(post), post);
  assert.ok(ratio(post, ground) >= 3, ratio(post, ground).toFixed(2));
});

test("the room's back button shows only our focus ring, never the browser's white one", () => {
  assert.equal(declared("svg.room .room-back:focus", "outline"), "none");
  assert.match(declared("svg.room .room-back:focus-visible", "outline"), /^2px solid var\(--focus\)/);
});

test("room text that sits on a wall reads on both walls", () => {
  const v = vars();
  const fills = [
    "svg.room .room-empty", "svg.room .plaque-text", "svg.room .room-header .analogy",
    "svg.room .room-title .analogy", "svg.room .missing-text", "svg.room .room-header .aws",
  ].map((sel) => [sel, declared(sel, "fill")]);
  for (const [sel, fill] of fills) {
    for (const [name, wall] of Object.entries(ROOM_WALL)) {
      assert.ok(ratio(fill, wall) >= 4.5, `${sel} ${fill} on ${name} wall ${wall}: ${ratio(fill, wall).toFixed(2)}`);
    }
  }
  assert.equal(declared("svg.room .room-back-text", "fill"), v["--text-strong"]);
});

test("the room's walls stay visible against its floor and the map ground", () => {
  const edge = declared("svg.room .room-wall", "stroke");
  for (const bg of [ROOM_FLOOR.top, MAP_GROUND]) assert.ok(ratio(edge, bg) >= 3, `wall outline on ${bg}: ${ratio(edge, bg).toFixed(2)}`);
  for (const [name, wall] of Object.entries(ROOM_WALL)) {
    assert.ok(ratio(wall, ROOM_FLOOR.top) >= 1.1, `${name} wall vs floor ${ratio(wall, ROOM_FLOOR.top).toFixed(2)}`);
  }
});

const OLD = ["--ink", "--muted", "--line-soft", "--block", "--ok", "--ok-text", "--block-text", "--night", "--map-focus", "--editor-bg"];
test("no rule uses a light-world property", () => {
  for (const name of OLD) {
    assert.doesNotMatch(css, new RegExp(`${name}(?![\\w-])`), name);
  }
});

test("no chrome rule paints white", () => {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (/svg/.test(m[1])) continue;
    assert.doesNotMatch(m[2], /background[^;]*#(?:f[0-9a-f]{5}|fff)\b/i, `${m[1].trim()} paints a light background`);
  }
});

test("the nav and footer read", () => {
  const v = vars();
  const on = (sel, bg) => {
    const r = ratio(declared(sel, "color"), bg);
    assert.ok(r >= 4.5, `${sel} ${r.toFixed(2)}`);
  };
  on("header nav a", v["--bg"]);
  on("header nav a.here", v["--bg"]);
  on("footer", v["--bg"]);
  on(".source-pick", declared(".source-pick", "background"));
  on(".status", declared(".status", "background"));
  on(".status.error", declared(".status.error", "background"));
  on(".notes", declared(".notes", "background"));
});

test("the header's logo is 32px tall with clear space round it", () => {
  assert.match(css, /\.brand img\s*\{[^}]*height:\s*32px/);
  const capital = Math.ceil(0.58 * 32); // brand README: clear space is at least the capital C, 0.58 of the symbol
  const base = css.match(/(?:^|\})\s*header\s*\{([^}]*)\}/)[1];
  const pad = base.match(/padding:\s*(\d+)px\s*(\d+)?/);
  assert.ok(pad && Number(pad[1]) >= capital, `at least ${capital}px above and below the logo`);
  assert.ok(pad && Number(pad[2] ?? pad[1]) >= capital, `at least ${capital}px beside the logo`);
  const gap = (rule) => Number(rule.match(/(?:^|[;\s])gap:\s*(\d+)px/)?.[1]);
  assert.ok(gap(base) >= capital, `header gap ${gap(base)} >= ${capital}`);
  const narrow = css.match(/@media \(max-width: 600px\)\s*\{[\s\S]*?\n  header\s*\{([^}]*)\}/)[1];
  assert.ok(gap(narrow) >= capital, `narrow gap ${gap(narrow)} >= ${capital}`);
  for (const side of ["left", "right"]) {
    const v = Number(narrow.match(new RegExp(`padding-${side}:\\s*(\\d+)px`))?.[1]);
    assert.ok(v >= capital, `narrow padding-${side} ${v} >= ${capital}`);
  }
});

test("the 3D fence rails show 3:1 on every map surface", () => {
  for (const k of ["picket", "metal"]) {
    const colour = declared(`svg.iso .fence.${k} .fence-rail`, "stroke");
    for (const [name, bg] of Object.entries(SURFACES)) {
      assert.ok(ratio(colour, bg) >= 3, `${k} rail ${colour} on ${name} ${bg}: ${ratio(colour, bg).toFixed(2)}`);
    }
  }
});

test("the panel's code block is set in the mono font", () => {
  assert.match(css.match(/(?:^|\})\s*\.code\s*\{([^}]*)\}/)[1], /font-family:\s*var\(--mono\)/);
});

test("the 3D train's top outline is not a light-world blue", () => {
  assert.doesNotMatch(css.match(/svg\.iso \.train \.top\s*\{([^}]*)\}/)[1], /#1e3a8a/i);
});

test("the map box has a 1px --line-strong border, on the explorer pages and in Home's window", () => {
  assert.match(css.match(/\.map-scroll\s*\{([^}]*)\}/)[1], /border:\s*1px solid var\(--line-strong\)/);
  assert.match(css.match(/\.window-map\s*\{([^}]*)\}/)[1], /border:\s*1px solid var\(--line-strong\)/);
});

test("the map grid is quiet but visible on the ground: 1.15 to 1.4", () => {
  const r = ratio(vars()["--map-grid"], vars()["--map-ground"]);
  assert.ok(r >= 1.15 && r <= 1.4, r.toFixed(3));
});
