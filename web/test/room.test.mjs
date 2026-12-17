// The room's model: what the walls show, which plaque is lit, what is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  assert.equal(m.walls.in.title, "In rules · who may enter");
  assert.equal(m.walls.out.title, "Out rules · where it may go");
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
