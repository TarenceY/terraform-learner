// The city view lifts the shared ground plan and projects it isometrically.
// Pure parts only: the projection, the box it all fits in, and the stop
// marks, which must sit on the same layout points as the plain view's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HEIGHT, ISO_SCALE, cityBounds, cityGateArch, cityInternetBox, cityPoint, citySubnetNameBoxes, cityGateColumn, cityRoadLabelSpots, cityServerBoxes, cityStopMarks, cityVpcBox, renderCity } from "../dist/js/city.js";
import { GATE_STEP, layout, stopClusters } from "../dist/js/layout.js";
import { useDom } from "./dom.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const load = (name) => JSON.parse(readFileSync(join(here, name), "utf8"));
const scenes = {
  "three-tier": load("three-tier.scene.json"),
  "guarded-db": load("guarded-db.scene.json"),
  "broken-net": load("broken-net.scene.json"),
  "nacl-trap": load("nacl-trap.scene.json"),
  natpriv: load("natpriv.scene.json"),
  // two servers in one subnet, and a second VPC
  twovpc: load("twovpc.scene.json"),
};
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

const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

for (const [name, scene] of Object.entries(scenes)) {
  test(`${name}: no server's name, turnstile, sign or stop mark overlaps another server's`, () => {
    const lay = layout(scene);
    const boxes = cityServerBoxes(scene, lay);
    const ids = Object.keys(boxes);
    assert.equal(ids.length, scene.buildings.length);
    for (const a of ids)
      for (const b of ids) {
        if (a >= b) continue;
        for (const p of boxes[a])
          for (const q of boxes[b])
            assert.ok(!hit(p, q), `${a} ${p.what} ${JSON.stringify(p)} overlaps ${b} ${q.what} ${JSON.stringify(q)}`);
      }
  });
}

test("the servers that share a subnet are what the overlap check is for", () => {
  for (const name of ["broken-net", "twovpc"]) {
    const counts = {};
    for (const b of scenes[name].buildings) counts[b.district] = (counts[b.district] ?? 0) + 1;
    assert.ok(Object.values(counts).some((n) => n > 1), name);
  }
});

test("twovpc: the second VPC's gateway words stay clear of the first VPC", () => {
  const scene = scenes.twovpc;
  const lay = layout(scene);
  assert.equal(lay.cities.length, 2);
  for (let n = 0; n + 1 < lay.cities.length; n++) {
    const before = cityVpcBox(scene, lay, lay.cities[n].id);
    const column = cityGateColumn(lay, lay.cities[n + 1].id);
    assert.ok(!hit(column, before), `${JSON.stringify(column)} overlaps ${JSON.stringify(before)}`);
  }
});

test("twovpc: each VPC's own gateway words sit inside its box", () => {
  const lay = layout(scenes.twovpc);
  for (const c of lay.cities) {
    const box = cityVpcBox(scenes.twovpc, lay, c.id);
    const column = cityGateColumn(lay, c.id);
    assert.ok(box.x <= column.x && box.y <= column.y, c.id);
  }
});

test("a NAT road that ends at its booth is labelled at its lane, not by the gateway", () => {
  const spot = (name) => {
    const scene = scenes[name];
    const lay = layout(scene);
    return { lay, scene, spot: cityRoadLabelSpots(lay).find((s) => s.kind === "nat") };
  };
  const inCol = (lay, at) => {
    const out = [];
    for (const id of Object.keys(lay.cityGates)) {
      const c = cityGateColumn(lay, id);
      out.push(at.x >= c.x && at.x <= c.x + c.w && at.y >= c.y && at.y <= c.y + c.h);
    }
    return out.some(Boolean);
  };
  const np = spot("natpriv");
  assert.ok(np.spot);
  assert.equal(inCol(np.lay, np.spot.at), false);
  const booths = Object.values(np.lay.natBooths);
  const road = np.lay.roads.find((r) => r.kind === "nat" && booths.some((b) => b.x === r.points.at(-1).x && b.y === r.points.at(-1).y));
  const [, a, b] = road.points;
  const mid = cityPoint({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  assert.ok(Math.hypot(np.spot.at.x - mid.x, np.spot.at.y - mid.y) <= 40);
  const g = spot("guarded-db");
  assert.ok(g.spot);
  assert.equal(inCol(g.lay, g.spot.at), true);
});

// The globe floats above the town: it and its "Internet" label stay clear
// of everything a VPC draws, its subnets' names included.
for (const [name, scene] of Object.entries(scenes)) {
  test(`${name}: the globe and its label stay clear of every VPC`, () => {
    const lay = layout(scene);
    const globe = cityInternetBox(lay);
    for (const c of lay.cities) {
      const vpc = cityVpcBox(scene, lay, c.id);
      assert.ok(!hit(globe, vpc), `${JSON.stringify(globe)} overlaps ${c.id} ${JSON.stringify(vpc)}`);
    }
  });
}

// No subnet's name stands under the globe, where it would read as the
// globe's caption: the globe floats off to the side of every name.
for (const [name, scene] of Object.entries(scenes)) {
  test(`${name}: no subnet's name sits under the globe`, () => {
    const lay = layout(scene);
    const globe = cityInternetBox(lay);
    for (const [id, box] of Object.entries(citySubnetNameBoxes(scene, lay))) {
      const side = box.x >= globe.x + globe.w + 8 || box.x + box.w <= globe.x - 8;
      assert.ok(side, `${id} ${JSON.stringify(box)} under the globe ${JSON.stringify(globe)}`);
    }
  });
}

test("the town gate straddles the road out", () => {
  const a = cityGateArch({ x: 100, y: 200 });
  const [far, near] = a.pillars[0].y < a.pillars[1].y ? a.pillars : [a.pillars[1], a.pillars[0]];
  assert.ok(far.y + far.h <= 200);
  assert.ok(near.y >= 200);
  assert.ok(near.y - (far.y + far.h) >= 22);
  // between the arrival column (x = 100) and the climb, clear of 5-wide road beds
  for (const p of a.pillars) assert.ok(p.x >= 100 - GATE_STEP + 3 && p.x + p.w <= 100 - 3, `${p.x}..${p.x + p.w}`);
  assert.ok(far.y + far.h <= 200 - 2.5);
  assert.ok(near.y >= 200 + 2.5);
});

for (const [name, scene] of Object.entries(scenes)) {
  test(`${name}: no road runs through a town gate pillar`, () => {
    const lay = layout(scene);
    for (const g of Object.values(lay.cityGates)) {
      for (const pillar of cityGateArch(g).pillars) {
        for (const road of [...lay.roads, ...Object.values(lay.paths)]) {
          for (let i = 1; i < road.points.length; i++) {
            const [a, b] = [road.points[i - 1], road.points[i]];
            for (let t = 0; t <= 100; t++) {
              const x = a.x + ((b.x - a.x) * t) / 100;
              const y = a.y + ((b.y - a.y) * t) / 100;
              const hit = x > pillar.x - 2.5 && x < pillar.x + pillar.w + 2.5 && y > pillar.y - 2.5 && y < pillar.y + pillar.h + 2.5;
              assert.ok(!hit, `${name}: road ${road.id ?? "trip"} at ${x},${y}`);
            }
          }
        }
      }
    }
  });

  test(`${name}: the gate words stay clear of the arch on screen`, () => {
    const lay = layout(scene);
    for (const [id, g] of Object.entries(lay.cityGates)) {
      const col = cityGateColumn(lay, id);
      const a = cityGateArch(g);
      for (const r of [...a.pillars, a.lintel]) {
        const z = r === a.lintel ? a.pillarH + a.lintelH : a.pillarH;
        const ps = [0, z].flatMap((zz) => [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].map(([x, y]) => cityPoint({ x, y }, zz)));
        const [x0, x1] = [Math.min(...ps.map((p) => p.x)), Math.max(...ps.map((p) => p.x))];
        const [y0, y1] = [Math.min(...ps.map((p) => p.y)), Math.max(...ps.map((p) => p.y))];
        const hit = x0 < col.x + col.w && x1 > col.x && y0 < col.y + col.h && y1 > col.y;
        assert.ok(!hit, `${name}: arch ${x0}..${x1} x ${y0}..${y1} meets words ${col.x}..${col.x + col.w} x ${col.y}..${col.y + col.h}`);
      }
    }
  });
}

test("the train fits under the lintel, and the gate is no taller than the tower was", () => {
  const a = cityGateArch({ x: 100, y: 200 });
  assert.ok(a.pillarH >= HEIGHT.train + 10);
  assert.ok(a.pillarH + a.lintelH <= 56);
  for (const p of a.pillars) {
    assert.ok(a.lintel.x <= p.x && a.lintel.x + a.lintel.w >= p.x + p.w);
    assert.ok(a.lintel.y <= p.y && a.lintel.y + a.lintel.h >= p.y + p.h);
  }
});

for (const [name, scene] of Object.entries(scenes)) {
  test(`${name}: every corner of every town gate lies inside cityBounds`, () => {
    const lay = layout(scene);
    const b = cityBounds(lay);
    for (const g of Object.values(lay.cityGates)) {
      const a = cityGateArch(g);
      for (const r of [...a.pillars, a.lintel]) {
        const z = r === a.lintel ? a.pillarH + a.lintelH : a.pillarH;
        for (const c of [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x, y: r.y + r.h }, { x: r.x + r.w, y: r.y + r.h }]) {
          const p = cityPoint(c, z);
          assert.ok(p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height, `${name} ${p.x},${p.y}`);
        }
      }
    }
  });
}

test("3D: a VPC with a gateway gets an arch, one without gets the wall", () => {
  useDom();
  const draw = (scene) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    renderCity(svg, scene, layout(scene), { onBuildingClick() {}, onStopClick() {}, onInspect() {}, highlight: null, route: null });
    return svg;
  };
  const svg = draw(scenes["three-tier"]);
  assert.equal(svg.querySelectorAll(".city-gate").length, 1);
  assert.equal(svg.querySelectorAll(".city-gate g.gate-pillar").length, 2);
  assert.equal(svg.querySelectorAll(".city-gate g.gate-lintel").length, 1);
  const bare = structuredClone(scenes["three-tier"]);
  bare.cities[0].gate = null;
  const w = draw(bare);
  assert.equal(w.querySelectorAll(".city-gate").length, 0);
  assert.equal(w.querySelectorAll(".city-wall").length, 1);
  assert.ok(w.textContent.includes("no internet gateway"));
  assert.ok(w.textContent.includes("(no town gate)"));
  assert.equal(draw(scenes.twovpc).querySelectorAll(".city-gate").length, 2);
});

test("3D: a VPC with a gateway draws a short road out under the arch", () => {
  useDom();
  const draw = (scene) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    renderCity(svg, scene, layout(scene), { onBuildingClick() {}, onStopClick() {}, onInspect() {}, highlight: null, route: null });
    return svg;
  };
  assert.equal(draw(scenes["three-tier"]).querySelectorAll(".road-out .road-bed").length, 1);
  assert.equal(draw(scenes.twovpc).querySelectorAll(".road-out .road-bed").length, 2);
  const bare = structuredClone(scenes["three-tier"]);
  bare.cities[0].gate = null;
  assert.equal(draw(bare).querySelectorAll(".road-out").length, 0);
  assert.equal(draw(scenes["three-tier"]).querySelector(".road-out").getAttribute("class"), "road igw road-out");
  // its ground-plan segment runs along y = gate.y between the pillars, past both
  const g = layout(scenes["three-tier"]).cityGates[scenes["three-tier"].cities[0].id];
  const a = cityGateArch(g);
  const [x0, x1] = [g.x - GATE_STEP, g.x];
  for (const p of a.pillars) assert.ok(x0 <= p.x && x1 >= p.x + p.w && (p.y + p.h <= g.y - 2.5 || p.y >= g.y + 2.5));
});
