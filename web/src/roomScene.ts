// The room inside a server, drawn in the city's tilted style: a floor and
// two back walls (In on the left, Out on the right), one plaque per rule,
// a door at the front of each wall with the server's light for that way,
// and the server in the middle. The selected trip's part of the story plays
// on it: the train walks to its door, then is turned away (the barrier
// drops, the missing rule's dashed slot appears, then the ✕) or goes
// through (the turnstile spins, the plaque the engine named lights green).
//
// Everything a person reads is upright text. Where each piece goes is pure
// (roomPoint, roomParts, roomBounds, storyTrack), so it can be tested; the
// rest only draws it. What lights and what's missing comes from room.ts,
// and from the engine before it.

import type { Box } from "./camera.js";
import type { Point } from "./layout.js";
import { LIGHT, LIGHT_R, actionable } from "./look.js";
import { noteCard, setCard } from "./card.js";
import { TERMS, named } from "./words.js";
import { cross, keep } from "./plain.js";
import type { RoomModel, Wall } from "./room.js";
import { runTrain, trainAt, trainDuration, trimEnd } from "./train.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const COS30 = Math.cos(Math.PI / 6);
const SIN30 = Math.sin(Math.PI / 6);

// The room is drawn larger than the city (scale), so that one plaque pitch
// along a wall steps a label down by about 15px and upright labels never
// overlap. wall: the walls' height; plaqueZ: the plaques' height on them.
export const ROOM = {
  scale: 1.15,
  wall: 64,
  plaqueZ: 46,
  server: { half: 34, h: 44 },
  door: { half: 15, h: 40 },
  lightZ: 52,
};
const OUTSIDE = 40; // how far a passing train walks on past the Out door
const HALT = 18; // a stopped train halts this far short of its door
const CHAR = 12 * 0.6; // a 12px character, estimated
const TITLE_CHAR = 13 * 0.62;
const BACK = { w: 150, h: 28, words: "← Back to the city" };
const MARGIN = 14;
const SLOT_SHIFT = 13; // half a plaque pitch

// Room ground (and height z) to the room's screen coordinates.
export function roomPoint(p: Point, z = 0): Point {
  const s = ROOM.scale;
  return { x: (p.x - p.y) * COS30 * s, y: (p.x + p.y) * SIN30 * s - z * s };
}

// Where the train walks: the story's path, carried on past the Out door
// when it goes through (room.ts ends it at the door), halted short of the
// door when it's turned away, or (in through the In door) pulling up in
// front of the server rather than inside it. Null when there's no story.
export function storyTrack(model: RoomModel): Point[] | null {
  const story = model.story;
  if (!story) return null;
  if (story.outcome === "stopped") return trimEnd(story.path, HALT);
  if (story.door === "out") {
    const door = model.walls.out.door;
    return [...story.path, { x: door.x, y: -OUTSIDE }];
  }
  return trimEnd(story.path, ROOM.server.half + HALT);
}

type Anchor = "start" | "middle" | "end";
export type Label = { at: Point; text: string; anchor: Anchor; size: number };

// One upright label beside a wall spot, leaning away from the back corner
// (In labels to the left, Out labels to the right), so the two walls'
// labels never meet and the floor stays clear for the train.
function wallLabel(wall: Wall, at: Point, text: string, size = 12): Label {
  const p = roomPoint(at, ROOM.plaqueZ);
  return wall.dir === "in"
    ? { at: { x: p.x - 8, y: p.y + 3 }, text, anchor: "end", size }
    : { at: { x: p.x + 8, y: p.y + 3 }, text, anchor: "start", size };
}

// The glyphs of a label (cap tops to descenders, plus 1px), estimated:
// what must not cross another label or the missing slot's box. Halos may
// touch; they are the background's colour.
export function inkBox(l: Label): Box {
  const w = l.text.length * (l.size === 12 ? CHAR : l.size * 0.62);
  const x = l.anchor === "end" ? l.at.x - w : l.anchor === "middle" ? l.at.x - w / 2 : l.at.x;
  return { x: x - 1, y: l.at.y - l.size * 0.75 - 1, w: w + 2, h: l.size * 0.97 + 2 };
}

function labelBox(l: Label): Box {
  const w = l.text.length * (l.size === 12 ? CHAR : l.size * 0.62);
  const x = l.anchor === "end" ? l.at.x - w : l.anchor === "middle" ? l.at.x - w / 2 : l.at.x;
  return { x: x - 4, y: l.at.y - l.size - 1, w: w + 8, h: l.size + 6 };
}

const HEADER_ANALOGY = " · security group (turnstile)";

// Every piece of the room, placed on screen. renderRoom draws these and
// roomBounds measures them, so the two can't disagree.
export function roomParts(model: RoomModel) {
  const { w, d } = model.size;
  const story = model.story;
  const walls = [model.walls.in, model.walls.out];
  const corner = roomPoint({ x: 0, y: 0 }, ROOM.wall);
  const titles = walls.map((wall) => {
    const [aws, analogy] = wall.title.split(" · ");
    const at = wall.dir === "in" ? { x: corner.x - 10, y: corner.y - 12 } : { x: corner.x + 10, y: corner.y - 12 };
    return { wall, aws, analogy, label: { at, text: wall.title, anchor: wall.dir === "in" ? "end" : "start", size: 13 } as Label };
  });
  const headers = walls.flatMap((wall) => wall.groups.map((g) => ({ wall, g, label: wallLabel(wall, g.at, g.label + HEADER_ANALOGY) })));
  const plaques = walls.flatMap((wall) => wall.plaques.map((p) => ({ wall, p, label: wallLabel(wall, p.at, (p.lit ? "✓ " : "") + p.text) })));
  // "no outbound rules" (or no group at all) sits in the wall's free slot.
  // Where the missing rule's dashed slot will take that spot, it yields:
  // it shows while the train walks and fades as the slot appears.
  const empties = walls.flatMap((wall) => {
    const words = wall.empty ?? model.noGroupText;
    const yields = story?.missing != null && story.door === wall.dir;
    return words ? [{ wall, yields, label: wallLabel(wall, wall.slot, words) }] : [];
  });
  // The dashed slot sits half a pitch further along the wall than room.ts's
  // slot (still well short of the door), so its box clears the label
  // before it: adjacent wall labels are only about 15px apart.
  let missing: { wall: Wall; at: Point; label: Label; box: Box } | null = null;
  if (story?.missing != null) {
    const wall = model.walls[story.door];
    const at = wall.dir === "in" ? { x: 0, y: wall.slot.y + SLOT_SHIFT } : { x: wall.slot.x + SLOT_SHIFT, y: 0 };
    const label = wallLabel(wall, at, story.missing);
    const ink = inkBox(label);
    missing = { wall, at, label, box: { x: ink.x - 4, y: ink.y - 2, w: ink.w + 8, h: ink.h + 4 } };
  }
  const doors = walls.map((wall) => {
    const light = LIGHT[wall.dir === "in" ? model.building.gate.inbound : model.building.gate.outbound];
    const foot = roomPoint(wall.door, 0);
    const lamp = roomPoint(wall.door, ROOM.lightZ);
    const out = wall.dir === "in" ? -1 : 1;
    const words = `${wall.dir === "in" ? "In" : "Out"} ${light.symbol}`;
    return {
      wall,
      light,
      lamp,
      mark: { x: lamp.x + out * 30, y: lamp.y },
      label: { at: { x: foot.x + out * 14, y: foot.y + 16 }, text: words, anchor: wall.dir === "in" ? "end" : "start", size: 12 } as Label,
    };
  });
  const centre = { x: w / 2, y: d / 2 };
  const roof = roomPoint(centre, ROOM.server.h);
  const server = {
    centre,
    name: { at: { x: roof.x, y: roof.y - 4 }, text: model.building.label, anchor: "middle", size: 13 } as Label,
    kind: { at: { x: roof.x, y: roof.y + 12 }, text: named("instance"), anchor: "middle", size: 11 } as Label,
  };
  const left = roomPoint({ x: 0, y: d });
  const bottom = roomPoint({ x: w, y: d });
  const back = { x: left.x, y: bottom.y - BACK.h, w: BACK.w, h: BACK.h };
  return { titles, headers, plaques, empties, missing, doors, server, back, track: storyTrack(model) };
}

// The box the room is drawn in, margin included: what its camera fits.
export function roomBounds(model: RoomModel): Box {
  const parts = roomParts(model);
  const { w, d } = model.size;
  const pts: Point[] = [];
  for (const p of [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: 0, y: d }, { x: w, y: d }]) pts.push(roomPoint(p, 0), roomPoint(p, ROOM.wall));
  const c = parts.server.centre;
  const h = ROOM.server.half;
  for (const dx of [-h, h]) for (const dy of [-h, h]) for (const z of [0, ROOM.server.h]) pts.push(roomPoint({ x: c.x + dx, y: c.y + dy }, z));
  for (const p of [...(model.story?.path ?? []), ...(parts.track ?? [])]) pts.push(roomPoint(p, 0), roomPoint(p, 14));
  const boxes: Box[] = [
    ...parts.titles.map((t) => labelBox(t.label)),
    ...parts.headers.map((t) => labelBox(t.label)),
    ...parts.plaques.map((t) => labelBox(t.label)),
    ...parts.empties.map((t) => labelBox(t.label)),
    ...(parts.missing ? [labelBox(parts.missing.label), parts.missing.box] : []),
    ...parts.doors.flatMap((door) => [
      labelBox(door.label),
      { x: door.lamp.x - LIGHT_R - 2, y: door.lamp.y - LIGHT_R - 2, w: 2 * LIGHT_R + 4, h: 2 * LIGHT_R + 4 },
      { x: door.mark.x - 14, y: door.mark.y - 14, w: 28, h: 28 },
    ]),
    labelBox(parts.server.name),
    labelBox(parts.server.kind),
    parts.back,
  ];
  for (const b of boxes) pts.push({ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h });
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs) - MARGIN;
  const y = Math.min(...ys) - MARGIN;
  return { x, y, w: Math.max(...xs) + MARGIN - x, h: Math.max(...ys) + MARGIN - y };
}

// ---- drawing ----

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}, parent?: Element): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (parent) parent.appendChild(node);
  return node;
}

function text(parent: Element, l: Label, cls: string): SVGTextElement {
  const t = el("text", { x: l.at.x.toFixed(1), y: l.at.y.toFixed(1), class: cls, "text-anchor": l.anchor }, parent);
  t.textContent = l.text;
  return t;
}

const pts = (ps: Point[]) => ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
const pathD = (ps: Point[]) => ps.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

type Faces = { top: string; left: string; right: string };
const WALLS: Faces = { top: "#f8fafc", left: "#cbd5e1", right: "#e2e8f0" };
const ROOF_FACES: Faces = { top: "#94a3b8", left: "#64748b", right: "#78869b" };
const TRAIN_FACES: Faces = { top: "#93c5fd", left: "#1d4ed8", right: "#2563eb" };

// An upright box on the room's floor: its two front faces and its top.
function box(parent: Element, r: Box, z: number, h: number, fill: Faces): SVGGElement {
  const g = el("g", {}, parent);
  const P = (x: number, y: number, zz: number) => roomPoint({ x, y }, zz);
  const { x, y, w, h: d } = r;
  el("polygon", { points: pts([P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x, y + d, z + h)]), fill: fill.left }, g);
  el("polygon", { points: pts([P(x + w, y, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x + w, y, z + h)]), fill: fill.right }, g);
  el("polygon", { points: pts([P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)]), fill: fill.top, class: "top" }, g);
  return g;
}

// A patch of a wall's face: `along` units either side of a spot on it,
// between heights z0 and z1.
function wallPatch(parent: Element, wall: Wall, at: Point, along: number, z0: number, z1: number, cls: string): SVGPolygonElement {
  const step = (k: number): Point => (wall.dir === "in" ? { x: 0, y: at.y + k } : { x: at.x + k, y: 0 });
  return el("polygon", {
    points: pts([roomPoint(step(-along), z0), roomPoint(step(along), z0), roomPoint(step(along), z1), roomPoint(step(-along), z1)]),
    class: cls,
  }, parent);
}

const BEATS = ["room", "walk", "stopped", "through", "story-done"];
let stopStory: (() => void) | null = null;

// Stops a story that's playing and takes the room's classes off the svg,
// before the map is drawn there again.
export function clearRoom(svg: SVGSVGElement): void {
  stopStory?.();
  stopStory = null;
  svg.classList.remove(...BEATS);
}

// Draws the room into the svg and plays its story. With reduced (reduced
// motion, or a redraw that must not replay), the room lands in its
// finished state at once. Returns the box it drew in, for the camera.
export function renderRoom(svg: SVGSVGElement, model: RoomModel, opts: { reduced: boolean; onBack: () => void }): Box {
  clearRoom(svg);
  svg.replaceChildren();
  svg.classList.remove("flat");
  svg.classList.add("iso", "room");
  const bounds = roomBounds(model);
  svg.setAttribute("viewBox", `${bounds.x.toFixed(1)} ${bounds.y.toFixed(1)} ${bounds.w.toFixed(1)} ${bounds.h.toFixed(1)}`);
  const parts = roomParts(model);
  const { w, d } = model.size;
  const root = el("g", { class: `room-scene${opts.reduced ? "" : " fade-in"}` }, svg);
  const layer = (name: string) => el("g", { class: `room-${name}` }, root);
  const floor = layer("floor");
  const wallsG = layer("walls");
  const pathG = layer("path");
  const serverG = layer("server");
  const trainG = layer("train");
  const labels = layer("labels");
  const marks = layer("marks");

  // Floor, then the two back walls (their inner faces).
  el("polygon", { points: pts([roomPoint({ x: 0, y: 0 }), roomPoint({ x: w, y: 0 }), roomPoint({ x: w, y: d }), roomPoint({ x: 0, y: d })]), class: "room-floor" }, floor);
  const face = (a: Point, b: Point, cls: string) =>
    el("polygon", { points: pts([roomPoint(a, 0), roomPoint(b, 0), roomPoint(b, ROOM.wall), roomPoint(a, ROOM.wall)]), class: cls }, wallsG);
  face({ x: 0, y: 0 }, { x: 0, y: d }, "room-wall in");
  face({ x: 0, y: 0 }, { x: w, y: 0 }, "room-wall out");

  for (const t of parts.titles) {
    const node = keep(el("text", { x: t.label.at.x.toFixed(1), y: t.label.at.y.toFixed(1), class: `room-title ${t.wall.dir}`, "text-anchor": t.label.anchor }, labels));
    el("tspan", { class: "aws" }, node).textContent = t.aws;
    if (t.analogy) el("tspan", { class: "analogy" }, node).textContent = ` · ${t.analogy}`;
  }
  for (const h of parts.headers) {
    wallPatch(wallsG, h.wall, h.g.at, 10, ROOM.plaqueZ - 4, ROOM.plaqueZ + 4, "header-strip");
    const node = el("text", { x: h.label.at.x.toFixed(1), y: h.label.at.y.toFixed(1), class: "room-header", "text-anchor": h.label.anchor }, labels);
    el("tspan", { class: "aws" }, node).textContent = h.g.label;
    el("tspan", { class: "analogy" }, node).textContent = HEADER_ANALOGY;
    setCard(node, noteCard(h.g.id));
  }
  for (const pl of parts.plaques) {
    const g = el("g", { class: `plaque${pl.p.lit ? " lit" : ""}` }, labels);
    wallPatch(wallsG, pl.wall, pl.p.at, 7, ROOM.plaqueZ - 3, ROOM.plaqueZ + 3, `plaque-mark${pl.p.lit ? " lit" : ""}`);
    const node = el("text", { x: pl.label.at.x.toFixed(1), y: pl.label.at.y.toFixed(1), class: "plaque-text", "text-anchor": pl.label.anchor }, g);
    if (pl.p.lit) el("tspan", { class: "lit-mark" }, node).textContent = "✓ ";
    el("tspan", {}, node).textContent = pl.p.text;
  }
  for (const e of parts.empties) text(labels, e.label, `room-empty${e.yields ? " yields" : ""}`);

  // The doors, each with the server's light for that way.
  for (const door of parts.doors) {
    // The door the story goes through is the one that spins.
    const storyDoor = model.story?.door === door.wall.dir ? " story-door" : "";
    const g = el("g", { class: `room-door ${door.wall.dir}${storyDoor}` }, wallsG);
    wallPatch(g, door.wall, door.wall.door, ROOM.door.half, 0, ROOM.door.h, "door-frame");
    const mid = roomPoint(door.wall.door, ROOM.door.h / 2);
    const arms = el("g", { class: "door-arms" }, g);
    el("path", { d: `M${mid.x - 9},${mid.y} L${mid.x + 9},${mid.y} M${mid.x},${mid.y - 9} L${mid.x},${mid.y + 9}`, fill: "none" }, arms);
    el("circle", { cx: door.lamp.x.toFixed(1), cy: door.lamp.y.toFixed(1), r: LIGHT_R, fill: door.light.colour, class: "light" }, g);
    keep(text(g, { at: { x: door.lamp.x, y: door.lamp.y + 4 }, text: door.light.symbol, anchor: "middle", size: 11 }, "light-symbol"));
    keep(text(labels, door.label, "door-label")).setAttribute("fill", door.light.colour);
    setCard(g, noteCard(`${door.wall.dir === "in" ? "In" : "Out"} door: ${door.light.symbol} ${door.light.words}`));
  }

  // The story's marks: the barrier and the ✕ at the stopped door, and the
  // dashed slot for the missing rule on that door's wall.
  const story = model.story;
  if (story && story.outcome === "stopped") {
    const wall = model.walls[story.door];
    const door = parts.doors.find((x) => x.wall === wall);
    const g = el("g", { class: "barrier" }, marks);
    const step = (k: number): Point => (wall.dir === "in" ? { x: 0, y: wall.door.y + k } : { x: wall.door.x + k, y: 0 });
    el("path", { d: pathD([roomPoint(step(-ROOM.door.half - 4), 22), roomPoint(step(ROOM.door.half + 4), 22)]), fill: "none" }, g);
    if (door) cross(keep(el("g", { class: "stop-mark big door-cross" }, marks)), door.mark.x, door.mark.y, 11, 4.5);
  }
  if (parts.missing) {
    const g = el("g", { class: "missing" }, labels);
    const b = parts.missing.box;
    el("rect", { x: b.x.toFixed(1), y: b.y.toFixed(1), width: b.w.toFixed(1), height: b.h.toFixed(1), rx: 4, class: "missing-slot" }, g);
    // The room's answer: it stays drawn at any zoom, like a ✕.
    keep(text(g, parts.missing.label, "missing-text"));
    wallPatch(g, parts.missing.wall, parts.missing.at, 7, ROOM.plaqueZ - 3, ROOM.plaqueZ + 3, "missing-mark");
  }

  // The server in the middle, with its name and kind on the roof.
  const c = parts.server.centre;
  const h = ROOM.server.half;
  const srv = el("g", { class: "room-server" }, serverG);
  box(srv, { x: c.x - h, y: c.y - h, w: 2 * h, h: 2 * h }, 0, ROOM.server.h, WALLS);
  box(srv, { x: c.x - h - 3, y: c.y - h - 3, w: 2 * h + 6, h: 2 * h + 6 }, ROOM.server.h, 5, ROOF_FACES);
  keep(text(labels, parts.server.name, "building-label"));
  const kind = el("text", { x: parts.server.kind.at.x.toFixed(1), y: parts.server.kind.at.y.toFixed(1), class: "aws-analogy building-kind", "text-anchor": "middle" }, labels);
  el("tspan", { class: "aws" }, kind).textContent = TERMS.instance.aws;
  el("tspan", { class: "analogy" }, kind).textContent = ` (${TERMS.instance.analogy})`;

  // Back to the city, in the floor's empty lower-left corner.
  const back = el("g", { class: "room-back" }, root);
  el("rect", { x: parts.back.x, y: parts.back.y.toFixed(1), width: parts.back.w, height: parts.back.h, rx: 14 }, back);
  keep(text(back, { at: { x: parts.back.x + parts.back.w / 2, y: parts.back.y + 18 }, text: BACK.words, anchor: "middle", size: 12 }, "room-back-text"));
  actionable(back, "Back to the city", opts.onBack);

  const track = parts.track;
  if (!story || !track) return bounds;
  const route = el("path", { d: pathD(track.map((p) => roomPoint(p, 1))), class: "room-path", fill: "none" }, pathG);
  route.setAttribute("data-outcome", story.outcome);
  const place = (t: number) => {
    const { at, along } = trainAt(track, t);
    trainG.replaceChildren();
    const [tw, td] = along === "x" ? [26, 13] : [13, 26];
    box(trainG, { x: at.x - tw / 2, y: at.y - td / 2, w: tw, h: td }, 1, 10, TRAIN_FACES).setAttribute("class", "train");
  };
  const finish = () => {
    svg.classList.remove("walk");
    svg.classList.add(story.outcome);
  };
  if (opts.reduced) {
    svg.classList.add("story-done");
    place(1);
    finish();
    return bounds;
  }
  svg.classList.add("walk");
  stopStory = runTrain(trainDuration(track, false), (t) => {
    place(t);
    if (t >= 1) finish();
  });
  return bounds;
}

// Moves the svg's viewBox from one box to another over ms, eased, then
// calls done. Returns a function that stops it (done is then not called).
export function zoomInto(svg: SVGSVGElement, from: Box, to: Box, ms: number, done: () => void): () => void {
  let start: number | null = null;
  let id = 0;
  const set = (b: Box) => svg.setAttribute("viewBox", `${b.x.toFixed(2)} ${b.y.toFixed(2)} ${b.w.toFixed(2)} ${b.h.toFixed(2)}`);
  const step = (now: number) => {
    if (start === null) start = now;
    const t = Math.min(1, (now - start) / ms);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const mix = (a: number, b: number) => a + (b - a) * e;
    set({ x: mix(from.x, to.x), y: mix(from.y, to.y), w: mix(from.w, to.w), h: mix(from.h, to.h) });
    if (t < 1) id = requestAnimationFrame(step);
    else done();
  };
  set(from);
  id = requestAnimationFrame(step);
  return () => cancelAnimationFrame(id);
}
