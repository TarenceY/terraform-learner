// The home page's picture: the real 3D map, drawn once at build time and
// saved as plain SVG. No DOM helper here: the snapshot brings its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cityMapSvg } from "../snapshot.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const scene = JSON.parse(readFileSync(join(here, "three-tier.scene.json"), "utf8"));
const LABEL = "A three-tier VPC drawn as a small town";
const svg = cityMapSvg(scene, LABEL);

test("the snapshot is the real 3D map", () => {
  assert.ok(svg.startsWith("<svg"), svg.slice(0, 40));
  assert.ok(svg.endsWith("</svg>"));
  assert.match(svg, /^<svg[^>]*class="iso home-map"/);
  assert.match(svg, /class="city-gate"/);
  assert.equal((svg.match(/class="building[ "]/g) ?? []).length, 3);
  assert.ok(svg.includes("internet gateway"));
  assert.ok(svg.includes("(town gate)"));
});

test("the snapshot is a picture, not a control", () => {
  assert.match(svg, /^<svg[^>]*role="img"/);
  assert.match(svg, new RegExp(`^<svg[^>]*aria-label="${LABEL}"`));
  assert.doesNotMatch(svg, /tabindex|focusable|data-card/);
  assert.doesNotMatch(svg, /<script/);
  assert.doesNotMatch(svg, /id="train"/);
});

test("the snapshot keeps the renderer's viewBox", () => {
  const box = svg.match(/^<svg[^>]*viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
  assert.equal(box.length, 4);
  assert.ok(box.every(Number.isFinite));
  assert.ok(box[2] > 0 && box[3] > 0);
});

test("the snapshot is the same every build", () => {
  assert.equal(cityMapSvg(scene, LABEL), svg);
});

test("making a snapshot leaves no globals behind", () => {
  assert.equal(globalThis.document, undefined);
  assert.equal(globalThis.window, undefined);
});
