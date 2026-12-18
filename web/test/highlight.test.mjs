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

const naclTrap = load("nacl-trap");
const blockedWithLines = naclTrap.cars.find((c) => c.blocked && c.blocked.lines);
const arriving = naclTrap.cars.find((c) => c.reachable);
const sameVpc = load("twovpc").cars.find((c) => c.blocked && c.blocked.lines);

test("fixtures have the cars the tests need", () => {
  assert.ok(blockedWithLines, "a blocked car with lines");
  assert.ok(arriving, "an arriving car");
  assert.ok(sameVpc, "twovpc's Same VPC car");
});

test("a blocked car whose text is still on screen highlights its lines", () => {
  assert.deepEqual(highlightFor(blockedWithLines, TEXT, TEXT), blockedWithLines.blocked.lines);
});

test("one changed character in the editor highlights nothing", () => {
  assert.equal(highlightFor(blockedWithLines, TEXT, TEXT + " "), null);
  assert.equal(highlightFor(blockedWithLines, TEXT, TEXT.replace("x", "y")), null);
});

test("an arriving car, or no car, highlights nothing", () => {
  assert.equal(highlightFor(arriving, TEXT, TEXT), null);
  assert.equal(highlightFor(null, TEXT, TEXT), null);
});

test("a blocked car with no lines highlights nothing (clone of twovpc's Same VPC car)", () => {
  const noLines = structuredClone(sameVpc);
  noLines.blocked.lines = null;
  assert.equal(highlightFor(noLines, TEXT, TEXT), null);
});
