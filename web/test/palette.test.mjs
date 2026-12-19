// The map's TypeScript-painted colours: the AWS anchors, and that routes and
// edges stay visible on every light surface they sit on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { useDom } from "./dom.mjs";
import { ARRIVED, EC2_ROOF, MAP_GROUND, PRIVATE_TOP, PUBLIC_TOP, SURFACES, VPC_FLOOR } from "../dist/js/palette.js";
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
  assert.equal(VPC_FLOOR.edge, "#8c4fff");
  assert.equal(PUBLIC_TOP.edge, "#5b7d10");
  assert.equal(PRIVATE_TOP.edge, "#147eba");
  assert.equal(EC2_ROOF.top, "#ed7100");
  assert.equal(MAP_GROUND, "#f8fafc");
});

test("the ground and every floor top are light", () => {
  for (const [name, v] of Object.entries(SURFACES)) assert.ok(lum(v) > 0.8, `${name} ${v} is light`);
});

test("every route colour shows 3:1 on every surface", () => {
  for (const c of [...Object.values(FIXED_COLOURS), ...PALETTE, ARRIVED])
    for (const [name, s] of Object.entries(SURFACES))
      assert.ok(ratio(c, s) >= 3, `${c} on ${name} ${s} is ${ratio(c, s).toFixed(2)}`);
});

test("each subnet's edge shows 3:1 on its own top", () => {
  for (const f of [PUBLIC_TOP, PRIVATE_TOP, VPC_FLOOR]) assert.ok(ratio(f.edge, f.top) >= 3, `${f.edge} on ${f.top}`);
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
});
