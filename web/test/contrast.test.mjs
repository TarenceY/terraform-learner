// New text must reach 4.5:1 on the light surfaces it sits on; focus rings 3:1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "style.css"), "utf8");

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
