// Which trip is selected and which trips the board shows, kept honest
// across edits: nothing points at a trip that's gone, and a server filter
// picks up new trips from that server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAP_MODE_KEY,
  clickBuilding,
  clickStop,
  filterTrips,
  inspectGate,
  loadMapMode,
  reconcile,
  saveMapMode,
  selectTrip,
} from "../dist/js/view.js";

const here = dirname(fileURLToPath(import.meta.url));
const scene = JSON.parse(readFileSync(join(here, "three-tier.scene.json"), "utf8"));
const web = "aws_instance.web";
const first = scene.cars[0].id;
const extra = { ...scene, cars: [...scene.cars, { ...scene.cars[0], id: "new", source: web }] };

test("selection survives an edit that keeps the trip", () => {
  assert.equal(reconcile({ selected: first, filter: null, inspect: null }, scene).selected, first);
});

test("selection clears when the trip is gone", () => {
  assert.equal(reconcile({ selected: "gone", filter: null, inspect: null }, scene).selected, null);
});

test("server filter is recomputed, so new trips from it appear", () => {
  const trips = filterTrips({ kind: "building", buildingId: web }, extra);
  assert.ok(trips.ids.includes("new"));
  assert.equal(trips.title, "Trips from web");
});

test("server filter drops when the server is gone", () => {
  const without = { ...scene, buildings: scene.buildings.filter((b) => b.id !== web) };
  assert.equal(reconcile({ selected: null, filter: { kind: "building", buildingId: web }, inspect: null }, without).filter, null);
});

test("stop filter is pruned, then dropped when empty", () => {
  const pruned = reconcile({ selected: null, filter: { kind: "stop", carIds: [first, "gone"] }, inspect: null }, scene);
  assert.deepEqual(pruned.filter, { kind: "stop", carIds: [first] });
  assert.equal(reconcile({ selected: null, filter: { kind: "stop", carIds: ["gone"] }, inspect: null }, scene).filter, null);
});

test("clicking a server twice clears the filter; clicking a stop selects its first trip", () => {
  const once = clickBuilding({ selected: first, filter: null, inspect: null }, web);
  assert.deepEqual(once, { selected: first, filter: { kind: "building", buildingId: web }, inspect: null });
  assert.deepEqual(clickBuilding(once, web), { selected: first, filter: null, inspect: null });
  const stop = clickStop({ selected: null, filter: null, inspect: null }, ["a", "b"]);
  assert.deepEqual(stop, { selected: "a", filter: { kind: "stop", carIds: ["a", "b"] }, inspect: null });
});

test("clicking the selected trip again deselects it, so the stop badges come back", () => {
  const picked = selectTrip({ selected: null, filter: null, inspect: null }, first);
  assert.equal(picked.selected, first);
  assert.equal(selectTrip(picked, first).selected, null);
  assert.equal(selectTrip(picked, "other").selected, "other");
});

// The City/Plain switch is remembered in the browser; City is the default,
// so anything but a stored "plain" (nothing, junk, "city") means City.
test("the map mode loads as city unless plain was stored", () => {
  const stored = (value) => ({ getItem: (key) => (key === MAP_MODE_KEY ? value : null) });
  assert.equal(MAP_MODE_KEY, "tfsandbox-map-mode");
  assert.equal(loadMapMode(stored(null)), "city");
  assert.equal(loadMapMode(stored("junk")), "city");
  assert.equal(loadMapMode(stored("city")), "city");
  assert.equal(loadMapMode(stored("plain")), "plain");
});

test("saving the map mode writes it under its key", () => {
  const written = [];
  saveMapMode({ setItem: (key, value) => written.push([key, value]) }, "plain");
  assert.deepEqual(written, [[MAP_MODE_KEY, "plain"]]);
});

// Looking inside a gate shares the side panel with a trip: one at a time.
const dbGate = { kind: "turnstile", buildingId: "aws_instance.web" };

test("inspecting a gate clears the selected trip and keeps the filter", () => {
  const filter = { kind: "building", buildingId: web };
  const next = inspectGate({ selected: first, filter, inspect: null }, dbGate);
  assert.deepEqual(next, { selected: null, filter, inspect: dbGate });
});

test("selecting a trip clears the inspected gate", () => {
  assert.equal(selectTrip({ selected: null, filter: null, inspect: dbGate }, first).inspect, null);
});

test("an inspected gate is dropped when its server or subnet is gone, kept otherwise", () => {
  const view = { selected: null, filter: null, inspect: dbGate };
  assert.deepEqual(reconcile(view, scene).inspect, dbGate);
  const without = { ...scene, buildings: scene.buildings.filter((b) => b.id !== web) };
  assert.equal(reconcile(view, without).inspect, null);
  const fence = { kind: "fence", districtId: scene.districts[0].id };
  assert.deepEqual(reconcile({ ...view, inspect: fence }, scene).inspect, fence);
  assert.equal(reconcile({ ...view, inspect: { kind: "fence", districtId: "gone" } }, scene).inspect, null);
});
