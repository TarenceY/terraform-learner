// The panel's one-sentence "why" for every station, in AWS words with the analogy beside them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { useDom } from "./dom.mjs";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fenceAnalogy } from "../dist/js/look.js";
import { STALE_WORDS } from "../dist/js/words.js";

const here = dirname(fileURLToPath(import.meta.url));
const guardedDb = JSON.parse(readFileSync(join(here, "guarded-db.scene.json"), "utf8"));

useDom();
const { gateDetails, verdictLine, codePointer, renderPanel } = await import("../dist/js/panel.js");

const load = (n) => JSON.parse(readFileSync(join(here, `${n}.scene.json`), "utf8"));
const FIXTURES = ["three-tier", "guarded-db", "nacl-trap", "broken-net", "natpriv", "twovpc"];
const scenes = Object.fromEntries(FIXTURES.map((n) => [n, load(n)]));
const car = (scene, id) => scene.cars.find((c) => c.id === id);
const SUBNET = "three-tier-";

test("a turnstile's details: its groups' rules and the two lights", () => {
  const d = gateDetails(guardedDb, { kind: "turnstile", buildingId: "aws_instance.db" });
  assert.equal(d.title, "Security groups · db");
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
  assert.equal(d.title, "Default network ACL");
  assert.deepEqual(d.sections.flatMap((s) => s.lines), ["Lets all traffic in and out"]);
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

test("verdictLine: one line per verdict-table row the fixtures cover", () => {
  const g = scenes["guarded-db"], n = scenes["nacl-trap"], t = scenes["twovpc"], p = scenes["natpriv"], b = scenes["broken-net"], tt = scenes["three-tier"];
  assert.equal(verdictLine(car(g, "aws_instance.app>aws_instance.db:5432"), g), "✓ Arrives");
  assert.equal(verdictLine(car(tt, "aws_instance.web>aws_instance.db:5432"), tt), "✕ Blocked at db's security group (turnstile)");
  assert.equal(verdictLine(car(tt, "aws_instance.db>aws_instance.app:8080"), tt), "✕ Blocked at db's security group (turnstile)");
  assert.equal(verdictLine(car(g, "aws_instance.web>aws_instance.db:5432"), g), `✕ Blocked at ${SUBNET}db-subnet's network ACL (fence)`);
  assert.equal(verdictLine(car(n, "aws_instance.trapped>internet:443"), n), "✕ Blocked at nacl-trap-trapped-subnet's network ACL (fence)");
  assert.equal(verdictLine(car(g, "aws_instance.db>internet:443"), g), `✕ Blocked at ${SUBNET}db-subnet's 0.0.0.0/0 route (road out of town)`);
  assert.equal(verdictLine(car(t, "aws_instance.edge>aws_instance.app:8080"), t), "✕ Blocked: the two servers are in different VPCs (towns)");
  assert.equal(verdictLine(car(p, "aws_instance.app>internet:443"), p), "✕ Blocked at the NAT gateway (exit booth): its subnet has no route out");
  assert.equal(verdictLine(car(b, "aws_instance.batch>internet:443"), b), "✕ Blocked at batch's security group (turnstile)");
});

test("verdictLine: the table's other rows, from a built car", () => {
  const g = scenes["guarded-db"];
  const base = car(g, "aws_instance.db>aws_instance.app:8080");
  const mk = (gate) => ({ ...base, blocked: { ...base.blocked, gate } });
  assert.equal(verdictLine(mk("Subnet"), g), "✕ Blocked: db isn't in a subnet (neighbourhood)");
  assert.equal(verdictLine(mk("Destination subnet"), g), "✕ Blocked: app isn't in a subnet (neighbourhood)");
  assert.equal(verdictLine(mk("Route table"), g), `✕ Blocked at ${SUBNET}db-subnet's route table (road signs)`);
  assert.equal(verdictLine(mk("Gateway"), g), "✕ Blocked at the internet gateway (town gate)");
  assert.equal(verdictLine(mk("NAT subnet NACL"), g), "✕ Blocked at the NAT gateway's network ACL (fence)");
  assert.equal(verdictLine(mk("Security group (destination)"), g), "✕ Blocked at app's security group (turnstile)");
  assert.equal(verdictLine(mk("NACL (destination)"), g), `✕ Blocked at ${SUBNET}app-subnet's network ACL (fence)`);
  assert.equal(verdictLine(mk("Mystery"), g), "✕ Blocked at Mystery");
});

test("every verdict leads with the AWS term and brackets the analogy", () => {
  let n = 0;
  for (const scene of Object.values(scenes)) {
    for (const c of scene.cars) {
      if (!c.blocked) continue;
      n++;
      const line = verdictLine(c, scene);
      assert.match(line, /\b(subnet|route table|0\.0\.0\.0\/0 route|internet gateway|NAT gateway|VPCs|security group|network ACL)\b[^(]*\(/, line);
      assert.doesNotMatch(line, STALE_WORDS, line);
    }
  }
  assert.ok(n > 20);
});

test("codePointer names the highlighted block, or what is missing", () => {
  const n = scenes["nacl-trap"], t = scenes["twovpc"];
  assert.equal(codePointer(car(n, "aws_instance.trapped>internet:443")), "Highlighted in the editor: aws_network_acl.trapped, lines 66–88.");
  assert.equal(codePointer(car(n, "aws_instance.correct>internet:443")), null);
  const same = structuredClone(car(t, "aws_instance.edge>aws_instance.app:8080"));
  same.blocked.lines = null;
  assert.equal(codePointer(same), "The two VPCs aren't linked anywhere in your Terraform, so there's no block to highlight.");
  const rt = { ...same, blocked: { ...same.blocked, gate: "Route table" } };
  assert.match(codePointer(rt), /^This subnet has no route table association/);
  const gw = { ...same, blocked: { ...same.blocked, gate: "Gateway" } };
  assert.match(codePointer(gw), /^The 0\.0\.0\.0\/0 route points at no internet gateway/);
  const other = { ...same, blocked: { ...same.blocked, gate: "NACL" } };
  assert.equal(codePointer(other), "There's no block in your Terraform to highlight for this check.");
});

function panelFor(scene, id) {
  const el = document.createElement("div");
  renderPanel(el, car(scene, id), scene, "");
  return el;
}

test("a blocked connection's panel reads top to bottom", () => {
  const n = scenes["nacl-trap"];
  const c = car(n, "aws_instance.trapped>internet:443");
  const el = panelFor(n, c.id);
  const text = el.textContent;
  const order = ["Selected connection", verdictLine(c, n), c.blocked.explanation, "Highlighted in the editor", "The checks, in order", "How to fix it", "Think of it like…"];
  let at = -1;
  for (const part of order) {
    const i = text.indexOf(part, at + 1);
    assert.ok(i > at, `${part} comes after the one before`);
    at = i;
  }
  const dets = [...el.querySelectorAll("details")];
  assert.equal(dets.find((d) => d.textContent.startsWith("How to fix it")).open, true);
  assert.equal(dets.find((d) => d.textContent.startsWith("Think of it like")).open, false);
  const items = [...el.querySelectorAll("ol.checks li")];
  const stopped = items.findIndex((li) => li.classList.contains("stopped"));
  assert.ok(stopped >= 0);
  assert.equal(items.filter((li) => li.classList.contains("stopped")).length, 1);
  assert.ok(items.slice(stopped + 1).every((li) => li.classList.contains("unreached")));
  assert.ok(items.every((li) => !/NAT/.test(li.textContent)));
  assert.match(items[stopped].textContent, /^✕ Network ACL \(fence\)/);
});

test("an arriving connection lists every check passed", () => {
  const n = scenes["nacl-trap"];
  const el = panelFor(n, "aws_instance.correct>internet:443");
  assert.match(el.textContent, /✓ Arrives/);
  assert.match(el.textContent, /Every check on the way allows it\./);
  const items = [...el.querySelectorAll("ol.checks li")];
  assert.ok(items.length > 0);
  assert.ok(items.every((li) => li.classList.contains("passed")));
  assert.equal(el.querySelectorAll("details").length, 0);
});

test("a blocked connection with no block to show says what is missing", () => {
  const t = structuredClone(scenes["twovpc"]);
  const c = car(t, "aws_instance.edge>aws_instance.app:8080");
  c.blocked.lines = null;
  const el = document.createElement("div");
  renderPanel(el, c, t, "");
  assert.match(el.querySelector(".culprit").textContent, /aren't linked anywhere/);
});

test("nothing selected: a prompt", () => {
  const el = document.createElement("div");
  renderPanel(el, null, null, "");
  assert.match(el.textContent, /Pick a connection/);
  assert.match(el.textContent, /Click a row in the table, or a red ✕ on the map\./);
});

test("checks after the stop are greyed 'not reached'; no pair-only stations on an internet trip", () => {
  const g = scenes["guarded-db"];
  const el = panelFor(g, "aws_instance.db>internet:443");
  const items = [...el.querySelectorAll("ol.checks li")];
  const stopped = items.findIndex((li) => li.classList.contains("stopped"));
  assert.ok(items.slice(stopped + 1).length > 0);
  assert.ok(items.slice(stopped + 1).every((li) => li.classList.contains("unreached") && li.textContent.startsWith("Not reached: ")));
  assert.ok(items.every((li) => !/destination/i.test(li.textContent)));
  assert.ok(items.some((li) => li.textContent === "Not reached: internet gateway (town gate)"), items.map((li) => li.textContent).join(" | "));
});

test("NAT checks list only for trips that went through a NAT gateway", () => {
  const g = scenes["guarded-db"];
  const early = [...panelFor(g, "aws_instance.db>internet:443").querySelectorAll("ol.checks li")];
  assert.ok(early.every((li) => !/NAT/.test(li.textContent)));
  const stopped = early.findIndex((li) => li.classList.contains("stopped"));
  const after = early.slice(stopped + 1);
  assert.ok(after.length > 0);
  assert.ok(after.every((li) => li.classList.contains("unreached")));
  const p = scenes["natpriv"];
  const nat = [...panelFor(p, "aws_instance.app>internet:443").querySelectorAll("ol.checks li")].map((li) => li.textContent);
  assert.ok(nat.some((t) => /NAT subnet route/i.test(t)));
  assert.ok(nat.some((t) => /NAT subnet network ACL/i.test(t)));
});
