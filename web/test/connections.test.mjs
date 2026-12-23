// The connections table: one row per connection, a button in the first cell.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { useDom } from "./dom.mjs";

useDom();
const { connectionRows, renderConnections } = await import("../dist/js/connections.js");
const { boardLanes, stationName } = await import("../dist/js/board.js");
const { STALE_WORDS } = await import("../dist/js/words.js");

const here = dirname(fileURLToPath(import.meta.url));
const scene = JSON.parse(readFileSync(join(here, "guarded-db.scene.json"), "utf8"));
const noop = () => {};

function draw(selected = null, filter = null, cb = {}) {
  const el = document.createElement("div");
  renderConnections(el, scene, {}, selected, filter, cb.onSelect ?? noop, cb.onShowAll ?? noop, cb.onHover ?? noop);
  return el;
}

test("one row per connection, in scene order, with labels", () => {
  const rows = connectionRows(scene);
  assert.deepEqual(rows.map((r) => r.id), scene.cars.map((c) => c.id));
  const lanes = boardLanes(scene);
  const blocked = rows.find((r) => !r.arrives);
  assert.ok(blocked);
  const lane = lanes.find((l) => l.id === blocked.id);
  const stop = lane.stations.find((s) => s.state === "stopped");
  assert.equal(blocked.stoppedAt, stationName(stop.gate, lane.kind));
  for (const r of rows.filter((r) => r.arrives)) assert.equal(r.stoppedAt, null);
  assert.ok(rows.some((r) => r.to === "internet") || rows.every((r) => r.to !== ""));
});

test("counts say how many arrive and how many are blocked", () => {
  const rows = connectionRows(scene);
  const ok = rows.filter((r) => r.arrives).length;
  const text = draw().textContent;
  assert.ok(text.includes(`${ok} arrive`), text);
  assert.ok(text.includes(`${rows.length - ok} blocked`), text);
});

test("a row's button selects; hover and focus preview; leaving clears", () => {
  const picked = [], hovers = [];
  const el = draw(null, null, { onSelect: (id) => picked.push(id), onHover: (id) => hovers.push(id) });
  const button = el.querySelector("button[data-trip]");
  const id = button.dataset.trip;
  button.dispatchEvent(new Event("click", { bubbles: true }));
  button.dispatchEvent(new Event("mouseenter"));
  button.dispatchEvent(new Event("focus"));
  button.dispatchEvent(new Event("mouseleave"));
  assert.deepEqual(picked, [id]);
  assert.deepEqual(hovers, [id, id, null]);
});

test("a click anywhere on the row selects", () => {
  const picked = [];
  const el = draw(null, null, { onSelect: (id) => picked.push(id) });
  const row = el.querySelector("tbody tr");
  row.querySelector("td:last-child").dispatchEvent(new Event("click", { bubbles: true }));
  assert.deepEqual(picked, [row.querySelector("button").dataset.trip]);
});

test("the selected row is marked, and its button says so", () => {
  const id = scene.cars[1].id;
  const el = draw(id);
  const pressed = el.querySelectorAll('button[aria-pressed="true"]');
  assert.equal(pressed.length, 1);
  assert.equal(pressed[0].dataset.trip, id);
  assert.ok(pressed[0].closest("tr").classList.contains("selected"));
  assert.equal(el.querySelectorAll('button[aria-pressed="false"]').length, el.querySelectorAll("tbody tr").length - 1);
  assert.equal(el.querySelectorAll("[aria-selected]").length, 0);
});

test("a redraw keeps the keyboard focus on the same row's button", () => {
  const id = scene.cars[2].id;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const render = () => renderConnections(host, scene, {}, id, null, noop, noop, noop);
  render();
  host.querySelector(`button[data-trip="${id}"]`).focus();
  assert.equal(document.activeElement.dataset.trip, id);
  render();
  assert.equal(document.activeElement.dataset?.trip, id);
  document.body.removeChild(host);
});

test("a filter shows its rows and a way back", () => {
  let all = 0;
  const ids = [scene.cars[0].id, scene.cars[1].id];
  const el = draw(null, { title: "From web", ids }, { onShowAll: () => all++ });
  assert.equal(el.querySelectorAll("tbody tr").length, 2);
  const back = [...el.querySelectorAll("button")].find((b) => b.textContent === "Show every connection");
  assert.ok(back);
  back.dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(all, 1);
});

test("no leftover words in the table", () => {
  assert.doesNotMatch(draw().textContent, STALE_WORDS);
});

test("a row's swatch colour is --port, not the border role --line", () => {
  const button = draw().querySelector("button[data-trip]");
  assert.ok(button.style.getPropertyValue("--port"), "--port is set on the row button");
  assert.equal(button.style.getPropertyValue("--line"), "");
});

test("only the rows that just flipped are highlighted", () => {
  const el = document.createElement("div");
  const id = scene.cars[1].id;
  renderConnections(el, scene, {}, null, null, noop, noop, noop, new Set([id]));
  assert.deepEqual([...el.querySelectorAll("tr.flipped button")].map((b) => b.dataset.trip), [id]);
  assert.equal(draw().querySelectorAll("tr.flipped").length, 0);
});

test("no servers: a note instead of the counts and an empty table", () => {
  const bare = JSON.parse(readFileSync(join(here, "two-az.scene.json"), "utf8"));
  const el = document.createElement("div");
  renderConnections(el, bare, {}, null, null, noop, noop, noop);
  assert.equal(el.querySelector("h3").textContent, "Connections");
  assert.equal(el.querySelector("p").textContent, "No servers yet, so there are no connections to check. Add an EC2 instance (building) to a subnet to see where its traffic goes.");
  assert.equal(el.querySelector("table"), null);
  assert.equal(el.querySelector(".count"), null);
});
