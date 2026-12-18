// The panel's one-sentence "why" for every station, in AWS words with the analogy beside them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { INTERNET_STATIONS, PAIR_STATIONS } from "../dist/js/board.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHORT_WHY, gateDetails } from "../dist/js/panel.js";
import { fenceAnalogy } from "../dist/js/look.js";
import { STALE_WORDS } from "../dist/js/words.js";

const here = dirname(fileURLToPath(import.meta.url));
const guardedDb = JSON.parse(readFileSync(join(here, "guarded-db.scene.json"), "utf8"));

const gates = [...new Set([...INTERNET_STATIONS, ...PAIR_STATIONS].map(([gate]) => gate))];

test("every station has a one-sentence why", () => {
  for (const gate of gates) {
    assert.equal(typeof SHORT_WHY[gate], "string", gate);
    assert.ok(SHORT_WHY[gate].endsWith("."), gate);
  }
});

test("short whys use no leftover metro words", () => {
  for (const [gate, text] of Object.entries(SHORT_WHY)) assert.doesNotMatch(text, STALE_WORDS, gate);
});

test("two VPCs are two towns", () => {
  assert.match(SHORT_WHY["Same VPC"], /\btowns?\b/);
});

test("the NAT gates have their sentences", () => {
  assert.equal(SHORT_WHY["NAT subnet route"],
    "The NAT gateway's own subnet has no route to an internet gateway, so the exit leads nowhere.");
  assert.equal(SHORT_WHY["NAT subnet NACL"],
    "The network ACL on the NAT gateway's subnet blocked it, on the way through or on the way back.");
});

test("a turnstile's details: its groups' rules and the two lights", () => {
  const d = gateDetails(guardedDb, { kind: "turnstile", buildingId: "aws_instance.db" });
  assert.equal(d.title, "db · security groups");
  assert.equal(d.subtitle, "In: some. Out: nothing.");
  assert.ok(d.sections.some((s) => s.lines.includes("tcp 5432 from app_sg")));
  assert.ok(d.sections.some((s) => s.lines.includes("nothing")));
  assert.deepEqual(d.codeLines, [124, 133]);
});

test("a custom fence's details: the network ACL's rules", () => {
  const d = gateDetails(guardedDb, { kind: "fence", districtId: "aws_subnet.db" });
  assert.equal(d.title, "aws_network_acl.db");
  assert.ok(d.sections.some((s) => s.lines.includes("105 deny tcp 5432 from 10.0.0.0/16")));
  assert.deepEqual(d.codeLines, [168, 203]);
});

test("the default fence says it lets everything through", () => {
  const d = gateDetails(guardedDb, { kind: "fence", districtId: "aws_subnet.app" });
  assert.equal(d.title, "default network ACL");
  assert.deepEqual(d.sections.flatMap((s) => s.lines), ["lets all traffic in and out"]);
  assert.equal(d.codeLines, null);
});

test("both views name a custom fence by its address, with the analogy word for its strength", () => {
  const district = (id) => guardedDb.districts.find((x) => x.id === id);
  assert.deepEqual(fenceAnalogy(district("aws_subnet.db"), guardedDb.guard_rules), { aws: "aws_network_acl.db", analogy: "fence" });
  assert.equal(fenceAnalogy(district("aws_subnet.app"), guardedDb.guard_rules), null);
  const open = guardedDb.guard_rules.map((g) => ({ ...g, allows_all: true }));
  assert.equal(fenceAnalogy(district("aws_subnet.db"), open).analogy, "low fence");
});

test("a server with two groups gets each group's own Terraform lines, never the span between", () => {
  const scene = structuredClone(guardedDb);
  const web = scene.buildings.find((b) => b.id === "aws_instance.web");
  const db = guardedDb.buildings.find((b) => b.id === "aws_instance.db");
  web.gate.groups = [web.gate.groups[0], db.gate.groups[0]];
  const d = gateDetails(scene, { kind: "turnstile", buildingId: "aws_instance.web" });
  assert.equal(d.codeLines, null);
  assert.deepEqual(d.sections.map((s) => s.codeLines), [[91, 100], [124, 133]]);
});
