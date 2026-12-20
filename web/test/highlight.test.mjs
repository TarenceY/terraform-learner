// Which lines of the editor to highlight for the selected connection.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { highlightFor } from "../dist/js/highlight.js";

const here = dirname(fileURLToPath(import.meta.url));
const load = (n) => JSON.parse(readFileSync(join(here, `${n}.scene.json`), "utf8"));
const TEXT = "resource \"aws_network_acl\" \"x\" {}\n";
const P = { "main.tf": TEXT };

const naclTrap = load("nacl-trap");
const blockedWithLines = naclTrap.cars.find((c) => c.blocked && c.blocked.lines);
const arriving = naclTrap.cars.find((c) => c.reachable);
const sameVpc = load("twovpc").cars.find((c) => c.blocked && c.blocked.lines);

test("fixtures have the cars the tests need", () => {
  assert.ok(blockedWithLines, "a blocked car with lines");
  assert.ok(arriving, "an arriving car");
  assert.ok(sameVpc, "twovpc's Same VPC car");
});

const span = (car) => [car.blocked.lines.first, car.blocked.lines.last];
const file = blockedWithLines.blocked.lines.file;

test("a blocked car whose project is still on screen highlights its lines", () => {
  assert.deepEqual(highlightFor(blockedWithLines, P, { ...P }, file), span(blockedWithLines));
});

test("highlightFor gives the span only in its own file, and only while the project is unchanged", () => {
  const car = structuredClone(blockedWithLines);
  car.blocked.lines = { file: "modules/web/main.tf", first: 3, last: 9 };
  const project = { "main.tf": TEXT, "modules/web/main.tf": "x" };
  assert.deepEqual(highlightFor(car, project, { ...project }, "modules/web/main.tf"), [3, 9]);
  assert.equal(highlightFor(car, project, { ...project }, "main.tf"), null);
});

test("highlightFor ignores a span in another file or after an edit", () => {
  const car = structuredClone(blockedWithLines);
  car.blocked.lines = { file: "modules/web/main.tf", first: 3, last: 9 };
  const project = { "main.tf": TEXT, "modules/web/main.tf": "x" };
  const edited = { ...project, "modules/web/main.tf": "xy" };
  const renamed = { "main.tf": TEXT, "modules/web/other.tf": "x" };
  const deleted = { "main.tf": TEXT };
  for (const now of [edited, renamed, deleted]) assert.equal(highlightFor(car, project, now, "modules/web/main.tf"), null);
});

test("one changed character in the editor highlights nothing", () => {
  assert.equal(highlightFor(blockedWithLines, P, { "main.tf": TEXT + " " }, file), null);
});

test("an arriving car, or no car, highlights nothing", () => {
  assert.equal(highlightFor(arriving, P, P, file), null);
  assert.equal(highlightFor(null, P, P, file), null);
});

test("a blocked car with no lines highlights nothing (clone of twovpc's Same VPC car)", () => {
  const noLines = structuredClone(sameVpc);
  noLines.blocked.lines = null;
  assert.equal(highlightFor(noLines, P, P, "main.tf"), null);
});
