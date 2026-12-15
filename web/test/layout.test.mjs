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
