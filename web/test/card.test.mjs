// The hover card: what each map element's card says, and where it sits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fenceCard, internetCard, noteCard, internetGatewayCard, natGatewayCard, placeCard, serverCard, subnetCard, turnstileCard, vpcCard,
} from "../dist/js/card.js";
import { named } from "../dist/js/words.js";

const here = dirname(fileURLToPath(import.meta.url));
const load = (name) => JSON.parse(readFileSync(join(here, `${name}.scene.json`), "utf8"));
const threeTier = load("three-tier");
const guarded = load("guarded-db");
const building = (scene, id) => scene.buildings.find((b) => b.id === id);
const district = (scene, id) => scene.districts.find((d) => d.id === id);
const row = (card, label) => card.rows.find(([l]) => l === label)?.[1];

test("a server's card: its subnet, private IP, turnstile and how many connections reach it", () => {
  const card = serverCard(threeTier, building(threeTier, "aws_instance.db"));
  assert.equal(card.title, `${named("instance")} · db`);
  assert.equal(row(card, "Subnet"), "three-tier-db-subnet · 10.0.3.0/24");
  assert.equal(row(card, "Private IP"), "not set");
  assert.equal(row(card, "Security groups (turnstile)"), "db_sg");
  assert.equal(row(card, "Reached by"), "1 of 2 connections");
  assert.equal(card.hint, "Click its turnstile to look inside");
});

test("a server with a literal private IP shows it", () => {
  const db = { ...building(threeTier, "aws_instance.db"), private_ip: "10.0.3.10" };
  assert.equal(row(serverCard(threeTier, db), "Private IP"), "10.0.3.10");
});

test("a server in no subnet says so", () => {
  const lost = { ...building(threeTier, "aws_instance.db"), district: "aws_subnet.nowhere" };
  assert.equal(row(serverCard(threeTier, lost), "Subnet"), "none");
});

test("a server no connection is aimed at says so, not 0 of 0", () => {
  assert.equal(row(serverCard(threeTier, building(threeTier, "aws_instance.web")), "Reached by"), "no connections aimed at it");
});

test("a turnstile card shows at most 3 rules a direction, then how many more", () => {
  const db = building(threeTier, "aws_instance.db");
  const group = { ...db.gate.groups[0], rules_in: ["tcp 1", "tcp 2", "tcp 3", "tcp 4", "tcp 5"] };
  const card = turnstileCard({ ...db, gate: { ...db.gate, groups: [group] } });
  assert.ok(card.title.startsWith(named("securityGroup")), card.title);
  assert.deepEqual(card.rows.filter(([l]) => l === "db_sg in").map(([, v]) => v), ["tcp 1", "tcp 2", "tcp 3", "+2 more"]);
  assert.deepEqual(card.rows.filter(([l]) => l === "db_sg out").map(([, v]) => v), ["nothing"]);
  assert.equal(card.hint, "Click to look inside");
});

test("the default network ACL's card says it lets everything through", () => {
  const card = fenceCard(district(guarded, "aws_subnet.app"), guarded.guard_rules);
  assert.equal(card.title, "Network ACL (low fence) · default");
  assert.equal(row(card, "Rules"), "lets everything through both ways");
});

test("a custom network ACL's card counts its rules", () => {
  const card = fenceCard(district(guarded, "aws_subnet.db"), guarded.guard_rules);
  assert.ok(card.title.startsWith("Network ACL (fence) · "), card.title);
  assert.equal(row(card, "Rules"), "4 in, 2 out");
});

test("a subnet's card: CIDR, route table and its road out", () => {
  const pub = subnetCard(district(guarded, "aws_subnet.public"));
  assert.ok(pub.title.startsWith(named("publicSubnet")), pub.title);
  assert.equal(row(pub, "CIDR"), district(guarded, "aws_subnet.public").cidr);
  assert.equal(row(pub, "Route table (road signs)"), "aws_route_table.public");
  assert.equal(row(pub, "Road out"), "two-way, through the internet gateway");
  const app = subnetCard(district(guarded, "aws_subnet.app"));
  assert.ok(app.title.startsWith(named("privateSubnet")), app.title);
  assert.equal(row(app, "Road out"), "one-way, through a NAT gateway");
  assert.equal(row(subnetCard(district(guarded, "aws_subnet.db")), "Road out"), "none");
  const unassociated = { ...district(guarded, "aws_subnet.db"), exit: { kind: null, via: null, route_table: null } };
  assert.equal(row(subnetCard(unassociated), "Route table (road signs)"), "the VPC's main route table");
});

test("the VPC, gateway, NAT gateway and internet cards lead with the AWS term", () => {
  const vpc = guarded.cities[0];
  assert.ok(vpcCard(vpc).title.startsWith(named("vpc")));
  assert.ok(internetGatewayCard(vpc).title.startsWith(named("internetGateway")));
  assert.equal(internetGatewayCard({ ...vpc, gate: null }).title, "No internet gateway (town gate)");
  assert.ok(natGatewayCard(guarded.gateways[0]).title.startsWith(named("natGateway")));
  assert.equal(internetCard().title, "Internet");
});

test("a note card is just a title, with optional rows and hint", () => {
  assert.deepEqual(noteCard("0.0.0.0/0 → NAT gateway · one-way out"), { title: "0.0.0.0/0 → NAT gateway · one-way out", rows: [], hint: null });
  assert.deepEqual(noteCard("2 trips stop here", [["a → b:80", "x"]], "Click to see why"),
    { title: "2 trips stop here", rows: [["a → b:80", "x"]], hint: "Click to see why" });
});

test("a card sits centred above its target", () => {
  assert.deepEqual(placeCard({ x: 100, y: 200, w: 40, h: 40 }, { w: 200, h: 80 }, { w: 800, h: 600 }), { x: 20, y: 110, below: false });
});

test("a card flips below its target when there's no room above", () => {
  assert.deepEqual(placeCard({ x: 100, y: 20, w: 40, h: 40 }, { w: 200, h: 80 }, { w: 800, h: 600 }), { x: 20, y: 70, below: true });
});

test("a card never leaves the map's box", () => {
  assert.equal(placeCard({ x: 780, y: 200, w: 40, h: 40 }, { w: 200, h: 80 }, { w: 800, h: 600 }).x, 600);
  assert.equal(placeCard({ x: -50, y: 200, w: 40, h: 40 }, { w: 200, h: 80 }, { w: 800, h: 600 }).x, 0);
});
