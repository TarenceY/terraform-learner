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
  assert.deepEqual(d.codeLines, { file: "main.tf", first: 127, last: 136 });
});

test("a custom fence's details: the network ACL's rules", () => {
  const d = gateDetails(guardedDb, { kind: "fence", districtId: "aws_subnet.db" });
  assert.equal(d.title, "aws_network_acl.db");
  assert.ok(d.sections.some((s) => s.lines.includes("105 deny tcp 5432 from 10.0.0.0/16")));
  assert.deepEqual(d.codeLines, { file: "main.tf", first: 171, last: 206 });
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
  assert.deepEqual(d.sections.map((s) => s.codeLines), [{ file: "main.tf", first: 94, last: 103 }, { file: "main.tf", first: 127, last: 136 }]);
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
  assert.match(verdictLine(mk("Public IP address"), g), /^✕ Blocked: \S+ has no public IP address \(return address\)$/);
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
  assert.equal(codePointer(car(n, "aws_instance.trapped>internet:443")), "Highlighted in the editor (main.tf): aws_network_acl.trapped, lines 69–91.");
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
  renderPanel(el, car(scene, id), scene, {});
  return el;
}

const steps = (el) => [...el.querySelectorAll("ol.steps li.step")];
const stepName = (li) => li.querySelector(".step-name, .stop-name").textContent;
const blockedPanel = () => {
  const n = scenes["nacl-trap"];
  const c = car(n, "aws_instance.trapped>internet:443");
  return { n, c, el: panelFor(n, c.id) };
};

test("a blocked trip reads: short verdict, heading, then the line", () => {
  const { el } = blockedPanel();
  const text = el.textContent;
  const items = steps(el);
  const order = ["Selected connection", "✕ Blocked", "The trip, check by check", items[0].querySelector(".step-name").textContent, "Stopped here", "Think of it like…"];
  let at = -1;
  for (const part of order) {
    const i = text.indexOf(part, at + 1);
    assert.ok(i > at, `${part} comes after the one before`);
    at = i;
  }
  const stopped = items.findIndex((li) => li.classList.contains("stopped"));
  assert.equal(items.filter((li) => li.classList.contains("stopped")).length, 1);
  assert.ok(items.slice(0, stopped).every((li) => li.classList.contains("passed")));
  assert.ok(items.slice(stopped + 1).every((li) => li.classList.contains("unreached") && li.querySelector("small").textContent === "Not reached"));
  assert.equal([...el.querySelectorAll("details")].find((d) => d.textContent.startsWith("Think of it like")).open, false);
});

test("the stop card holds the count, the name, the reason, the fix and the pointer", () => {
  const { c, el } = blockedPanel();
  const items = steps(el);
  const stopped = items.findIndex((li) => li.classList.contains("stopped"));
  const card = items[stopped].querySelector(".stop-card");
  assert.ok(card);
  assert.equal(card.querySelector(".stop-label").textContent, `Stopped here · check ${stopped + 1} of ${items.length}`);
  assert.match(card.querySelector(".stop-name").textContent, /^Network ACL \(fence\)/);
  assert.equal(card.querySelector(".stop-why").textContent, c.blocked.explanation);
  const fix = card.querySelector("details.stop-fix");
  assert.equal(fix.open, true);
  assert.equal(fix.querySelector("summary").textContent, "How to fix it");
  assert.ok(fix.textContent.includes(c.blocked.fix));
  assert.match(card.querySelector(".culprit").textContent, /^Highlighted in the editor/);
});

test("the short verdict keeps the full sentence for screen readers", () => {
  const { n, c, el } = blockedPanel();
  const v = el.querySelector(".verdict");
  assert.equal(v.querySelector(".sr-only").textContent, verdictLine(c, n));
  assert.equal(v.querySelector('[aria-hidden="true"]').textContent, "✕ Blocked");
});

test("an arriving trip: every step passed and an Arrived mark", () => {
  const n = scenes["nacl-trap"];
  const el = panelFor(n, "aws_instance.correct>internet:443");
  assert.equal(el.querySelector(".verdict [aria-hidden=\"true\"]").textContent, "✓ Arrives");
  assert.equal(el.querySelector(".stop-card"), null);
  const items = steps(el);
  assert.ok(items.length > 0);
  assert.ok(items.every((li) => li.classList.contains("passed")));
  const mark = el.querySelector(".arrived-mark").textContent;
  assert.ok(mark.includes("Arrived") && mark.includes("Every check on the way allows it."));
  assert.equal(el.querySelectorAll("details").length, 0);
});

test("the stop card counts only the steps it shows", () => {
  for (const [name, id, nat] of [["guarded-db", "aws_instance.db>internet:443", false], ["natpriv", "aws_instance.app>internet:443", true]]) {
    const el = panelFor(scenes[name], id);
    const items = steps(el);
    const label = el.querySelector(".stop-label").textContent;
    assert.match(label, new RegExp(` of ${items.length}$`), `${name}: ${label}`);
    assert.equal(items.some((li) => /NAT/.test(stepName(li))), nat, name);
  }
});

test("the stop card says what is missing when there is no block to highlight", () => {
  const t = structuredClone(scenes["twovpc"]);
  const c = car(t, "aws_instance.edge>aws_instance.app:8080");
  c.blocked.lines = null;
  const el = document.createElement("div");
  renderPanel(el, c, t, {});
  assert.match(el.querySelector(".stop-card .culprit").textContent, /aren't linked anywhere/);
});

test("no fix, no empty fix section", () => {
  const n = structuredClone(scenes["nacl-trap"]);
  const c = car(n, "aws_instance.trapped>internet:443");
  delete c.blocked.fix;
  const el = document.createElement("div");
  renderPanel(el, c, n, {});
  assert.ok(el.querySelector(".stop-card"));
  assert.equal(el.querySelector(".stop-card details"), null);
});

test("every step says its state in words, once", () => {
  const { el } = blockedPanel();
  assert.ok(steps(el).length > 0);
  for (const li of steps(el)) {
    const hidden = [...li.querySelectorAll(".sr-only")].map((x) => x.textContent);
    if (li.classList.contains("passed")) assert.deepEqual(hidden, ["Passed"]);
    if (li.classList.contains("stopped")) {
      assert.deepEqual(hidden, []);
      assert.match(li.querySelector(".stop-label").textContent, /^Stopped here/);
    }
    if (li.classList.contains("unreached")) {
      assert.deepEqual(hidden, []);
      assert.equal(li.querySelector("small").textContent, "Not reached");
    }
  }
});

test("every blocked car in every fixture gets exactly one stop card; arriving cars none", () => {
  for (const [name, scene] of Object.entries(scenes)) {
    for (const c of scene.cars) {
      const cards = panelFor(scene, c.id).querySelectorAll(".stop-card").length;
      assert.equal(cards, c.blocked ? 1 : 0, `${name} ${c.id}`);
    }
  }
});

test("a stop at a check the panel doesn't know still shows the reason and the fix", () => {
  const n = structuredClone(scenes["nacl-trap"]);
  const c = car(n, "aws_instance.trapped>internet:443");
  for (const check of c.checks) if (!check.passed) check.gate = "Some new check";
  const el = document.createElement("div");
  renderPanel(el, c, n, {});
  const card = el.querySelector(".stop-card");
  assert.ok(card, "a stop card");
  assert.equal(card.querySelector(".stop-label").textContent, "Stopped here");
  assert.equal(card.querySelector(".stop-name").textContent, "Some new check");
  assert.equal(card.querySelector(".stop-why").textContent, c.blocked.explanation);
  assert.ok(card.querySelector("details.stop-fix"));
});

test("the steps list keeps its list role for screen readers", () => {
  assert.equal(blockedPanel().el.querySelector("ol.steps").getAttribute("role"), "list");
});

test("nothing selected: a prompt", () => {
  const el = document.createElement("div");
  renderPanel(el, null, null, {});
  assert.match(el.textContent, /Pick a connection/);
  assert.match(el.textContent, /Click a row in the table, or a red ✕ on the map\./);
});

test("checks after the stop are 'not reached'; no pair-only stations on an internet trip", () => {
  const g = scenes["guarded-db"];
  const items = steps(panelFor(g, "aws_instance.db>internet:443"));
  const stopped = items.findIndex((li) => li.classList.contains("stopped"));
  assert.ok(items.slice(stopped + 1).length > 0);
  assert.ok(items.slice(stopped + 1).every((li) => li.classList.contains("unreached")));
  assert.ok(items.every((li) => !/destination/i.test(stepName(li))));
  assert.ok(items.some((li) => stepName(li) === "Internet gateway (town gate)"), items.map(stepName).join(" | "));
});

test("NAT checks list only for trips that went through a NAT gateway", () => {
  const g = scenes["guarded-db"];
  const early = steps(panelFor(g, "aws_instance.db>internet:443"));
  assert.ok(early.every((li) => !/NAT/.test(stepName(li))));
  const stopped = early.findIndex((li) => li.classList.contains("stopped"));
  const after = early.slice(stopped + 1);
  assert.ok(after.length > 0);
  assert.ok(after.every((li) => li.classList.contains("unreached")));
  const p = scenes["natpriv"];
  const nat = steps(panelFor(p, "aws_instance.app>internet:443")).map(stepName);
  assert.ok(nat.some((t) => /NAT subnet route/i.test(t)));
  assert.ok(nat.some((t) => /NAT subnet network ACL/i.test(t)));
});

test("the panel's code block names the file and shows that file's lines", () => {
  const scene = structuredClone(guardedDb);
  const web = scene.buildings.find((b) => b.id === "aws_instance.web");
  web.gate.groups[0].lines = { file: "modules/web/main.tf", first: 2, last: 3 };
  const el = document.createElement("div");
  const gate = gateDetails(scene, { kind: "turnstile", buildingId: "aws_instance.web" });
  renderPanel(el, null, scene, { "main.tf": "WRONG\nWRONG", "modules/web/main.tf": "one\ntwo\nthree\nfour" }, gate);
  const pre = el.querySelector("pre.code");
  assert.ok(pre, "a code block");
  assert.equal(pre.querySelector(".code-heading").textContent, "modules/web/main.tf, lines 2\u20133");
  assert.doesNotMatch(pre.textContent, /WRONG|one|four/);
  assert.match(pre.textContent, /two/);
  assert.match(pre.textContent, /three/);
});

test("no servers: the panel says there are no connections yet, unless a fence is picked", () => {
  const bare = load("two-az");
  const el = document.createElement("div");
  renderPanel(el, null, bare, {});
  assert.equal(el.querySelector("h2").textContent, "No connections yet");
  assert.equal(el.querySelector("p").textContent, "They show up here once your network has a server. Until then, hover over the map to see what each part is.");
  renderPanel(el, null, bare, {}, gateDetails(bare, { kind: "fence", districtId: "aws_subnet.public[0]" }));
  assert.equal(el.querySelector("h2").textContent, "Default network ACL");
  assert.doesNotMatch(el.textContent, /No connections yet/);
});
