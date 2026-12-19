// House style for every word a person sees: a real ellipsis, never "...";
// no " -- " standing in for punctuation; and a label that starts with an AWS
// service name starts with a capital ("Public subnet (neighbourhood)").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderCity } from "../dist/js/city.js";
import { layout } from "../dist/js/layout.js";
import { renderPlain } from "../dist/js/plain.js";
import { useDom } from "./dom.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "..");
const jsDir = join(web, "dist", "js");

// A label that starts lower case where it begins a line or a string.
const LOWER_LABEL = /^(?:public subnet \(|private subnet \(|internet gateway \()/;

function problems(text) {
  const out = [];
  if (text.includes("...")) out.push('three dots instead of "…"');
  if (text.includes(" -- ")) out.push('" -- "');
  if (LOWER_LABEL.test(text.trim())) out.push("a label starting lower case");
  return out;
}

// The string literals of a compiled module, template literals in pieces
// (the text between `${…}`s). Comments are skipped.
function stringLiterals(src) {
  const out = [];
  let i = 0;
  const quoted = (q) => {
    let s = "";
    for (i++; i < src.length && src[i] !== q; i++) {
      if (src[i] === "\\") s += src[++i];
      else s += src[i];
    }
    i++;
    return s;
  };
  const template = () => {
    let s = "";
    for (i++; i < src.length && src[i] !== "`"; i++) {
      if (src[i] === "\\") s += src[++i];
      else if (src[i] === "$" && src[i + 1] === "{") {
        out.push(s);
        s = "";
        let depth = 0;
        for (i += 2; i < src.length && !(src[i] === "}" && depth === 0); i++) {
          if (src[i] === "{") depth++;
          else if (src[i] === "}") depth--;
          else if (src[i] === '"' || src[i] === "'") {
            out.push(quoted(src[i]));
            i--;
          } else if (src[i] === "`") {
            template();
          }
        }
      } else s += src[i];
    }
    i++;
    out.push(s);
  };
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") i = src.indexOf("\n", i) === -1 ? src.length : src.indexOf("\n", i);
    else if (c === "/" && src[i + 1] === "*") i = src.indexOf("*/", i) + 2;
    else if (c === '"' || c === "'") out.push(quoted(c));
    else if (c === "`") template();
    else i++;
  }
  return out;
}

// The words of a page: each run of text between tags, and each SVG <text>
// whole (its tspans joined), entities decoded.
function pageTexts(html) {
  const decode = (t) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const body = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "");
  const runs = body.split(/<[^>]+>/).map((t) => decode(t).trim()).filter(Boolean);
  const svgTexts = [...body.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => decode(m[1].replace(/<[^>]+>/g, "")).trim());
  return [...runs, ...svgTexts];
}

test("the copy test's own scanners find what they should", () => {
  assert.deepEqual(stringLiterals('a = "x..."; // "y -- z"\nb = `public subnet (${n}) -- ${"in"}`;'), ["x...", "public subnet (", ") -- ", "in", ""]);
  assert.deepEqual(problems("Starting..."), ['three dots instead of "…"']);
  assert.deepEqual(problems("internet gateway (town gate)"), ["a label starting lower case"]);
  assert.deepEqual(problems("Internet gateway (town gate)"), []);
  assert.deepEqual(pageTexts('<p>a <b>b</b></p><text><tspan>public subnet</tspan><tspan> (x)</tspan></text>'), ["a", "b", "public subnet", "(x)", "public subnet (x)"]);
});

// editor.js is CodeMirror, bundled: its strings aren't ours.
for (const file of readdirSync(jsDir).filter((f) => f.endsWith(".js") && f !== "editor.js")) {
  test(`dist/js/${file}: no "...", " -- " or lower-case label starts in its strings`, () => {
    for (const s of stringLiterals(readFileSync(join(jsDir, file), "utf8"))) {
      assert.deepEqual(problems(s), [], JSON.stringify(s));
    }
  });
}

for (const [name, path] of [
  ["home.html", join(web, "home.html")],
  ["page.html", join(web, "page.html")],
  ["the built Home, with its map and AWS terms", join(web, "dist", "index.html")],
]) {
  test(`${name}: no "...", " -- " or lower-case label starts in its text`, () => {
    for (const t of pageTexts(readFileSync(path, "utf8"))) assert.deepEqual(problems(t), [], JSON.stringify(t));
  });
}

// Map labels are put together from pieces, so the drawn words are checked
// too: a subnet's kind, the gateway and the local road start with a capital.
const MAP_LOWER = /^(?:no )?(?:public subnet|private subnet|internet gateway|local route)\b/;
const opts = { onBuildingClick() {}, onStopClick() {}, onInspect() {}, highlight: null, route: null };
for (const name of ["three-tier", "guarded-db", "broken-net", "nacl-trap", "natpriv", "twovpc"]) {
  test(`${name}: every map label in both views starts as house style says`, () => {
    useDom();
    const scene = JSON.parse(readFileSync(join(here, `${name}.scene.json`), "utf8"));
    for (const render of [renderCity, renderPlain]) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      render(svg, scene, layout(scene), opts);
      for (const t of svg.querySelectorAll("text")) {
        const words = t.textContent.trim();
        assert.ok(!MAP_LOWER.test(words), `${render.name}: ${JSON.stringify(words)}`);
        assert.deepEqual(problems(words), [], `${render.name}: ${JSON.stringify(words)}`);
      }
    }
  });
}
