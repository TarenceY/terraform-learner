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
  leaveRoom,
  lookInsideTarget,
  pickTrip,
  pressEscape,
  shouldAutoZoom,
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
  assert.equal(reconcile({ selected: first, filter: null, inspect: null, room: null, leftRoomFor: null }, scene).selected, first);
});

test("selection clears when the trip is gone", () => {
  assert.equal(reconcile({ selected: "gone", filter: null, inspect: null, room: null, leftRoomFor: null }, scene).selected, null);
});

test("server filter is recomputed, so new trips from it appear", () => {
  const trips = filterTrips({ kind: "building", buildingId: web }, extra);
  assert.ok(trips.ids.includes("new"));
  assert.equal(trips.title, "Connections from web");
});

test("server filter drops when the server is gone", () => {
  const without = { ...scene, buildings: scene.buildings.filter((b) => b.id !== web) };
  assert.equal(reconcile({ selected: null, filter: { kind: "building", buildingId: web }, inspect: null, room: null, leftRoomFor: null }, without).filter, null);
});

test("stop filter is pruned, then dropped when empty", () => {
  const pruned = reconcile({ selected: null, filter: { kind: "stop", carIds: [first, "gone"] }, inspect: null, room: null, leftRoomFor: null }, scene);
  assert.deepEqual(pruned.filter, { kind: "stop", carIds: [first] });
  assert.equal(reconcile({ selected: null, filter: { kind: "stop", carIds: ["gone"] }, inspect: null, room: null, leftRoomFor: null }, scene).filter, null);
});

test("clicking a server twice clears the filter; clicking a stop selects its first trip", () => {
  const once = clickBuilding({ selected: first, filter: null, inspect: null, room: null, leftRoomFor: null }, web);
  assert.deepEqual(once, { selected: first, filter: { kind: "building", buildingId: web }, inspect: null, room: null, leftRoomFor: null });
  assert.deepEqual(clickBuilding(once, web), { selected: first, filter: null, inspect: null, room: null, leftRoomFor: null });
  const stop = clickStop({ selected: null, filter: null, inspect: null, room: null, leftRoomFor: null }, ["a", "b"]);
  assert.deepEqual(stop, { selected: "a", filter: { kind: "stop", carIds: ["a", "b"] }, inspect: null, room: null, leftRoomFor: null });
});

test("clicking the selected trip again deselects it, so the stop badges come back", () => {
  const picked = selectTrip({ selected: null, filter: null, inspect: null, room: null, leftRoomFor: null }, first);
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

test("inspecting a gate clears an off-path selected trip, keeps the filter and opens the room", () => {
  const filter = { kind: "building", buildingId: web };
  const off = scene.cars.find((c) => c.source !== web && c.destination !== web).id;
  const next = inspectGate({ ...blank, selected: off, filter }, dbGate, scene);
  assert.deepEqual(next, { selected: null, filter, inspect: dbGate, room: web, leftRoomFor: null });
});
test("selecting a trip clears the inspected gate", () => {
  assert.equal(selectTrip({ selected: null, filter: null, inspect: dbGate, room: null, leftRoomFor: null }, first).inspect, null);
});

test("an inspected gate is dropped when its server or subnet is gone, kept otherwise", () => {
  const view = { selected: null, filter: null, inspect: dbGate, room: null, leftRoomFor: null };
  assert.deepEqual(reconcile(view, scene).inspect, dbGate);
  const without = { ...scene, buildings: scene.buildings.filter((b) => b.id !== web) };
  assert.equal(reconcile(view, without).inspect, null);
  const fence = { kind: "fence", districtId: scene.districts[0].id };
  assert.deepEqual(reconcile({ ...view, inspect: fence, room: null, leftRoomFor: null }, scene).inspect, fence);
  assert.equal(reconcile({ ...view, inspect: { kind: "fence", districtId: "gone" } }, scene).inspect, null);
});

// The room: the guarded-db fixture has a trip stopped at db's security group.
const guarded = JSON.parse(readFileSync(join(here, "guarded-db.scene.json"), "utf8"));
const db = "aws_instance.db";
const stopped = "aws_instance.db>aws_instance.app:8080";
const arrives = "aws_instance.app>aws_instance.db:5432";
const carOf = (id) => guarded.cars.find((c) => c.id === id);
const blank = { selected: null, filter: null, inspect: null, room: null, leftRoomFor: null };

test("shouldAutoZoom names the stopped server, and only for a security group stop", () => {
  assert.equal(shouldAutoZoom(blank, carOf(stopped), guarded), db);
  assert.equal(shouldAutoZoom(blank, carOf(arrives), guarded), null);
  assert.equal(shouldAutoZoom(blank, carOf("aws_instance.web>aws_instance.db:5432"), guarded), null);
  assert.equal(shouldAutoZoom(blank, null, guarded), null);
});

test("shouldAutoZoom returns null after leaving", () => {
  assert.equal(shouldAutoZoom({ ...blank, leftRoomFor: stopped }, carOf(stopped), guarded), null);
});

test("shouldAutoZoom ignores a trip already zoomed", () => {
  assert.equal(shouldAutoZoom({ ...blank, room: db }, carOf(stopped), guarded), null);
});

test("reconcile keeps the room", () => {
  const v = { ...blank, selected: stopped, room: db, leftRoomFor: stopped };
  assert.deepEqual(reconcile(v, guarded), v);
});

test("reconcile closes a room whose server is gone", () => {
  const without = { ...guarded, buildings: guarded.buildings.filter((b) => b.id !== db) };
  assert.equal(reconcile({ ...blank, room: db }, without).room, null);
  const noCar = { ...guarded, cars: guarded.cars.filter((c) => c.id !== stopped) };
  assert.equal(reconcile({ ...blank, leftRoomFor: stopped }, noCar).leftRoomFor, null);
});

test("inspectGate on the trip's path keeps it and opens the room; off the path clears it", () => {
  const on = inspectGate({ ...blank, selected: arrives }, { kind: "turnstile", buildingId: db }, guarded);
  assert.equal(on.selected, arrives);
  assert.equal(on.room, db);
  const off = inspectGate({ ...blank, selected: arrives }, { kind: "turnstile", buildingId: "aws_instance.web" }, guarded);
  assert.equal(off.selected, null);
});

test("pressEscape leaves the room first, then clears the trip", () => {
  const one = pressEscape({ ...blank, selected: stopped, room: db });
  assert.equal(one.room, null);
  assert.equal(one.selected, stopped);
  assert.equal(one.leftRoomFor, stopped);
  assert.equal(pressEscape(one).selected, null);
  assert.equal(leaveRoom({ ...blank, selected: arrives, room: db }).leftRoomFor, arrives);
});

test("selectTrip clears leftRoomFor for a different trip, and the room", () => {
  const v = { ...blank, selected: stopped, room: db, leftRoomFor: stopped };
  const next = selectTrip(v, arrives);
  assert.equal(next.leftRoomFor, null);
  assert.equal(next.room, null);
});

test("pickTrip (Try your own trip) follows selectTrip's room rules but never toggles off", () => {
  const inRoom = { ...blank, selected: stopped, room: db, inspect: { kind: "turnstile", buildingId: db } };
  const other = pickTrip(inRoom, arrives);
  assert.equal(other.selected, arrives);
  assert.equal(other.room, null);
  assert.equal(other.inspect, null);
  assert.equal(other.leftRoomFor, null);
  // a trip the person left the room for, picked again: still selected, still left
  const left = leaveRoom({ ...blank, selected: stopped, room: db });
  const same = pickTrip(left, stopped);
  assert.equal(same.selected, stopped);
  assert.equal(same.leftRoomFor, stopped);
  assert.equal(pickTrip({ ...left, room: db }, stopped).room, null);
  // a different trip forgets the room that was left
  assert.equal(pickTrip(left, arrives).leftRoomFor, null);
});

test("lookInsideTarget picks the server to open for a trip that arrives", () => {
  assert.equal(lookInsideTarget(carOf(arrives)), db);
  assert.equal(lookInsideTarget(carOf("aws_instance.app>internet:443")), "aws_instance.app");
  assert.equal(lookInsideTarget(carOf(stopped)), null);
});

test("clickStop follows selectTrip's room rules: a different trip forgets leaving a room", () => {
  const left = leaveRoom({ ...blank, selected: stopped, room: db });
  assert.equal(left.leftRoomFor, stopped);
  const b = clickStop(left, [arrives]);
  assert.equal(b.room, null);
  assert.equal(b.leftRoomFor, null);
  const a = clickStop(b, [stopped]);
  assert.equal(a.selected, stopped);
  assert.equal(a.leftRoomFor, null);
  assert.equal(shouldAutoZoom(a, carOf(stopped), guarded), db);
  // the same trip again keeps it, as selectTrip does
  assert.equal(clickStop(left, [stopped]).leftRoomFor, stopped);
  assert.equal(clickStop({ ...blank, selected: stopped, room: db }, [arrives]).room, null);
});

test("networkKey: same network, new trips, same key; different network or example, different key", async () => {
  const { networkKey } = await import("../dist/js/view.js");
  const read = (n) => JSON.parse(readFileSync(join(here, `${n}.scene.json`), "utf8"));
  const guarded = read("guarded-db");
  const more = { ...guarded, cars: [...guarded.cars, { ...guarded.cars[0], id: "extra" }] };
  assert.equal(networkKey(guarded, "guarded-db"), networkKey(more, "guarded-db"));
  assert.notEqual(networkKey(read("three-tier"), "three-tier"), networkKey(guarded, "guarded-db"));
  assert.notEqual(networkKey(guarded, "a"), networkKey(guarded, "b"));
});

test("filter titles use the AWS term, not the analogy word", () => {
  const ids = scene.cars.map((c) => c.id);
  const t = filterTrips({ kind: "stop", carIds: ids }, scene);
  assert.equal(t.title, "Connections stopped here");
});

test("the last server deleted: everything that pointed at it lets go", () => {
  const bare = JSON.parse(readFileSync(join(here, "two-az.scene.json"), "utf8"));
  const looking = { selected: first, filter: { kind: "building", buildingId: web }, inspect: dbGate, room: web, leftRoomFor: first };
  assert.deepEqual(reconcile(looking, bare), blank);
  assert.equal(reconcile({ ...blank, filter: { kind: "stop", carIds: [first] } }, bare).filter, null);
});
