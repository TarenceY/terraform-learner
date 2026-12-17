// The camera: fitting a drawing into the map area, zooming around a point
// and panning, all by working out a new viewBox. Pure, so no DOM here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fades, fit, keepInside, limitsFor, overlaps, panBy, pxPerUnit, refitAfterRedraw, zoomAt } from "../dist/js/camera.js";

const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const content = { x: 0, y: 0, w: 2000, h: 500 };
const vp = { w: 800, h: 400 };

test("fit contains the whole box", () => {
  const v = fit(content, vp);
  assert.ok(close(v.w / v.h, 2), `aspect ${v.w / v.h}`);
  assert.ok(v.x <= content.x - 16 + 1e-9 && v.y <= content.y - 16 + 1e-9);
  assert.ok(v.x + v.w >= content.x + content.w + 16 - 1e-9);
  assert.ok(v.y + v.h >= content.y + content.h + 16 - 1e-9);
});

test("fit contains a tall box too, with the viewport's shape", () => {
  const tall = { x: -50, y: 30, w: 300, h: 900 };
  const v = fit(tall, vp, 10);
  assert.ok(close(v.w / v.h, 2));
  assert.ok(close(v.h, 920));
  assert.ok(v.x <= tall.x - 10 && v.x + v.w >= tall.x + tall.w + 10);
});

test("fit centres", () => {
  const box = { x: 37, y: -12, w: 911, h: 207 };
  const v = fit(box, vp);
  assert.ok(close(v.x + v.w / 2, box.x + box.w / 2));
  assert.ok(close(v.y + v.h / 2, box.y + box.h / 2));
});

test("zoomAt keeps the focus", () => {
  const v = { x: 100, y: 50, w: 800, h: 400 };
  const f = { x: 300, y: 350 };
  const before = { fx: (f.x - v.x) / v.w, fy: (f.y - v.y) / v.h };
  const z = zoomAt(v, 2, f, { minW: 10, maxW: 5000 });
  assert.ok(close(z.w, 400));
  assert.ok(close(z.h, 200));
  assert.ok(close((f.x - z.x) / z.w, before.fx));
  assert.ok(close((f.y - z.y) / z.h, before.fy));
});

test("zoomAt clamps", () => {
  const v = { x: 0, y: 0, w: 800, h: 400 };
  const limits = { minW: 200, maxW: 1600 };
  const f = { x: 400, y: 200 };
  assert.equal(zoomAt(v, 100, f, limits).w, limits.minW);
  assert.equal(zoomAt(v, 1 / 100, f, limits).w, limits.maxW);
  const out = zoomAt(v, 1 / 100, f, limits);
  assert.ok(close(out.w / out.h, 2), "keeps its shape when clamped");
});

test("panBy moves by screen pixels", () => {
  const v = { x: 10, y: 20, w: 800, h: 400 };
  const p = panBy(v, 100, 0, 400);
  assert.ok(close(p.x, v.x - (100 * v.w) / 400));
  assert.equal(p.y, v.y);
  assert.equal(p.w, v.w);
  const q = panBy(v, 0, -40, 400);
  assert.ok(close(q.y, v.y + (40 * v.w) / 400));
});

test("limitsFor", () => {
  const l = limitsFor(content, vp);
  assert.equal(l.maxW, fit(content, vp).w);
  assert.equal(l.minW, vp.w / 4);
});

test("limitsFor never puts the most zoomed-out view below the closest", () => {
  const small = { x: 0, y: 0, w: 50, h: 20 };
  const l = limitsFor(small, vp);
  assert.ok(l.maxW >= l.minW);
});

test("pxPerUnit", () => {
  assert.equal(pxPerUnit({ x: 0, y: 0, w: 1600, h: 800 }, 800), 0.5);
  assert.equal(pxPerUnit({ x: 0, y: 0, w: 200, h: 100 }, 800), 4);
});

test("overlaps: a kept view that still shows some content", () => {
  const box = { x: 0, y: 0, w: 100, h: 100 };
  assert.ok(overlaps({ x: 50, y: 50, w: 100, h: 100 }, box));
  assert.ok(!overlaps({ x: 100, y: 0, w: 100, h: 100 }, box), "touching edges have no area");
  assert.ok(!overlaps({ x: 300, y: 300, w: 10, h: 10 }, box));
});

test("fades: text that would draw under 11px on screen", () => {
  assert.equal(fades(11, 1), false, "at 100% every label shows");
  assert.equal(fades(11, 4), false);
  assert.equal(fades(11, 0.95), true); // 10.45px
  assert.equal(fades(12, 0.95), false); // 11.4px
  assert.equal(fades(12, 0.9), true); // 10.8px
  assert.equal(fades(13, 0.85), false);
});

test("keepInside: a dragged view keeps its centre over the content", () => {
  const box = { x: 0, y: 0, w: 1000, h: 500 };
  const far = keepInside({ x: 5000, y: -3000, w: 200, h: 100 }, box);
  assert.equal(far.x + far.w / 2, 1000);
  assert.equal(far.y + far.h / 2, 0);
  assert.equal(far.w, 200);
  const near = { x: 100, y: 100, w: 200, h: 100 };
  assert.deepEqual(keepInside(near, box), near);
});

// A redraw drew new content (typing): fit again, or keep the view (R5, R15).
test("refitAfterRedraw: a fitted view refits when the content grows (a VPC added by typing)", () => {
  const old = { x: -382, y: -58, w: 806, h: 481 };
  const grown = { x: -457, y: -58, w: 1316, h: 732 };
  assert.equal(refitAfterRedraw(fit(old, vp), old, grown, vp, false), true);
});

test("refitAfterRedraw: a zoomed-in view that still shows the content is kept", () => {
  const old = { x: 0, y: 0, w: 2000, h: 500 };
  const zoomed = { x: 100, y: 100, w: 400, h: 200 };
  assert.equal(refitAfterRedraw(zoomed, old, { ...old, w: 2400 }, vp, false), false);
});

test("refitAfterRedraw: a view that no longer shows any content refits", () => {
  const old = { x: 0, y: 0, w: 2000, h: 500 };
  const zoomed = { x: 1500, y: 100, w: 400, h: 200 };
  assert.equal(refitAfterRedraw(zoomed, old, { x: 0, y: 0, w: 1000, h: 500 }, vp, false), true);
});

test("refitAfterRedraw: fitNext (page load, an example, City | Plain) always refits", () => {
  const old = { x: 0, y: 0, w: 2000, h: 500 };
  assert.equal(refitAfterRedraw({ x: 100, y: 100, w: 400, h: 200 }, old, old, vp, true), true);
});

test("refitAfterRedraw: a fitted view over the same content is kept, so a pan survives typing", () => {
  const old = { x: 0, y: 0, w: 2000, h: 500 };
  const panned = { ...fit(old, vp), x: fit(old, vp).x + 100 };
  assert.equal(refitAfterRedraw(panned, old, { ...old }, vp, false), false);
});

test("refitAfterRedraw: with no size yet, nothing counts as fitted", () => {
  const old = { x: 0, y: 0, w: 2000, h: 500 };
  assert.equal(refitAfterRedraw(fit(old, vp), old, { ...old, w: 2400 }, { w: 0, h: 0 }, false), false);
});
