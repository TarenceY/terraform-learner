// The map's TypeScript-painted colours: the AWS anchors, and that routes and
// edges stay visible on every dark surface they sit on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { useDom } from "./dom.mjs";
import { ARRIVED, EC2_ROOF, GLOBE, MAP_GROUND, PRIVATE_TOP, PUBLIC_TOP, STOPPED, SURFACES, VPC_FLOOR } from "../dist/js/palette.js";
import { FIXED_COLOURS, PALETTE } from "../dist/js/colours.js";
import { renderCity } from "../dist/js/city.js";
import { layout } from "../dist/js/layout.js";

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

test("the AWS anchors", () => {
  assert.equal(VPC_FLOOR.edge, "#8B7BE0");
  assert.equal(VPC_FLOOR.top, "#151A33");
  assert.equal(PUBLIC_TOP.edge, "#6E9F2A");
  assert.equal(PUBLIC_TOP.top, "#16240A");
  assert.equal(PRIVATE_TOP.edge, "#2D8FC0");
  assert.equal(PRIVATE_TOP.top, "#0A2433");
  assert.equal(EC2_ROOF.top, "#D9651C");
  assert.equal(MAP_GROUND, "#0C1220");
  assert.equal(GLOBE, "#1BB5CC");
});

test("the ground and every floor top are dark", () => {
  for (const [name, v] of Object.entries(SURFACES)) assert.ok(lum(v) < 0.05, `${name} ${v} is dark`);
});

test("every route colour shows 3:1 on every surface", () => {
  for (const c of [...Object.values(FIXED_COLOURS), ...PALETTE, ARRIVED])
    for (const [name, s] of Object.entries(SURFACES))
      assert.ok(ratio(c, s) >= 3, `${c} on ${name} ${s} is ${ratio(c, s).toFixed(2)}`);
});

test("each subnet's edge shows 3:1 on its own top", () => {
  for (const f of [PUBLIC_TOP, PRIVATE_TOP, VPC_FLOOR]) assert.ok(ratio(f.edge, f.top) >= 3, `${f.edge} on ${f.top}`);
});

const dist = (a, b) => {
  const [x, y] = [a, b].map((h) => parseInt(h.slice(1), 16));
  return Math.hypot((x >> 16) - (y >> 16), ((x >> 8) & 255) - ((y >> 8) & 255), (x & 255) - (y & 255));
};

test("trail colours stay apart from each other and from the stop red", () => {
  const all = [...Object.values(FIXED_COLOURS), ...PALETTE];
  assert.equal(new Set(all.map((c) => c.toLowerCase())).size, all.length, "no duplicates");
  for (let i = 0; i < all.length; i++) {
    assert.ok(dist(all[i], STOPPED) >= 60, `${all[i]} vs stop red ${dist(all[i], STOPPED).toFixed(0)}`);
    for (let j = i + 1; j < all.length; j++) assert.ok(dist(all[i], all[j]) >= 60, `${all[i]} vs ${all[j]} ${dist(all[i], all[j]).toFixed(0)}`);
  }
});

test("the 3D map paints the palette", () => {
  useDom();
  const scene = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "three-tier.scene.json"), "utf8"));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  renderCity(svg, scene, layout(scene), { onBuildingClick() {}, onStopClick() {}, onInspect() {}, highlight: null, route: null });
  assert.equal(svg.querySelector(".vpc-floor polygon.top").getAttribute("stroke"), VPC_FLOOR.edge);
  const roofs = [...svg.querySelectorAll(".roof polygon.top")];
  assert.ok(roofs.some((p) => p.getAttribute("fill") === EC2_ROOF.top));
  for (const p of svg.querySelectorAll("polygon")) assert.notEqual(p.getAttribute("fill"), "#1e293b");
  for (const p of svg.querySelectorAll("polygon")) assert.notEqual(p.getAttribute("fill"), "#ffffff");
});
