// The train that runs the selected trip: where it is along the route, how
// long the run takes, and when a redraw should run it at all. The page
// re-runs the engine on every keystroke, so a redraw that keeps the same
// selected trip must not replay the train.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pointAlong, shouldAnimate, trainDuration } from "../dist/js/train.js";

const close = (a, b) => Math.abs(a - b) < 1e-9;
const L = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }]; // legs of 30 then 40

test("the train starts at the first point and ends at the last", () => {
  assert.deepEqual(pointAlong(L, 0).at, { x: 0, y: 0 });
  assert.deepEqual(pointAlong(L, 1).at, { x: 30, y: 40 });
  assert.deepEqual(pointAlong(L, -1).at, { x: 0, y: 0 }, "t is clamped below");
  assert.deepEqual(pointAlong(L, 2).at, { x: 30, y: 40 }, "t is clamped above");
});

test("eased distance equal to the first leg puts the train at the corner", () => {
  // t·(2 − t) = 30/70, so t = 1 − √(1 − 3/7).
  const t = 1 - Math.sqrt(1 - 3 / 7);
  const { at } = pointAlong(L, t);
  assert.ok(close(at.x, 30) && close(at.y, 0), JSON.stringify(at));
});

test("the train lies along its leg", () => {
  assert.equal(pointAlong(L, 0.1).along, "x");
  assert.equal(pointAlong(L, 0.9).along, "y");
});

test("reduced motion means no run; otherwise 1.2 to 3.6 seconds", () => {
  assert.equal(trainDuration(L, true), 0);
  assert.equal(trainDuration(L, false), 1200); // 70 × 3.2 = 224, raised to the floor
  assert.equal(trainDuration([{ x: 0, y: 0 }, { x: 500, y: 0 }], false), 1600);
  assert.equal(trainDuration([{ x: 0, y: 0 }, { x: 5000, y: 0 }], false), 3600);
});

test("only a newly picked trip, or Replay, runs the train", () => {
  assert.equal(shouldAnimate("a", "a", false), false, "a redraw from typing keeps the finished route");
  assert.equal(shouldAnimate("a", "b", false), true);
  assert.equal(shouldAnimate(null, "a", false), true);
  assert.equal(shouldAnimate("a", "a", true), true);
  assert.equal(shouldAnimate("a", null, false), false);
});

test("a stopped train halts short of its gate: the path trimmed from the end", async () => {
  const { trimEnd } = await import("../dist/js/train.js");
  assert.deepEqual(trimEnd(L, 10), [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }]);
  assert.deepEqual(trimEnd(L, 50), [{ x: 0, y: 0 }, { x: 20, y: 0 }]);
  assert.deepEqual(trimEnd(L, 500), [{ x: 0, y: 0 }], "never past the start");
  assert.deepEqual(trimEnd(L, 0), L);
});

// Gates act on the map: when, in run time, the train reaches each turnstile
// it passes (spin) and the gate it stops at (drop).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const guarded = JSON.parse(readFileSync(join(here, "guarded-db.scene.json"), "utf8"));
const moments = async (id, halt) => {
  const { gateMoments } = await import("../dist/js/train.js");
  const { layout } = await import("../dist/js/layout.js");
  const { tripEnd } = await import("../dist/js/look.js");
  const car = guarded.cars.find((c) => c.id === id);
  return gateMoments(layout(guarded).paths[id], tripEnd(car, guarded), halt);
};

test("an arriving trip spins its source turnstile, then its destination's, and drops nothing", async () => {
  const m = await moments("aws_instance.app>aws_instance.db:5432");
  assert.deepEqual(m.map((g) => [g.kind, g.role, g.index]), [["spin", "door", 1], ["spin", "destDoor", 8]]);
  assert.ok(0 < m[0].t && m[0].t < m[1].t && m[1].t < 1, JSON.stringify(m));
});

test("a trip stopped at its own turnstile drops the barrier at the end of the run", async () => {
  const m = await moments("aws_instance.db>aws_instance.app:8080");
  assert.deepEqual(m, [{ t: 1, kind: "drop", role: "door", index: 1 }]);
});

test("a NACL stop spins the source turnstile, then drops at the guard", async () => {
  const m = await moments("aws_instance.web>aws_instance.db:5432", 44);
  assert.deepEqual(m.map((g) => [g.kind, g.role, g.index]), [["spin", "door", 1], ["drop", "destGuard", 6]]);
  assert.equal(m[1].t, 1);
  assert.ok(m[0].t > 0 && m[0].t < 1);
});

test("a spin's time inverts the easing: the eased distance at t is the distance to the door", async () => {
  const { pointAlong } = await import("../dist/js/train.js");
  const { layout } = await import("../dist/js/layout.js");
  const id = "aws_instance.app>aws_instance.db:5432";
  const path = layout(guarded).paths[id];
  const [first] = await moments(id);
  const at = pointAlong(path.points, first.t).at;
  assert.ok(close(at.x, path.points[1].x) && close(at.y, path.points[1].y), JSON.stringify(at));
});
