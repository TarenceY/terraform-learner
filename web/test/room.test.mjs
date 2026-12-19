// The room's model: what the walls show, which plaque is lit, what is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ratio } from "./css.mjs";
import { PLAQUE_PITCH, roomModel } from "../dist/js/room.js";

const scene = JSON.parse(readFileSync(new URL("./guarded-db.scene.json", import.meta.url)));
const DB = "aws_instance.db";
const APP = "aws_instance.app";
const car = (id) => scene.cars.find((c) => c.id === id);
const stopped = car("aws_instance.db>aws_instance.app:8080");
const arrives = car("aws_instance.app>aws_instance.db:5432");
const clone = () => JSON.parse(JSON.stringify(scene));

test("titles and empty texts are the spec's", () => {
  const m = roomModel(scene, DB, null);
  assert.equal(m.walls.in.title, "Security group (turnstile): In");
  assert.equal(m.walls.out.title, "Security group (turnstile): Out");
  assert.equal(m.walls.in.dir, "in");
  assert.equal(m.walls.out.dir, "out");
  assert.equal(m.walls.out.empty, "no outbound rules");
  assert.equal(m.walls.in.empty, null);
});

test("no trip: null story and the group's plaques", () => {
  const m = roomModel(scene, DB, null);
  assert.equal(m.story, null);
  assert.deepEqual(m.walls.in.plaques.map((p) => p.text), ["tcp 5432 from app_sg"]);
  assert.deepEqual(m.walls.in.groups.map((g) => g.label), ["db_sg"]);
  assert.equal(m.walls.in.plaques[0].groupId, "aws_security_group.db_sg");
  assert.ok(m.walls.in.plaques.every((p) => !p.lit));
  assert.equal(m.noGroupText, null);
  assert.equal(m.building.id, DB);
});

test("a trip not on the path gives a null story", () => {
  assert.equal(roomModel(scene, "aws_instance.web", stopped).story, null);
});

test("stopped trip: out door, missing slot, nothing lit", () => {
  const m = roomModel(scene, DB, stopped);
  assert.deepEqual(
    { ...m.story, path: undefined },
    { door: "out", outcome: "stopped", missing: "missing: tcp 8080 → app", noGroup: false, path: undefined },
  );
  for (const w of [m.walls.in, m.walls.out]) assert.ok(w.plaques.every((p) => !p.lit));
});

test("arriving trip: in door, only the named plaque lit", () => {
  const m = roomModel(scene, DB, arrives);
  assert.equal(m.story.door, "in");
  assert.equal(m.story.outcome, "through");
  assert.equal(m.story.missing, null);
  const lit = [...m.walls.in.plaques, ...m.walls.out.plaques].filter((p) => p.lit);
  assert.deepEqual(lit.map((p) => p.text), ["tcp 5432 from app_sg"]);
});

test("the source side of a passing trip lights the out plaque, not the in wall", () => {
  const m = roomModel(scene, APP, arrives);
  assert.equal(m.story.door, "out");
  assert.equal(m.story.outcome, "through");
  assert.deepEqual(m.walls.out.plaques.filter((p) => p.lit).map((p) => p.text), ["all traffic to 0.0.0.0/0"]);
  assert.ok(m.walls.in.plaques.every((p) => !p.lit));
});

test("only the second group lights when only its rule matched", () => {
  const s = clone();
  const b = s.buildings.find((x) => x.id === DB);
  b.gate.groups.unshift({ id: "aws_security_group.other", label: "other", rules_in: ["tcp 5432 from app_sg"], rules_out: [], lines: null });
  const m = roomModel(s, DB, s.cars.find((c) => c.id === arrives.id));
  const lit = m.walls.in.plaques.filter((p) => p.lit);
  assert.equal(lit.length, 1);
  assert.equal(lit[0].groupId, "aws_security_group.db_sg");
});

test("duplicate equal lines in the named group all light", () => {
  const s = clone();
  const b = s.buildings.find((x) => x.id === DB);
  b.gate.groups[0].rules_in = ["tcp 5432 from app_sg", "tcp 5432 from app_sg", "tcp 22 from x"];
  const m = roomModel(s, DB, s.cars.find((c) => c.id === arrives.id));
  assert.deepEqual(m.walls.in.plaques.map((p) => p.lit), [true, true, false]);
});

test("a trip blocked before the security group has no story there", () => {
  const web = car("aws_instance.web>aws_instance.db:5432");
  assert.equal(roomModel(scene, DB, web).story, null);
  assert.equal(roomModel(scene, "aws_instance.web", web).story.outcome, "through");
});

test("no security group", () => {
  const s = clone();
  const b = s.buildings.find((x) => x.id === DB);
  b.gate.groups = [];
  b.doors = [];
  const c = s.cars.find((x) => x.id === stopped.id);
  c.checks.find((k) => k.gate === "Security group").detail = "no security group attached";
  let m = roomModel(s, DB, c);
  assert.equal(m.story.noGroup, true);
  assert.equal(m.story.missing, "missing: a security group");
  assert.equal(m.noGroupText, "no security group attached");
  assert.equal(m.walls.in.plaques.length, 0);
  assert.equal(m.walls.out.plaques.length, 0);
  b.doors = ["aws_security_group.gone"];
  m = roomModel(s, DB, c);
  assert.equal(m.noGroupText, "aws_security_group.gone isn't in this plan");
  assert.equal(m.story.missing, "missing: a security group");
});

test("every path segment is axis-aligned; a stopped path ends at the door", () => {
  for (const [id, c] of [[DB, stopped], [DB, arrives], [APP, arrives], [APP, car("aws_instance.app>internet:443")]]) {
    const m = roomModel(scene, id, c);
    const p = m.story.path;
    assert.ok(p.length >= 2);
    for (let i = 1; i < p.length; i++) assert.ok(p[i].x === p[i - 1].x || p[i].y === p[i - 1].y);
    assert.ok(p.some((q) => q.x === m.walls[m.story.door].door.x && q.y === m.walls[m.story.door].door.y));
  }
  const m = roomModel(scene, DB, stopped);
  assert.deepEqual(m.story.path.at(-1), m.walls.out.door);
});

test("an inbound stop ends at the in door; an inbound pass ends at the server", () => {
  const s = clone();
  const c = s.cars.find((x) => x.id === arrives.id);
  c.reachable = false;
  const k = c.checks.find((x) => x.gate === "Security group (destination)");
  k.passed = false;
  k.rule = null;
  c.blocked = { gate: "Security group (destination)", subject: k.subject, explanation: "", detail: k.detail, fix: null, lines: null };
  const m = roomModel(s, DB, c);
  assert.equal(m.story.outcome, "stopped");
  assert.equal(m.story.missing, "missing: tcp 5432 from app");
  assert.deepEqual(m.story.path.at(-1), m.walls.in.door);
  const ok = roomModel(scene, DB, arrives);
  assert.deepEqual(ok.story.path.at(-1), { x: ok.size.w / 2, y: ok.size.d / 2 });
});

test("twelve plaques don't overlap", () => {
  const s = clone();
  const b = s.buildings.find((x) => x.id === DB);
  b.gate.groups[0].rules_in = Array.from({ length: 12 }, (_, i) => `tcp ${1000 + i} from app_sg`);
  const m = roomModel(s, DB, null);
  const ps = m.walls.in.plaques;
  assert.equal(ps.length, 12);
  for (let i = 1; i < 12; i++) {
    const d = Math.hypot(ps[i].at.x - ps[i - 1].at.x, ps[i].at.y - ps[i - 1].at.y);
    assert.equal(d, PLAQUE_PITCH);
  }
  assert.ok(ps.at(-1).at.y + PLAQUE_PITCH < m.walls.in.door.y, "room for the slot before the door");
  assert.ok(m.walls.in.door.y < m.size.d);
  assert.ok(m.size.d > roomModel(scene, DB, null).size.d, "the wall grew");
});

test("headers and plaques never share a spot", () => {
  const s = clone();
  const b = s.buildings.find((x) => x.id === DB);
  b.gate.groups.push({ id: "aws_security_group.two", label: "two", rules_in: ["tcp 1 from a", "tcp 2 from a"], rules_out: [], lines: null });
  const m = roomModel(s, DB, null);
  const spots = [...m.walls.in.plaques.map((p) => p.at.y), ...m.walls.in.groups.map((g) => g.at.y)];
  assert.equal(new Set(spots).size, spots.length);
  assert.equal(PLAQUE_PITCH, 26);
});

test("internet trip says the internet", () => {
  const s = clone();
  const c = s.cars.find((x) => x.id === "aws_instance.app>internet:443");
  const k = c.checks.find((x) => x.gate === "Security group");
  k.passed = false;
  k.rule = null;
  c.reachable = false;
  c.blocked = { gate: "Security group", subject: k.subject, explanation: "", detail: k.detail, fix: null, lines: null };
  const m = roomModel(s, APP, c);
  assert.equal(m.story.missing, "missing: tcp 443 → the internet");
  assert.equal(roomModel(s, DB, c).story, null);
});

test("the missing slot sits strictly between the last plaque and the door", () => {
  const along = (w, p) => (w.dir === "in" ? p.y : p.x);
  const check = (m) => {
    for (const w of [m.walls.in, m.walls.out]) {
      const last = Math.max(0, ...w.plaques.map((p) => along(w, p.at)), ...w.groups.map((g) => along(w, g.at)));
      assert.ok(along(w, w.slot) > last, "after the last plaque");
      assert.ok(along(w, w.slot) < along(w, w.door), "before the door");
      assert.equal(w.dir === "in" ? w.slot.x : w.slot.y, 0, "on the wall");
    }
  };
  check(roomModel(scene, DB, null));
  const s = clone();
  const b = s.buildings.find((x) => x.id === DB);
  b.gate.groups[0].rules_in = Array.from({ length: 12 }, (_, i) => `tcp ${i} from a`);
  check(roomModel(s, DB, null));
  b.gate.groups = [];
  check(roomModel(s, DB, null));
});

// ---- Task 6: the boxes the zoom flies to, and the room's drawn box ----
import { HEIGHT, cityBuildingBox, cityPoint } from "../dist/js/city.js";
import { plainBuildingBox } from "../dist/js/plain.js";
import { layout } from "../dist/js/layout.js";
import { ROOM, inkBox, renderRoom, roomBounds, roomParts, roomPoint, storyTrack } from "../dist/js/roomScene.js";
import { LIGHT } from "../dist/js/look.js";
import { ROOM_FLOOR, ROOM_WALL, SURFACES } from "../dist/js/palette.js";
import { useDom } from "./dom.mjs";

const inside = (box, p, what) =>
  assert.ok(p.x >= box.x - 1e-9 && p.x <= box.x + box.w + 1e-9 && p.y >= box.y - 1e-9 && p.y <= box.y + box.h + 1e-9, `${what} ${JSON.stringify(p)} in ${JSON.stringify(box)}`);

test("cityBuildingBox holds the building's ground corners and its roof", () => {
  const lay = layout(scene);
  for (const r of lay.buildings) {
    const box = cityBuildingBox(lay, r.id);
    for (const c of [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x, y: r.y + r.h }, { x: r.x + r.w, y: r.y + r.h }]) {
      inside(box, cityPoint(c, 0), "ground");
      inside(box, cityPoint(c, HEIGHT.platform), "platform");
      inside(box, cityPoint(c, HEIGHT.platform + HEIGHT.building), "roof");
    }
  }
  assert.throws(() => cityBuildingBox(lay, "nope"));
});

test("plainBuildingBox is the building's layout rect", () => {
  const lay = layout(scene);
  for (const r of lay.buildings) assert.deepEqual(plainBuildingBox(lay, r.id), { x: r.x, y: r.y, w: r.w, h: r.h });
});

test("roomBounds holds every plaque, both doors and the server box (db, stopped)", () => {
  const s = clone();
  s.buildings.find((x) => x.id === DB).gate.groups[0].rules_in = Array.from({ length: 12 }, (_, i) => `tcp ${i} from a`);
  for (const m of [roomModel(scene, DB, stopped), roomModel(s, DB, stopped)]) {
    const box = roomBounds(m);
    for (const w of [m.walls.in, m.walls.out]) {
      for (const p of w.plaques) for (const z of [0, ROOM.wall]) inside(box, roomPoint(p.at, z), "plaque");
      for (const z of [0, ROOM.wall]) inside(box, roomPoint(w.door, z), "door");
      inside(box, roomPoint(w.slot, ROOM.plaqueZ), "slot");
    }
    const c = { x: m.size.w / 2, y: m.size.d / 2 };
    const h = ROOM.server.half;
    for (const dx of [-h, h]) for (const dy of [-h, h]) for (const z of [0, ROOM.server.h]) inside(box, roomPoint({ x: c.x + dx, y: c.y + dy }, z), "server");
    for (const p of m.story.path) inside(box, roomPoint(p, 0), "path");
  }
});

test("storyTrack: a passing Out trip walks on through its door; a stop halts short of it", () => {
  const through = roomModel(scene, APP, car("aws_instance.app>internet:443"));
  const t = storyTrack(through);
  const door = through.walls.out.door;
  assert.deepEqual(t.slice(0, -1), through.story.path);
  assert.equal(t.at(-1).x, door.x);
  assert.ok(t.at(-1).y < door.y, "past the door, outside the room");
  inside(roomBounds(through), roomPoint(t.at(-1), 0), "walked-out end");
  const stop = roomModel(scene, DB, stopped);
  const s = storyTrack(stop);
  assert.ok(s.at(-1).y > stop.walls.out.door.y, "short of the barrier");
  const inn = roomModel(scene, DB, arrives);
  const i = storyTrack(inn);
  assert.deepEqual(i[0], inn.story.path[0]);
  const end = i.at(-1);
  const c = { x: inn.size.w / 2, y: inn.size.d / 2 };
  assert.ok(Math.abs(end.x - c.x) > ROOM.server.half || Math.abs(end.y - c.y) > ROOM.server.half, "in front of the server, not inside it");
  assert.equal(storyTrack(roomModel(scene, DB, null)), null);
});

// Fix round 1: the missing slot's box clears the wall labels before it.
const disjoint = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

function stoppedVariants() {
  const out = [["db out stop", roomModel(scene, DB, stopped)]];
  const s = clone();
  s.buildings.find((x) => x.id === DB).gate.groups[0].rules_in = Array.from({ length: 12 }, (_, i) => `tcp ${9000 + i} from 10.0.${i}.0/24`);
  out.push(["db out stop, 12 in rules", roomModel(s, DB, s.cars.find((c) => c.id === stopped.id))]);
  const t = clone();
  const c = t.cars.find((x) => x.id === arrives.id);
  c.reachable = false;
  const k = c.checks.find((x) => x.gate === "Security group (destination)");
  k.passed = false;
  k.rule = null;
  c.blocked = { gate: "Security group (destination)", subject: k.subject, explanation: "", detail: k.detail, fix: null, lines: null };
  out.push(["db in stop", roomModel(t, DB, c)]);
  return out;
}

test("the missing slot's box is disjoint from the group header (analogy tail included) and every wall label", () => {
  for (const [name, m] of stoppedVariants()) {
    const parts = roomParts(m);
    assert.ok(parts.missing, name);
    const slot = parts.missing.box;
    const header = parts.headers.find((h) => h.wall.dir === m.story.door);
    assert.ok(header, `${name}: a header on that wall`);
    assert.ok(header.label.text.endsWith(" · security group (turnstile)"));
    assert.ok(disjoint(inkBox(header.label), slot), `${name}: header vs slot`);
    const others = [
      ...parts.titles.map((t) => t.label),
      ...parts.headers.map((h) => h.label),
      ...parts.plaques.map((p) => p.label),
      ...parts.empties.filter((e) => !e.yields).map((e) => e.label),
      ...parts.doors.map((d) => d.label),
    ];
    for (const l of others) assert.ok(disjoint(inkBox(l), slot), `${name}: "${l.text}" vs slot`);
    for (const d of parts.doors) assert.ok(disjoint({ x: d.lamp.x - 9, y: d.lamp.y - 9, w: 18, h: 18 }, slot), `${name}: lamp vs slot`);
    assert.ok(disjoint(inkBox(parts.missing.label), inkBox(header.label)));
    const along = (p) => (m.story.door === "in" ? p.y : p.x);
    assert.ok(along(parts.missing.at) < along(m.walls[m.story.door].door) - ROOM.door.half, `${name}: slot before the door`);
  }
});

test("wall labels never overlap each other", () => {
  for (const [name, m] of stoppedVariants()) {
    const parts = roomParts(m);
    const ls = [...parts.titles.map((t) => t.label), ...parts.headers.map((h) => h.label), ...parts.plaques.map((p) => p.label), ...parts.empties.map((e) => e.label)];
    for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) assert.ok(disjoint(inkBox(ls[i]), inkBox(ls[j])), `${name}: "${ls[i].text}" vs "${ls[j].text}"`);
  }
});

test("the room's server reads AWS term first, analogy in brackets", () => {
  const parts = roomParts(roomModel(scene, DB, null));
  assert.equal(parts.server.kind.text, "EC2 instance (building)");
  for (const t of parts.titles) assert.equal(t.label.text, `Security group (turnstile): ${t.wall.dir === "in" ? "In" : "Out"}`);
});

// ---- door labels: dark text variants of the light colours ----
test("every light's text colour reads on every map surface", () => {
  for (const [name, light] of Object.entries(LIGHT)) {
    for (const [surface, bg] of Object.entries(SURFACES)) {
      assert.ok(ratio(light.text, bg) >= 4.5, `${name} ${light.text} on ${surface}: ${ratio(light.text, bg).toFixed(2)}`);
    }
  }
});

test("a rendered door label is filled with the light's text colour, the lamp with its light colour", () => {
  useDom();
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  document.body.append(svg);
  renderRoom(svg, roomModel(scene, DB, stopped), { reduced: true, onBack() {} });
  const labels = [...svg.querySelectorAll(".door-label")];
  assert.ok(labels.length >= 1);
  const texts = Object.values(LIGHT).map((l) => l.text);
  const lamps = Object.values(LIGHT).map((l) => l.colour);
  for (const l of labels) {
    assert.ok(texts.includes(l.getAttribute("fill")), l.getAttribute("fill"));
    assert.ok(!lamps.includes(l.getAttribute("fill")));
  }
  assert.ok([...svg.querySelectorAll(".room-door .light")].every((c) => lamps.includes(c.getAttribute("fill"))));
});

test("the room's floor and walls are painted from the palette", () => {
  useDom();
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  document.body.append(svg);
  renderRoom(svg, roomModel(scene, DB, stopped), { reduced: true, onBack() {} });
  assert.equal(svg.querySelector("polygon.room-floor").getAttribute("fill"), ROOM_FLOOR.top);
  assert.equal(svg.querySelector(".room-wall.in").getAttribute("fill"), ROOM_WALL.in);
  assert.equal(svg.querySelector(".room-wall.out").getAttribute("fill"), ROOM_WALL.out);
});
