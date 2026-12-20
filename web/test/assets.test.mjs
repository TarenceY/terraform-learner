// The fonts and logo files the site serves, and the stylesheet's references to them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(web, "dist");
const brand = join(web, "..", "docs", "brand");
const css = readFileSync(join(web, "style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("the fonts and logo files are in dist", () => {
  for (const f of [
    "fonts/outfit-latin-wght-normal.woff2",
    "fonts/jetbrains-mono-latin-400-normal.woff2",
    "fonts/jetbrains-mono-latin-500-normal.woff2",
    "brand/cloudvane-logo.svg",
    "brand/cloudvane-symbol.svg",
    "favicon.svg",
  ]) {
    assert.ok(existsSync(join(dist, f)), `${f} missing`);
    assert.ok(statSync(join(dist, f)).size > 0, `${f} empty`);
  }
  for (const [out, src] of [
    ["brand/cloudvane-logo.svg", "cloudvane-logo.svg"],
    ["brand/cloudvane-symbol.svg", "cloudvane-symbol.svg"],
    ["favicon.svg", "favicon.svg"],
  ]) {
    assert.ok(readFileSync(join(dist, out)).equals(readFileSync(join(brand, src))), `${out} differs from docs/brand/${src}`);
  }
});

test("every url() in the stylesheet is a file in dist", () => {
  const urls = [...css.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1].trim().replace(/^["']|["']$/g, "").replace(/\?.*$/, ""));
  assert.ok(urls.length >= 3, "expected the font urls");
  for (const u of urls) {
    assert.ok(!u.startsWith("http") && !u.startsWith("//"), `${u} is an outside request`);
    assert.ok(existsSync(join(dist, u)), `${u} is not in dist`);
  }
});

test("@font-face declares Outfit and JetBrains Mono with swap", () => {
  const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
  const of = (family) => faces.filter((b) => b.includes(`font-family: "${family}"`));
  const outfit = of("Outfit");
  assert.ok(outfit.length >= 1 && outfit.every((b) => /font-weight:\s*100 900/.test(b)));
  const mono = of("JetBrains Mono");
  for (const w of ["400", "500"]) assert.ok(mono.some((b) => new RegExp(`font-weight:\\s*${w}\\b`).test(b)), `mono ${w}`);
  for (const b of [...outfit, ...mono]) {
    assert.match(b, /font-display:\s*swap/);
    assert.match(b, /format\("woff2"\)/);
  }
});

test("the root uses the site fonts", () => {
  const root = css.match(/:root\s*\{([^}]*)\}/)[1];
  assert.match(root, /--font:\s*"Outfit"/);
  assert.match(root, /--mono:\s*"JetBrains Mono"/);
  assert.match(root, /font-family:\s*var\(--font\)/);
});
