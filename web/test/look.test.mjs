// Shared look helpers: fence style follows the NACL's rules, lights carry a
// colour and a symbol, and chevrons show which way a road runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LIGHT, MIN_FONT_PX, ROAD_LABEL, STOP_MARK_R, TURNSTILE, chevrons, fenceAria, fenceLabelLines, fenceStyle, fenceTitle, markAt, turnstileAria, turnstileTitle,
} from "../dist/js/look.js";
import { MAP_GROUND } from "../dist/js/palette.js";

const here = dirname(fileURLToPath(import.meta.url));
const load = (name) => JSON.parse(readFileSync(join(here, name), "utf8"));
const threeTier = load("three-tier.scene.json");
const guarded = load("guarded-db.scene.json");
const district = (scene, id) => scene.districts.find((d) => d.id === id);

test("three-tier's fences are all picket", () => {
  for (const d of threeTier.districts) assert.equal(fenceStyle(d, threeTier.guard_rules), "picket", d.id);
});

test("guarded-db: db is metal, app is picket", () => {
  assert.equal(fenceStyle(district(guarded, "aws_subnet.db"), guarded.guard_rules), "metal");
  assert.equal(fenceStyle(district(guarded, "aws_subnet.app"), guarded.guard_rules), "picket");
});

test("a NACL that allows all is a picket fence", () => {
  const d = { ...district(guarded, "aws_subnet.db"), guard: "aws_network_acl.open" };
  const rules = [{ id: "aws_network_acl.open", allows_all: true, rules_in: [], rules_out: [], lines: null }];
  assert.equal(fenceStyle(d, rules), "picket");
});

const horizontal = { id: "r", kind: "local", direction: "two-way", points: [{ x: 0, y: 0 }, { x: 200, y: 0 }] };

test("a two-way road gets pairs pointing opposite ways", () => {
  const marks = chevrons(horizontal, 34);
  assert.ok(marks.length >= 2);
  const back = marks.filter((m) => m.lane === -1);
  const fwd = marks.filter((m) => m.lane === 1);
  assert.equal(back.length, fwd.length);
  assert.equal(back.length + fwd.length, marks.length);
  for (const m of back) assert.ok(m.dir.x < 0);
  for (const m of fwd) assert.ok(m.dir.x > 0);
});

const oneWay = {
  id: "n",
  kind: "nat",
  direction: "one-way",
  points: [{ x: 100, y: 200 }, { x: 100, y: 100 }, { x: 20, y: 100 }],
};

test("a one-way road's chevrons all point forward", () => {
  const marks = chevrons(oneWay, 34);
  assert.ok(marks.length > 0);
  for (const m of marks) {
    assert.equal(m.lane, 0);
    // Along its own leg: up on the first, left on the second.
    if (m.at.x === 100 && m.at.y > 100) assert.deepEqual(m.dir, { x: 0, y: -1 });
    else assert.deepEqual(m.dir, { x: -1, y: 0 });
  }
});

test("no chevron sits within spacing/2 of either end", () => {
  for (const road of [horizontal, oneWay]) {
    const first = road.points[0];
    const last = road.points[road.points.length - 1];
    for (const m of chevrons(road, 34)) {
      assert.ok(Math.hypot(m.at.x - first.x, m.at.y - first.y) >= 17, `${road.id} near start`);
      assert.ok(Math.hypot(m.at.x - last.x, m.at.y - last.y) >= 17, `${road.id} near end`);
    }
  }
});

test("a zero-length road has no chevrons", () => {
  const p = { x: 5, y: 5 };
  assert.deepEqual(chevrons({ ...horizontal, points: [p, p] }, 34), []);
});

test("lights carry a symbol as well as a colour", () => {
  assert.deepEqual([LIGHT.anything, LIGHT.some, LIGHT.nothing].map((l) => l.symbol), ["✓", "~", "✕"]);
  assert.equal(LIGHT.some.colour, "#f59e0b");
});

const lumOf = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [16, 8, 0].map((s) => ((n >> s) & 255) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
};
const ratioOf = (a, b) => { const [x, y] = [lumOf(a), lumOf(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test("each light's words read on the dark map", () => {
  for (const [k, l] of Object.entries(LIGHT)) assert.ok(ratioOf(l.text, MAP_GROUND) >= 4.5, `${k} ${l.text} on ${MAP_GROUND}`);
});

test("each lamp's symbol reads on its lamp", () => {
  for (const [k, l] of Object.entries(LIGHT)) assert.ok(ratioOf("#0A0E17", l.colour) >= 4.5, `${k} symbol on ${l.colour}`);
});

test("road labels and the font floor", () => {
  assert.equal(ROAD_LABEL.nat, "0.0.0.0/0 → NAT gateway · one-way out");
  assert.equal(MIN_FONT_PX, 11);
});

// A stop mark (r STOP_MARK_R) at a door must leave the turnstile's lights in
// view: the mark sits clear of the turnstile box.
const clearOfTurnstile = (door, mark) =>
  mark.y + STOP_MARK_R <= door.y - TURNSTILE.halfH ||
  mark.y - STOP_MARK_R >= door.y + TURNSTILE.halfH ||
  mark.x + STOP_MARK_R <= door.x - TURNSTILE.halfW ||
  mark.x - STOP_MARK_R >= door.x + TURNSTILE.halfW;

test("a stop mark at a door sits clear of the turnstile", () => {
  const door = { x: 300, y: 200 };
  for (const role of ["door", "destDoor"]) assert.ok(clearOfTurnstile(door, markAt(role, door)), role);
});

test("a stop mark anywhere else sits on its point", () => {
  const p = { x: 10, y: 20 };
  for (const role of ["guard", "junction", "natBooth", "destGuard", "cityGate"]) assert.deepEqual(markAt(role, p), p);
});

// Both views show these words, so they come from one place.
const building = (scene, id) => scene.buildings.find((b) => b.id === id);

test("db's turnstile title lists db_sg and its rules", () => {
  const db = building(guarded, "aws_instance.db");
  const lines = turnstileTitle(db).split("\n");
  assert.equal(lines[0], "Security groups (turnstile) of db");
  assert.equal(lines[1], "In: ~ some · Out: ✕ nothing");
  assert.ok(lines.some((l) => l.startsWith("db_sg (aws_security_group.db_sg)")), lines.join(" | "));
  assert.ok(lines.includes("  in: tcp 5432 from app_sg"), lines.join(" | "));
  assert.ok(lines.includes("  out: nothing"), lines.join(" | "));
  assert.equal(turnstileAria(db), "Security groups of db: in some, out nothing");
});

test("a server with no security group gets the fallback", () => {
  const bare = { ...building(guarded, "aws_instance.db"), gate: { inbound: "nothing", outbound: "nothing", groups: [] } };
  assert.equal(turnstileTitle(bare), "Security groups (turnstile) of db\nIn: ✕ nothing · Out: ✕ nothing\nNo security group: nothing in or out");
});

test("db's fence title names its NACL and its rules", () => {
  const lines = fenceTitle(district(guarded, "aws_subnet.db"), guarded.guard_rules).split("\n");
  assert.equal(lines[0], "Network ACL (fence) aws_network_acl.db: a guard checks its rules");
  assert.ok(lines.includes("In:") && lines.includes("Out:"));
  assert.ok(lines.includes("  105 deny tcp 5432 from 10.0.0.0/16"), lines.join(" | "));
  assert.ok(lines.includes("  100 allow tcp 1024-65535 to 10.0.0.0/16"), lines.join(" | "));
  assert.equal(fenceAria(district(guarded, "aws_subnet.db")), `Network ACL of ${district(guarded, "aws_subnet.db").label}`);
});

test("the default NACL's fence title says it lets everything through", () => {
  assert.equal(
    fenceTitle(district(guarded, "aws_subnet.app"), guarded.guard_rules),
    "Default network ACL (low fence): lets everything through both ways",
  );
});


// Where a picked trip ends, as the engine named it: which turnstile or
// fence turns red for a stopped trip, or that it arrives.
test("tripEnd follows the engine's blocking gate", async () => {
  const { tripEnd } = await import("../dist/js/look.js");
  const car = (id) => guarded.cars.find((c) => c.id === id);
  assert.deepEqual(tripEnd(car("aws_instance.app>internet:443"), guarded), { kind: "arrives" });
  assert.deepEqual(tripEnd(car("aws_instance.db>aws_instance.app:8080"), guarded), { kind: "turnstile", buildingId: "aws_instance.db" });
  assert.deepEqual(tripEnd(car("aws_instance.web>aws_instance.db:5432"), guarded), { kind: "fence", districtId: "aws_subnet.db" });
  assert.deepEqual(tripEnd(car("aws_instance.db>internet:443"), guarded), { kind: "stopped" }, "a route table stop has no light or post");
});

test("tripEnd: the destination's turnstile, and a NAT subnet's fence", async () => {
  const { tripEnd } = await import("../dist/js/look.js");
  const base = guarded.cars.find((c) => c.id === "aws_instance.web>aws_instance.db:5432");
  const blocked = (gate) => ({ ...base, reachable: false, blocked: { ...base.blocked, gate } });
  assert.deepEqual(tripEnd(blocked("Security group (destination)"), guarded), { kind: "turnstile", buildingId: "aws_instance.db" });
  assert.deepEqual(tripEnd(blocked("NACL"), guarded), { kind: "fence", districtId: "aws_subnet.public" });
  const app = guarded.cars.find((c) => c.id === "aws_instance.app>internet:443");
  const nat = guarded.gateways.find((g) => g.id === guarded.districts.find((d) => d.id === "aws_subnet.app").exit.via);
  assert.deepEqual(
    tripEnd({ ...app, reachable: false, blocked: { ...base.blocked, gate: "NAT subnet NACL" } }, guarded),
    { kind: "fence", districtId: nat.district },
  );
});

// The plain view's NACL label, inside its subnet: two lines, AWS words
// first, the analogy word second (smaller, 11px). Widths are estimated at
// 0.6em a character: 12px AWS words, 11px analogy words.
const lineWidth = (line) => line.aws.length * 7.2 + (line.analogy ? (line.aws ? 3 : 0) * 6.6 + line.analogy.length * 6.6 : 0);

test("fence label: an address that fits goes on line one, the analogy word on line two", () => {
  assert.deepEqual(fenceLabelLines("aws_network_acl.trapped", "fence", 196), [
    { aws: "aws_network_acl.trapped", analogy: null },
    { aws: "", analogy: "fence" },
  ]);
});

test("fence label: a long address breaks after its type, the name leads line two", () => {
  assert.deepEqual(fenceLabelLines("aws_network_acl.egress_blocked", "fence", 196), [
    { aws: "aws_network_acl.", analogy: null },
    { aws: "egress_blocked", analogy: "fence" },
  ]);
});

test("fence label: never wider than the room, however long the name", () => {
  for (const name of ["a", "precedence", "egress_blocked", "a_really_long_network_acl_name_for_the_private_subnets"]) {
    const lines = fenceLabelLines(`aws_network_acl.${name}`, "low fence", 196);
    assert.equal(lines.length, 2, name);
    assert.ok(lines[0].aws.startsWith("aws_network_acl"), name);
    assert.ok(lines.at(-1).analogy, name);
    for (const line of lines) assert.ok(lineWidth(line) <= 196, `${name}: ${JSON.stringify(line)} ${lineWidth(line)}`);
  }
});
