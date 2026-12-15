// Which trip is selected and which trips the board shows, kept honest
// across edits: nothing points at a trip that's gone, and a server filter
// picks up new trips from that server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { clickBuilding, clickStop, filterTrips, reconcile, selectTrip } from "../dist/js/view.js";

const here = dirname(fileURLToPath(import.meta.url));
const scene = JSON.parse(readFileSync(join(here, "three-tier.scene.json"), "utf8"));
const web = "aws_instance.web";
const first = scene.cars[0].id;
const extra = { ...scene, cars: [...scene.cars, { ...scene.cars[0], id: "new", source: web }] };

test("selection survives an edit that keeps the trip", () => {
  assert.equal(reconcile({ selected: first, filter: null }, scene).selected, first);
});

test("selection clears when the trip is gone", () => {
  assert.equal(reconcile({ selected: "gone", filter: null }, scene).selected, null);
});

test("server filter is recomputed, so new trips from it appear", () => {
  const trips = filterTrips({ kind: "building", buildingId: web }, extra);
  assert.ok(trips.ids.includes("new"));
  assert.equal(trips.title, "Trips from web");
});

test("server filter drops when the server is gone", () => {
  const without = { ...scene, buildings: scene.buildings.filter((b) => b.id !== web) };
  assert.equal(reconcile({ selected: null, filter: { kind: "building", buildingId: web } }, without).filter, null);
});

test("stop filter is pruned, then dropped when empty", () => {
  const pruned = reconcile({ selected: null, filter: { kind: "stop", carIds: [first, "gone"] } }, scene);
  assert.deepEqual(pruned.filter, { kind: "stop", carIds: [first] });
  assert.equal(reconcile({ selected: null, filter: { kind: "stop", carIds: ["gone"] } }, scene).filter, null);
});

test("clicking a server twice clears the filter; clicking a stop selects its first trip", () => {
  const once = clickBuilding({ selected: first, filter: null }, web);
  assert.deepEqual(once, { selected: first, filter: { kind: "building", buildingId: web } });
  assert.deepEqual(clickBuilding(once, web), { selected: first, filter: null });
  const stop = clickStop({ selected: null, filter: null }, ["a", "b"]);
  assert.deepEqual(stop, { selected: "a", filter: { kind: "stop", carIds: ["a", "b"] } });
});

test("clicking the selected trip again deselects it, so the stop badges come back", () => {
  const picked = selectTrip({ selected: null, filter: null }, first);
  assert.equal(picked.selected, first);
  assert.equal(selectTrip(picked, first).selected, null);
  assert.equal(selectTrip(picked, "other").selected, "other");
});
