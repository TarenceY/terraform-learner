// "What changed": which connections flipped between two runs, and the line saying so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { changeLine, nextFlips } from "../dist/js/changes.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "three-tier.scene.json"), "utf8"));
const [A, B, C] = base.cars.map((c) => c.id);
// The scene with only these connections: id → does it arrive?
const scene = (verdicts) => ({
  ...base,
  cars: Object.entries(verdicts).map(([id, reachable]) => ({ ...base.cars.find((c) => c.id === id), reachable })),
});

test("a connection that changes its result is a flip, either way", () => {
  assert.deepEqual(nextFlips([], scene({ [A]: false, [B]: true, [C]: true }), scene({ [A]: true, [B]: false, [C]: true })), [
    { id: A, arrives: true },
    { id: B, arrives: false },
  ]);
});

test("a connection that is new or gone is not a flip", () => {
  assert.deepEqual(nextFlips([], scene({ [A]: true }), scene({ [B]: false })), []);
});

test("the first map has nothing to compare with, and forgets older flips", () => {
  assert.deepEqual(nextFlips([{ id: A, arrives: true }], null, scene({ [A]: true })), []);
});

test("a run that flips nothing keeps the last flips, so the line doesn't vanish while typing", () => {
  const last = [{ id: A, arrives: true }];
  assert.deepEqual(nextFlips(last, scene({ [A]: true }), scene({ [A]: true })), last);
});

test("a kept flip goes when its connection does", () => {
  const last = [{ id: A, arrives: true }, { id: B, arrives: false }];
  assert.deepEqual(nextFlips(last, scene({ [A]: true, [B]: false }), scene({ [B]: false })), [{ id: B, arrives: false }]);
});

test("new flips replace the last ones", () => {
  assert.deepEqual(nextFlips([{ id: A, arrives: true }], scene({ [A]: true, [B]: true }), scene({ [A]: true, [B]: false })), [{ id: B, arrives: false }]);
});

test("the line counts what now arrives and what is now blocked", () => {
  const flips = (arrive, block) => [...Array(arrive).fill({ id: A, arrives: true }), ...Array(block).fill({ id: B, arrives: false })];
  assert.equal(changeLine(flips(0, 0)), "");
  assert.equal(changeLine(flips(1, 0)), "What changed: 1 connection now arrives.");
  assert.equal(changeLine(flips(3, 0)), "What changed: 3 connections now arrive.");
  assert.equal(changeLine(flips(0, 1)), "What changed: 1 connection is now blocked.");
  assert.equal(changeLine(flips(0, 2)), "What changed: 2 connections are now blocked.");
  assert.equal(changeLine(flips(1, 2)), "What changed: 1 connection now arrives, and 2 are now blocked.");
  assert.equal(changeLine(flips(2, 1)), "What changed: 2 connections now arrive, and 1 is now blocked.");
});
