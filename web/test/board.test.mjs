// The line board: one lane per trip, its stations in the engine's check
// order, stopping (✕) at the first "no" with nothing checked after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { boardLanes, INTERNET_STATIONS, PAIR_STATIONS, stationFor } from "../dist/js/board.js";
import { GATE_STOP } from "../dist/js/layout.js";

const here = dirname(fileURLToPath(import.meta.url));
const scene = JSON.parse(readFileSync(join(here, "three-tier.scene.json"), "utf8"));
const lanes = Object.fromEntries(boardLanes(scene).map((l) => [l.id, l]));

test("blocked trip: passed up to the stop, stopped once, nothing after", () => {
  const states = lanes["aws_instance.web>aws_instance.db:5432"].stations.map((s) => s.state);
  assert.deepEqual(states, ["passed", "passed", "passed", "passed", "passed", "passed", "stopped"]);
  const early = lanes["aws_instance.app>internet:443"].stations.map((s) => `${s.gate}:${s.state}`);
  assert.deepEqual(early, ["Subnet:passed", "Route table:passed", "Default route:stopped",
    "Gateway:unreached", "Security group:unreached", "NACL:unreached"]);
});

test("every lane has one stop exactly when the trip is blocked", () => {
  for (const lane of Object.values(lanes)) {
    const stops = lane.stations.filter((s) => s.state === "stopped").length;
    assert.equal(stops, lane.reachable ? 0 : 1, lane.id);
  }
});

test("station tables match the engine's check order", () => {
  assert.deepEqual(INTERNET_STATIONS.map(([gate]) => gate),
    ["Subnet", "Route table", "Default route", "Gateway", "Security group", "NACL"]);
  assert.deepEqual(PAIR_STATIONS.map(([gate]) => gate),
    ["Subnet", "Destination subnet", "Same VPC", "Security group", "NACL", "NACL (destination)",
      "Security group (destination)"]);
});

test("every gate the map can stop at has a station", () => {
  for (const gate of Object.keys(GATE_STOP)) assert.notEqual(stationFor(gate).aws, "", gate);
});

test("labels use server names", () => {
  const lane = lanes["aws_instance.web>aws_instance.db:5432"];
  assert.equal(lane.sourceLabel, "web");
  assert.equal(lane.destinationLabel, "db");
});

test("a shared check is named for the kind of trip", () => {
  assert.equal(stationFor("Security group", "pair").name, "Ticket gate out");
  assert.equal(stationFor("NACL", "pair").name, "Zone barrier out");
  assert.equal(stationFor("Security group", "internet").name, "Ticket gate");
  assert.equal(stationFor("Security group (destination)", "pair").name, "Ticket gate in");
});
