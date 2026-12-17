// Layout is pure geometry over the scene JSON: deterministic, everything
// nested where it belongs, and every car's path starting at its building
// and stopping at the waypoint of the gate that blocked it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { layout, GATE_STOP, routeFor } from "../dist/js/layout.js";

const here = dirname(fileURLToPath(import.meta.url));
const scene = JSON.parse(readFileSync(join(here, "three-tier.scene.json"), "utf8"));

const inside = (inner, outer) =>
  inner.x >= outer.x && inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const contains = (r, p) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

test("deterministic", () => assert.deepEqual(layout(scene), layout(scene)));

test("districts inside their city and not overlapping", () => {
  const lay = layout(scene);
  const cities = Object.fromEntries(lay.cities.map((r) => [r.id, r]));
  for (const d of scene.districts) {
    const rect = lay.districts.find((r) => r.id === d.id);
    assert.ok(inside(rect, cities[d.city]), `${d.id} outside ${d.city}`);
  }
  for (const a of lay.districts)
    for (const b of lay.districts)
      if (a.id !== b.id) assert.ok(!overlap(a, b), `${a.id} overlaps ${b.id}`);
});

test("buildings inside their district and not overlapping", () => {
  const lay = layout(scene);
  const districts = Object.fromEntries(lay.districts.map((r) => [r.id, r]));
  for (const b of scene.buildings) {
    const rect = lay.buildings.find((r) => r.id === b.id);
    assert.ok(inside(rect, districts[b.district]), `${b.id} outside ${b.district}`);
  }
  for (const a of lay.buildings)
    for (const b of lay.buildings)
      if (a.id !== b.id) assert.ok(!overlap(a, b), `${a.id} overlaps ${b.id}`);
});

test("paths start at the source building centre", () => {
  const lay = layout(scene);
  const buildings = Object.fromEntries(lay.buildings.map((r) => [r.id, r]));
  for (const car of scene.cars) {
    const p = lay.paths[car.id];
    assert.equal(p.points.length, p.roles.length);
    assert.equal(p.roles[0], "building");
    assert.ok(contains(buildings[car.source], p.points[0]), car.id);
  }
});

test("blocked car stops at its gate's waypoint", () => {
  const p = layout(scene).paths["aws_instance.web>aws_instance.db:5432"];
  assert.equal(p.roles[p.stopAt], "destDoor");
});

test("every blocked car stops where its gate says", () => {
  const lay = layout(scene);
  for (const car of scene.cars.filter((c) => c.blocked)) {
    const p = lay.paths[car.id];
    assert.equal(p.roles[p.stopAt], GATE_STOP[car.blocked.gate], car.id);
  }
});

test("reachable car has no stop", () =>
  assert.equal(layout(scene).paths["aws_instance.web>internet:443"].stopAt, null));

test("internet car ends at the internet", () => {
  const lay = layout(scene);
  const p = lay.paths["aws_instance.web>internet:443"];
  assert.deepEqual(p.points[p.points.length - 1], lay.internet);
});

test("route of a stopped trip ends at its stop", () => {
  const lay = layout(scene);
  const id = "aws_instance.web>aws_instance.db:5432";
  const p = lay.paths[id];
  const route = routeFor(lay, id);
  assert.equal(route.stopped, true);
  assert.equal(route.reached.length, p.stopAt + 1);
  assert.deepEqual(route.rest[0], route.reached.at(-1));
  assert.equal(p.roles[p.stopAt], "destDoor");
});

test("route of an arriving trip has no rest", () => {
  const lay = layout(scene);
  const car = scene.cars.find((c) => c.reachable);
  const route = routeFor(lay, car.id);
  assert.equal(route.stopped, false);
  assert.deepEqual(route.rest, []);
  assert.deepEqual(route.reached, lay.paths[car.id].points);
});

test("unknown trip has no route", () => assert.equal(routeFor(layout(scene), "nope"), null));

// Roads, the NAT booth, and trip paths that follow the roads.
const guarded = JSON.parse(readFileSync(join(here, "guarded-db.scene.json"), "utf8"));
const same = (a, b) => a.x === b.x && a.y === b.y;
const indexOfPoint = (pts, p, from = 0) => pts.findIndex((q, i) => i >= from && same(q, p));

test("three-tier: one local road, one igw road for the public subnet, no nat road", () => {
  const lay = layout(scene);
  const ids = lay.roads.map((r) => r.id);
  assert.deepEqual(ids.filter((id) => id.startsWith("local:")), ["local:aws_vpc.main"]);
  assert.deepEqual(ids.filter((id) => id.startsWith("igw:")), ["igw:aws_subnet.public"]);
  assert.deepEqual(ids.filter((id) => id.startsWith("nat:")), []);
  const local = lay.roads.find((r) => r.kind === "local");
  assert.equal(local.direction, "two-way");
  for (const r of lay.roads) assert.equal(r.kind, r.id.split(":")[0], r.id);
  assert.equal(lay.roads.find((r) => r.kind === "igw").direction, "two-way");
});

test("three-tier: only the local road starts at the app or db junction", () => {
  const lay = layout(scene);
  // A junction is where a district's street meets the main road: directly
  // below its fence gap.
  const junctionOf = (d) => {
    const g = lay.guards[d];
    const local = lay.roads.find((r) => r.kind === "local");
    return { x: g.x, y: local.points[0].y };
  };
  for (const d of ["aws_subnet.app", "aws_subnet.db"]) {
    const j = junctionOf(d);
    const starting = lay.roads.filter((r) => same(r.points[0], j)).map((r) => r.kind);
    assert.ok(starting.every((k) => k === "local"), `${d}: ${starting}`);
  }
});

test("guarded-db: one-way nat road for the app subnet through the booth to the city gate", () => {
  const lay = layout(guarded);
  const nat = lay.roads.find((r) => r.id === "nat:aws_subnet.app");
  assert.ok(nat, "nat road missing");
  assert.equal(nat.kind, "nat");
  assert.equal(nat.direction, "one-way");
  const booth = lay.natBooths["aws_nat_gateway.nat"];
  assert.ok(booth, "booth missing");
  assert.ok(indexOfPoint(nat.points, booth) > 0, "road misses the booth");
  assert.ok(indexOfPoint(nat.points, lay.guards["aws_subnet.public"]) > 0, "road misses the public fence gap");
  assert.deepEqual(nat.points.at(-1), lay.cityGates["aws_vpc.main"]);
});

test("guarded-db: the booth sits in the public district, clear of every building", () => {
  const lay = layout(guarded);
  const booth = lay.natBooths["aws_nat_gateway.nat"];
  const pub = lay.districts.find((r) => r.id === "aws_subnet.public");
  const box = { x: booth.x - 10, y: booth.y - 10, w: 20, h: 20 };
  assert.ok(inside(box, pub), "booth outside the public district");
  for (const b of lay.buildings) assert.ok(!overlap(box, b), `booth overlaps ${b.id}`);
});

test("roads are axis-aligned", () => {
  for (const s of [scene, guarded]) {
    const lay = layout(s);
    for (const r of lay.roads)
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1], b = r.points[i];
        assert.ok(a.x === b.x || a.y === b.y, `${r.id} segment ${i}`);
      }
  }
});

for (const [name, s] of [["three-tier", scene], ["guarded-db", guarded]]) {
  test(`${name}: every trip path follows the roads`, () => {
    const lay = layout(s);
    for (const car of s.cars) {
      const p = lay.paths[car.id];
      assert.equal(p.roles.length, p.points.length, car.id);
      for (let i = 1; i < p.points.length; i++) {
        const a = p.points[i - 1], b = p.points[i];
        assert.ok(a.x === b.x || a.y === b.y, `${car.id} segment ${i}: ${JSON.stringify([a, b])}`);
      }
      if (p.stopAt !== null) assert.notEqual(p.roles[p.stopAt], "bend", car.id);
    }
  });
}

test("guarded-db: the app subnet's internet trip passes the booth, then the city gate", () => {
  const lay = layout(guarded);
  const p = lay.paths["aws_instance.app>internet:443"];
  const b = indexOfPoint(p.points, lay.natBooths["aws_nat_gateway.nat"]);
  assert.ok(b > 0, "misses the booth");
  assert.equal(p.roles[b], "natBooth");
  const g = indexOfPoint(p.points, lay.cityGates["aws_vpc.main"], b);
  assert.ok(g > b, "misses the city gate after the booth");
  assert.equal(p.roles[g], "cityGate");
  assert.deepEqual(p.points.at(-1), lay.internet);
});

test("guarded-db: the public subnet's internet trip reaches the gate without a booth", () => {
  const lay = layout(guarded);
  const p = lay.paths["aws_instance.web>internet:443"];
  assert.ok(indexOfPoint(p.points, lay.cityGates["aws_vpc.main"]) > 0);
  for (const booth of Object.values(lay.natBooths)) assert.equal(indexOfPoint(p.points, booth), -1);
  assert.ok(!p.roles.includes("natBooth"));
});

test("guarded-db: blocked cars stop where their gate says", () => {
  const lay = layout(guarded);
  for (const car of guarded.cars.filter((c) => c.blocked)) {
    const p = lay.paths[car.id];
    assert.equal(p.roles[p.stopAt], GATE_STOP[car.blocked.gate], car.id);
  }
});

test("the NAT gates stop at the booth", () => {
  assert.equal(GATE_STOP["NAT subnet route"], "natBooth");
  assert.equal(GATE_STOP["NAT subnet NACL"], "natBooth");
});

test("a NAT exit whose gateway has no subnet falls back without crashing", () => {
  const s = structuredClone(guarded);
  s.gateways[0].district = null;
  const car = s.cars.find((c) => c.id === "aws_instance.app>internet:443");
  car.reachable = false;
  car.blocked = { gate: "NAT subnet route", subject: null, explanation: "", detail: "", fix: null, lines: null };
  const lay = layout(s);
  assert.deepEqual(lay.natBooths, {});
  assert.ok(!lay.roads.some((r) => r.kind === "nat"));
  const p = lay.paths[car.id];
  assert.notEqual(p.roles[p.stopAt], "bend");
  assert.deepEqual(p.points.at(-1), lay.internet);
});

// A NAT gateway whose own subnet has no route out (natpriv: guarded-db with
// the NAT moved into the db subnet). The engine stops the trip at "NAT
// subnet route", so the map must not draw a road on from the booth.
const natpriv = JSON.parse(readFileSync(join(here, "natpriv.scene.json"), "utf8"));

test("natpriv: the NAT's subnet has no road out, so the nat road ends at the booth", () => {
  const lay = layout(natpriv);
  const nat = lay.roads.find((r) => r.id === "nat:aws_subnet.app");
  assert.ok(nat, "nat road missing");
  const booth = lay.natBooths["aws_nat_gateway.nat"];
  assert.ok(booth, "booth missing");
  assert.deepEqual(nat.points.at(-1), booth, "road goes on past the booth");
  assert.equal(indexOfPoint(nat.points, lay.cityGates["aws_vpc.main"]), -1, "road reaches the gate");
  // Up from the app junction, along its lane, up the db street to the booth.
  assert.equal(indexOfPoint(nat.points, booth), nat.points.length - 1);
  assert.deepEqual(nat.points[0], { x: lay.guards["aws_subnet.app"].x, y: lay.cityGates["aws_vpc.main"].y });
  assert.ok(indexOfPoint(nat.points, lay.guards["aws_subnet.db"]) > 0, "road misses the db fence gap");
});

test("natpriv: a trip stopped at 'NAT subnet route' stops at the booth", () => {
  const lay = layout(natpriv);
  const booth = lay.natBooths["aws_nat_gateway.nat"];
  const cars = natpriv.cars.filter((c) => c.blocked?.gate === "NAT subnet route");
  assert.ok(cars.length > 0);
  for (const car of cars) {
    const p = lay.paths[car.id];
    assert.equal(p.roles[p.stopAt], "natBooth", car.id);
    assert.deepEqual(p.points[p.stopAt], booth, car.id);
    // Nothing is drawn as still to come past the booth: there is no road on.
    assert.deepEqual(routeFor(lay, car.id).rest, [booth], car.id);
  }
});

test("guarded-db: a trip stopped at 'NAT subnet NACL' stops at the booth", () => {
  const s = structuredClone(guarded);
  const car = s.cars.find((c) => c.id === "aws_instance.app>internet:443");
  car.reachable = false;
  car.blocked = { gate: "NAT subnet NACL", subject: null, explanation: "", detail: "", fix: null, lines: null };
  const lay = layout(s);
  const p = lay.paths[car.id];
  assert.equal(p.roles[p.stopAt], "natBooth");
  assert.deepEqual(p.points[p.stopAt], lay.natBooths["aws_nat_gateway.nat"]);
});

test("natpriv: every trip path follows the roads and stops where its gate says", () => {
  const lay = layout(natpriv);
  for (const car of natpriv.cars) {
    const p = lay.paths[car.id];
    for (let i = 1; i < p.points.length; i++) {
      const a = p.points[i - 1], b = p.points[i];
      assert.ok(a.x === b.x || a.y === b.y, `${car.id} segment ${i}`);
    }
    if (car.blocked) assert.equal(p.roles[p.stopAt], GATE_STOP[car.blocked.gate], car.id);
  }
});

// The plain view writes a custom NACL's label inside its subnet, on two
// lines above its fence (and above a NAT booth's row): the layout leaves
// that room under the lowest server.
const naclTrap = JSON.parse(readFileSync(join(here, "nacl-trap.scene.json"), "utf8"));
const NACL_LABEL_ROOM = 36; // 6 above the fence + two lines of 12 and 11px text + clearance

for (const [name, s] of [["nacl-trap", naclTrap], ["guarded-db", guarded]]) {
  test(`${name}: a subnet with its own NACL has room for the label under its servers`, () => {
    const lay = layout(s);
    for (const d of s.districts.filter((x) => x.guard !== null)) {
      const rect = lay.districts.find((r) => r.id === d.id);
      const booth = s.gateways.some((g) => g.district === d.id && g.id in lay.natBooths) ? 30 : 0;
      const lowest = Math.max(...lay.buildings.filter((b) => s.buildings.find((x) => x.id === b.id).district === d.id).map((b) => b.y + b.h));
      assert.ok(rect.y + rect.h - booth - lowest >= NACL_LABEL_ROOM, `${d.id}: ${rect.y + rect.h - booth - lowest}`);
    }
  });
}
