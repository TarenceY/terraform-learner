// The plain (2D) view's town gate: an arch the road out runs through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { plainGateArch, renderPlain } from "../dist/js/plain.js";
import { GATE_STEP, layout } from "../dist/js/layout.js";
import { useDom } from "./dom.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const load = (name) => JSON.parse(readFileSync(join(here, name), "utf8"));
const scenes = {
  "three-tier": load("three-tier.scene.json"),
  "guarded-db": load("guarded-db.scene.json"),
  "broken-net": load("broken-net.scene.json"),
  "nacl-trap": load("nacl-trap.scene.json"),
  natpriv: load("natpriv.scene.json"),
  twovpc: load("twovpc.scene.json"),
};
const opts = { onBuildingClick() {}, onStopClick() {}, onInspect() {}, highlight: null, route: null };

test("the 2D town gate straddles the road out, between the arriving roads and the climb", () => {
  const gate = { x: 50, y: 80 };
  const { posts, beam } = plainGateArch(gate);
  const [a, b] = posts;
  assert.ok(a.y + a.h <= gate.y - 3 && b.y >= gate.y + 3, "posts clear the road on opposite sides");
  assert.ok(b.y - (a.y + a.h) >= 10, "gap at least 10");
  assert.equal(beam.y, a.y);
  assert.equal(beam.y + beam.h, b.y + b.h);
  for (const r of [a, b, beam]) {
    assert.ok(r.x >= gate.x - GATE_STEP + 3, `${r.id} clear of the climb`);
    assert.ok(r.x + r.w <= gate.x - 3, `${r.id} clear of the arriving roads`);
    assert.ok(r.y >= gate.y - 14 && r.y + r.h <= gate.y + 14, `${r.id} within y +-14`);
  }
});

// Does the segment p-q pass through the rect widened by m?
function hits(p, q, r, m) {
  const x0 = r.x - m, x1 = r.x + r.w + m, y0 = r.y - m, y1 = r.y + r.h + m;
  let t0 = 0, t1 = 1;
  for (const [d, lo, hi, s] of [[q.x - p.x, x0, x1, p.x], [q.y - p.y, y0, y1, p.y]]) {
    if (d === 0) { if (s <= lo || s >= hi) return false; continue; }
    let u = (lo - s) / d, v = (hi - s) / d;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v);
    if (t0 >= t1) return false;
  }
  return true;
}

for (const [name, scene] of Object.entries(scenes)) {
  test(`${name}: no road or trip leg passes through a gate post`, () => {
    const lay = layout(scene);
    const lines = [...lay.roads.map((r) => r.points), ...Object.values(lay.paths).map((p) => p.points)];
    for (const gate of Object.values(lay.cityGates)) {
      for (const post of plainGateArch(gate).posts) {
        for (const pts of lines) {
          for (let i = 1; i < pts.length; i++) {
            assert.ok(!hits(pts[i - 1], pts[i], post, 3), `segment ${i} of a line hits ${post.id}`);
          }
        }
      }
    }
  });
}

test("2D: a gateway draws posts and a beam, no gateway draws the wall", () => {
  useDom();
  const scene = scenes["three-tier"];
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  renderPlain(svg, scene, layout(scene), opts);
  assert.equal(svg.querySelectorAll(".city-gate rect.gate-post").length, 2);
  assert.equal(svg.querySelectorAll(".city-gate rect.gate-beam").length, 1);
  const bare = structuredClone(scene);
  bare.cities[0].gate = null;
  const svg2 = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  renderPlain(svg2, bare, layout(bare), opts);
  assert.equal(svg2.querySelectorAll(".city-wall rect").length, 1);
  assert.equal(svg2.querySelectorAll(".city-gate").length, 0);
});

test("2D: each gateway has a road out, drawn before its gate", () => {
  useDom();
  const count = (scene) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    renderPlain(svg, scene, layout(scene), opts);
    return svg;
  };
  const three = count(scenes["three-tier"]);
  assert.equal(three.querySelectorAll(".road-out .road-bed").length, 1);
  const out = three.querySelector(".road-out");
  const gate = three.querySelector(".city-gate");
  assert.ok(out.compareDocumentPosition(gate) & 4, "road out precedes the gate");
  assert.equal(count(scenes.twovpc).querySelectorAll(".road-out .road-bed").length, 2);
  const bare = structuredClone(scenes["three-tier"]);
  bare.cities[0].gate = null;
  assert.equal(count(bare).querySelectorAll(".road-out").length, 0);
});

test("the legend shows the town gate", () => {
  const html = readFileSync(join(here, "..", "page.html"), "utf8");
  assert.ok(html.includes("<b>Internet gateway (town gate)</b>"));
});
