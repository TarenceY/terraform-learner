// The line board: one lane per trip, its stations in the engine's check
// order, stopping (✕) at the first "no" with nothing checked after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { boardLanes, INTERNET_STATIONS, PAIR_STATIONS, stationFor, stationName } from "../dist/js/board.js";
import { GATE_STOP } from "../dist/js/layout.js";

const here = dirname(fileURLToPath(import.meta.url));
const scene = JSON.parse(readFileSync(join(here, "three-tier.scene.json"), "utf8"));
const lanes = Object.fromEntries(boardLanes(scene).map((l) => [l.id, l]));

test("blocked trip: passed up to the stop, stopped once, nothing after", () => {
  const states = lanes["aws_instance.web>aws_instance.db:5432"].stations.map((s) => s.state);
  assert.deepEqual(states, ["passed", "passed", "passed", "passed", "passed", "passed", "stopped"]);
  const early = lanes["aws_instance.app>internet:443"].stations.map((s) => `${s.gate}:${s.state}`);
  assert.deepEqual(early, ["Subnet:passed", "Route table:passed", "Default route:stopped",
    "Gateway:unreached", "Public IP address:unreached", "NAT subnet route:unreached", "NAT subnet NACL:unreached",
    "Security group:unreached", "NACL:unreached"]);
});

test("every lane has one stop exactly when the trip is blocked", () => {
  for (const lane of Object.values(lanes)) {
    const stops = lane.stations.filter((s) => s.state === "stopped").length;
    assert.equal(stops, lane.reachable ? 0 : 1, lane.id);
  }
});

test("station tables match the engine's check order", () => {
  assert.deepEqual(INTERNET_STATIONS.map(([gate]) => gate),
    ["Subnet", "Route table", "Default route", "Gateway", "Public IP address", "NAT subnet route", "NAT subnet NACL",
      "Security group", "NACL"]);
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

test("stations name the AWS term, then the analogy", () => {
  assert.deepEqual(INTERNET_STATIONS, [
    ["Subnet", "subnet", "neighbourhood"],
    ["Route table", "route table", "road signs"],
    ["Default route", "0.0.0.0/0 route", "road out of town"],
    ["Gateway", "internet gateway", "town gate"],
    ["Public IP address", "public IP address", "return address"],
    ["NAT subnet route", "NAT subnet route", "exit booth's road out"],
    ["NAT subnet NACL", "NAT subnet network ACL", "exit booth's fence"],
    ["Security group", "security group", "turnstile"],
    ["NACL", "network ACL", "fence"],
  ]);
  assert.deepEqual(PAIR_STATIONS, [
    ["Subnet", "subnet", "neighbourhood"],
    ["Destination subnet", "destination subnet", "destination neighbourhood"],
    ["Same VPC", "same VPC", "same town"],
    ["Security group", "security group out", "turnstile out"],
    ["NACL", "network ACL out", "fence out"],
    ["NACL (destination)", "network ACL in", "fence in"],
    ["Security group (destination)", "security group in", "turnstile in"],
  ]);
});

test("a shared check is named for the kind of trip", () => {
  assert.deepEqual(stationFor("Security group (destination)", "pair"), { aws: "security group in", analogy: "turnstile in" });
  assert.deepEqual(stationFor("Security group", "internet"), { aws: "security group", analogy: "turnstile" });
  assert.deepEqual(stationFor("Security group", "pair"), { aws: "security group out", analogy: "turnstile out" });
});

test("an internet-gateway trip skips the two NAT stations", () => {
  const lane = lanes["aws_instance.web>internet:443"];
  assert.equal(lane.reachable, true);
  for (const s of lane.stations) {
    const nat = s.gate === "NAT subnet route" || s.gate === "NAT subnet NACL";
    assert.equal(s.state, nat ? "skipped" : "passed", s.gate);
  }
});

test("a stopped lane's later stations are unreached, never skipped", () => {
  const states = lanes["aws_instance.app>internet:443"].stations.map((s) => s.state);
  assert.ok(!states.includes("skipped"));
  assert.deepEqual(states.slice(3), Array(6).fill("unreached"));
});

test("a NAT trip passes through both NAT stations", () => {
  const checks = ["Subnet", "Route table", "Default route", "Gateway", "NAT subnet route", "NAT subnet NACL",
    "Security group", "NACL"].map((gate) => ({ gate, passed: true, detail: "ok" }));
  const nat = { ...scene, cars: [{ ...scene.cars.find((c) => c.destination === "internet"),
    id: "nat", blocked: null, reachable: true, checks }] };
  for (const s of boardLanes(nat)[0].stations) {
    // The NAT gateway uses its own address, so the server needs none.
    assert.equal(s.state, s.gate === "Public IP address" ? "skipped" : "passed", s.gate);
  }
});

test("the NAT stations are named", () => {
  assert.equal(stationFor("NAT subnet NACL").aws, "NAT subnet network ACL");
  assert.equal(stationFor("NAT subnet route").aws, "NAT subnet route");
  assert.deepEqual(INTERNET_STATIONS.map(([gate]) => gate).slice(3, 8),
    ["Gateway", "Public IP address", "NAT subnet route", "NAT subnet NACL", "Security group"]);
  assert.equal(GATE_STOP["NAT subnet route"], "natBooth");
  assert.equal(GATE_STOP["NAT subnet NACL"], "natBooth");
});

test("stationName: sentence-cased AWS term, analogy in brackets", () => {
  assert.equal(stationName("Security group", "pair"), "Security group out (turnstile out)");
  assert.equal(stationName("Default route", "internet"), "0.0.0.0/0 route (road out of town)");
  assert.equal(stationName("Gateway", "internet"), "Internet gateway (town gate)");
});

test("a missing public address stops at the town gate", () => {
  assert.equal(stationName("Public IP address", "internet"), "Public IP address (return address)");
  assert.equal(GATE_STOP["Public IP address"], "cityGate");
});
