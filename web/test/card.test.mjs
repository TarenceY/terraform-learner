// The hover card: what each map element's card says, and where it sits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  cardSpot, fenceCard, hoverController, internetCard, noteCard, internetGatewayCard, natGatewayCard, placeCard, serverCard, subnetCard, turnstileCard, vpcCard,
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
  assert.equal(row(card, "Private IP"), "Not set");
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
  assert.equal(row(serverCard(threeTier, lost), "Subnet"), "None");
});

test("a server no connection is aimed at says so, not 0 of 0", () => {
  assert.equal(row(serverCard(threeTier, building(threeTier, "aws_instance.web")), "Reached by"), "No connections aimed at it");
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
  assert.equal(card.title, "Default network ACL (low fence)");
  assert.equal(row(card, "Rules"), "Lets everything through, both ways");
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
  assert.equal(row(pub, "Road out"), "Two-way, through the internet gateway");
  const app = subnetCard(district(guarded, "aws_subnet.app"));
  assert.ok(app.title.startsWith(named("privateSubnet")), app.title);
  assert.equal(row(app, "Road out"), "One-way, through a NAT gateway");
  assert.equal(row(subnetCard(district(guarded, "aws_subnet.db")), "Road out"), "None");
  const unassociated = { ...district(guarded, "aws_subnet.db"), exit: { kind: null, via: null, route_table: null } };
  assert.equal(row(subnetCard(unassociated), "Route table (road signs)"), "The VPC's main route table");
  // The main route table can lead out too, without a block of its own to name.
  const onMain = subnetCard({ ...district(guarded, "aws_subnet.db"), public: true, exit: { kind: "two-way", via: "aws_internet_gateway.main", route_table: null } });
  assert.equal(row(onMain, "Route table (road signs)"), "The VPC's main route table");
  assert.equal(row(onMain, "Road out"), "Two-way, through the internet gateway");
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

// When the card shows and hides, on a fake clock: the browser wiring in
// attachHoverCard only forwards events to this.
function rig() {
  const log = [];
  let now = 0;
  let timers = [];
  let showable = () => true;
  const ui = {
    show: (t) => { const ok = showable(t); log.push(ok ? `show ${t}` : `miss ${t}`); return ok; },
    hide: () => log.push("hide"),
    later: (fn, ms) => { const timer = { at: now + ms, fn, live: true }; timers.push(timer); return () => { timer.live = false; }; },
  };
  const tick = (ms) => {
    now += ms;
    for (const timer of timers.filter((x) => x.live && x.at <= now)) { timer.live = false; timer.fn(); }
    timers = timers.filter((x) => x.live);
  };
  const shown = () => log.filter((l) => l.startsWith("show ")).map((l) => l.slice(5));
  // Targets are strings; "db#2" is db redrawn: a new element, the same card.
  ui.same = (x, y) => x.split("#")[0] === y.split("#")[0];
  return { c: hoverController(ui), tick, log, shown, setShowable: (f) => { showable = f; } };
}

test("hover: the card shows after 150 ms, not before", () => {
  const { c, tick, shown } = rig();
  c.over("db");
  tick(149);
  assert.deepEqual(shown(), []);
  tick(1);
  assert.deepEqual(shown(), ["db"]);
});

test("moving between a target's own shapes doesn't restart or close the card", () => {
  const { c, tick, shown, log } = rig();
  c.over("db"); tick(150);
  c.out("db"); c.over("db"); tick(500);
  assert.deepEqual(shown(), ["db"]);
  assert.ok(!log.slice(log.indexOf("show db")).includes("hide"));
});

test("a press hides the card, and the focus it brings never shows it", () => {
  const { c, tick, shown, log } = rig();
  c.over("web"); tick(150);
  c.down(); c.focusIn("web"); tick(500);
  assert.deepEqual(shown(), ["web"]);
  assert.equal(log.at(-1), "hide");
});

test("a drag-pan from a building leaves no card, while dragging or after", () => {
  const { c, tick, shown } = rig();
  c.over("web"); tick(150);
  c.down(); c.focusIn("web");
  c.viewChanged(); c.over("web"); tick(300); c.viewChanged();
  c.up(); c.viewChanged(); tick(500);
  assert.deepEqual(shown(), ["web"]);
});

test("after a click the card stays closed until the pointer leaves and comes back", () => {
  const { c, tick, shown } = rig();
  c.over("fence"); tick(150);
  c.down(); c.up(); c.over("fence"); tick(500);
  assert.deepEqual(shown(), ["fence"]);
  c.out(null); c.over("fence"); tick(150);
  assert.deepEqual(shown(), ["fence", "fence"]);
});

test("Escape closes the card until the pointer leaves the target", () => {
  const { c, tick, shown } = rig();
  c.over("app"); tick(150);
  c.escape();
  c.out("app"); c.over("app"); tick(500);
  assert.deepEqual(shown(), ["app"]);
  c.out("db"); c.over("db"); tick(150);
  assert.deepEqual(shown(), ["app", "db"]);
});

test("a pending card is cancelled by a press, Escape or leaving", () => {
  for (const act of [(c) => c.down(), (c) => c.escape(), (c) => { c.out(null); }]) {
    const { c, tick, shown } = rig();
    c.over("db"); tick(100);
    act(c); tick(500);
    assert.deepEqual(shown(), []);
  }
});

test("keyboard focus shows the card; leaving focus hides it", () => {
  const { c, tick, shown, log } = rig();
  c.focusIn("turnstile"); tick(150);
  assert.deepEqual(shown(), ["turnstile"]);
  c.focusOut();
  assert.equal(log.at(-1), "hide");
});

test("the card follows zoom and pan, and closes when its target leaves the view", () => {
  const { c, tick, log, setShowable } = rig();
  c.over("db"); tick(150);
  c.viewChanged();
  assert.deepEqual(log, ["hide", "show db", "show db"]);
  setShowable(() => false);
  c.viewChanged();
  assert.deepEqual(log.slice(-2), ["miss db", "hide"]);
  c.viewChanged(); tick(500);
  assert.equal(log.filter((l) => l.includes("db")).length, 3, "nothing more once closed");
});

test("a view change before the card shows doesn't show it early", () => {
  const { c, tick, shown } = rig();
  c.over("db"); tick(50);
  c.viewChanged();
  assert.deepEqual(shown(), []);
  tick(100);
  assert.deepEqual(shown(), ["db"]);
});

// Where the card goes, from what the browser measures: only the map box's
// visible area counts, never its scroll size (which grows with the card).
const HOST = { left: 278, top: 87, clientLeft: 1, clientTop: 1, width: 804, height: 432, scrollLeft: 0, scrollTop: 0 };

test("cardSpot measures from the map box's inner corner", () => {
  const spot = cardSpot(HOST, { left: 279 + 300, top: 88 + 200, width: 40, height: 40 }, { w: 200, h: 80 });
  assert.deepEqual(spot, { x: 220, y: 110, below: false });
});

test("cardSpot keeps a flipped card inside the visible box", () => {
  const spot = cardSpot(HOST, { left: 279 + 300, top: 88 + 20, width: 40, height: 380 }, { w: 200, h: 150 });
  assert.equal(spot.below, true);
  assert.ok(spot.y + 150 <= HOST.height, JSON.stringify(spot));
  assert.ok(spot.x >= 0 && spot.x + 200 <= HOST.width, JSON.stringify(spot));
});

test("cardSpot adds the box's scroll offset", () => {
  const spot = cardSpot({ ...HOST, scrollLeft: 30, scrollTop: 50 }, { left: 279 + 300, top: 88 + 200, width: 40, height: 40 }, { w: 200, h: 80 });
  assert.deepEqual(spot, { x: 250, y: 160, below: false });
});

test("cardSpot has no spot for a target outside the visible box", () => {
  assert.equal(cardSpot(HOST, { left: 279 + 900, top: 88 + 200, width: 40, height: 40 }, { w: 200, h: 80 }), null);
  assert.equal(cardSpot(HOST, { left: 279 + 300, top: 88 - 60, width: 40, height: 40 }, { w: 200, h: 80 }), null);
});

test("a drag holds the pointer: its seeming leave and return don't reopen the card", () => {
  const { c, tick, shown } = rig();
  c.over("web"); tick(150);
  c.down();
  c.out(null); c.over(null); tick(300); // the map captures the pointer
  c.up();
  c.out("web"); c.over("web"); tick(500); // capture released over the same building
  assert.deepEqual(shown(), ["web"]);
});

test("a click that redraws the map doesn't reopen the card on the new element", () => {
  const { c, tick, shown } = rig();
  c.over("db"); tick(150);
  c.down(); c.up(); c.focusOut();
  c.over(null); c.out("db#2"); c.over("db#2"); tick(500);
  assert.deepEqual(shown(), ["db"]);
  c.out(null); c.over("db#2"); tick(150);
  assert.deepEqual(shown(), ["db", "db#2"]);
});
