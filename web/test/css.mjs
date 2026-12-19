// Shared by the stylesheet tests: the CSS text, its :root colours, and contrast.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Comments stripped, so a rule's selector list is exactly what precedes its brace.
export const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

export function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [16, 8, 0]
    .map((s) => ((n >> s) & 255) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
}
export const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
export function vars() {
  const out = {};
  for (const m of css.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]] = m[2];
  return out;
}
// The declared value of `prop` in the rule whose selector list contains `selector`.
export function declared(selector, prop) {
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
