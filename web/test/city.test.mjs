// The city view lifts the shared ground plan and projects it isometrically.
// Pure parts only: the projection, the box it all fits in, and the stop
// marks, which must sit on the same layout points as the plain view's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HEIGHT, ISO_SCALE, cityBounds, cityPoint, cityStopMarks } from "../dist/js/city.js";
import { layout, stopClusters } from "../dist/js/layout.js";

const here = dirname(fileURLToPath(import.meta.url));
const load = (name) => JSON.parse(readFileSync(join(here, name), "utf8"));
const scenes = { "three-tier": load("three-tier.scene.json"), "guarded-db": load("guarded-db.scene.json") };
const close = (a, b) => Math.abs(a - b) < 1e-9;

test("the constants", () => {
  assert.equal(ISO_SCALE, 0.64);
  assert.deepEqual(HEIGHT, { platform: 26, building: 68, fencePicket: 15, fenceMetal: 40, booth: 30, train: 14 });
});

test("a step along x moves by cos30 and sin30, scaled", () => {
  const a = cityPoint({ x: 0, y: 0 }, 0);
  const b = cityPoint({ x: 100, y: 0 }, 0);
  assert.ok(close(b.x - a.x, 100 * Math.cos(Math.PI / 6) * 0.64), `${b.x - a.x}`);
  assert.ok(close(b.y - a.y, 100 * Math.sin(Math.PI / 6) * 0.64), `${b.y - a.y}`);
});

test("raising z by 10 moves the point up by 10 x scale", () => {
  const p = { x: 37, y: 211 };
  const low = cityPoint(p, 5);
  const high = cityPoint(p, 15);
  assert.ok(close(low.x, high.x));
  assert.ok(close(low.y - high.y, 10 * 0.64));
  assert.deepEqual(cityPoint(p), cityPoint(p, 0));
});

for (const [name, scene] of Object.entries(scenes)) {
  test(`${name}: every layout point lands inside cityBounds`, () => {
    const lay = layout(scene);
    const box = cityBounds(lay);
    const points = [
      ...lay.roads.flatMap((r) => r.points),
      ...Object.values(lay.guards),
      ...Object.values(lay.doors),
      ...Object.values(lay.natBooths),
      ...Object.values(lay.cityGates),
    ];
    assert.ok(points.length > 10);
    for (const p of points) {
      for (const z of [0, HEIGHT.platform]) {
        const q = cityPoint(p, z);
        assert.ok(q.x >= box.x + 40 && q.x <= box.x + box.width - 40, `${name} x ${q.x} of ${JSON.stringify(box)}`);
        assert.ok(q.y >= box.y + 40 && q.y <= box.y + box.height - 40, `${name} y ${q.y} of ${JSON.stringify(box)}`);
      }
    }
  });

  test(`${name}: views never disagree on where trips stop`, () => {
    const lay = layout(scene);
    const plain = stopClusters(scene, lay);
    const city = cityStopMarks(scene, lay);
    assert.ok(plain.length > 0);
    assert.deepEqual(city.map((c) => c.carIds), plain.map((c) => c.carIds));
    city.forEach((c, i) => {
      const want = cityPoint(plain[i], HEIGHT.platform);
      assert.equal(c.x, want.x);
      assert.equal(c.y, want.y);
    });
  });
}
