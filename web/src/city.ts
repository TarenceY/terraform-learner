// The city view: the same ground plan as the plain view (layout.ts), lifted
// and projected isometrically. Each VPC is a floor, each subnet a raised
// platform with a fence as strong as its network ACL, each server a building
// with a turnstile at its door, and roads show which way trips may start.
// Every point goes through cityPoint, so the two views can't disagree about
// where anything is. Only draws: looks come from look.ts and every verdict
// from the Python engine.

import { CLOSED_WALL, EC2_ROOF, GUARD_CAP, GUARD_POST, NAT_BOOTH, PRIVATE_TOP, PUBLIC_TOP, TOWN_GATE, TRAIN as TRAIN_COLOURS, VPC_FLOOR, WALLS, type Faces } from "./palette.js";
import { GATE_STEP, routeFor, stopClusters, type Layout, type Point, type Rect, type Road, type Role, type StopCluster } from "./layout.js";
import {
  LIGHT,
  LIGHT_R,
  ROAD_LABEL,
  STOP_MARK_R,
  TURNSTILE,
  actionable,
  fenceAria,
  fenceAnalogy,
  fenceStyle,
  markTripEnd,
  roadChevrons,
  tripEnd,
  turnstileAria,
} from "./look.js";
import {
  fenceCard,
  internetCard,
  internetGatewayCard,
  natGatewayCard,
  noteCard,
  serverCard,
  setCard,
  subnetCard,
  turnstileCard,
  vpcCard,
} from "./card.js";
import type { Box } from "./camera.js";
import { arrivedMark, cross, drawStopBadge, globe, keep, type MapOptions } from "./plain.js";
import { trainAt, trimEnd } from "./train.js";
import type { Building, City, District, Gateway, Scene } from "./types.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export const ISO_SCALE = 0.64;
export const HEIGHT = { platform: 26, building: 68, fencePicket: 15, fenceMetal: 40, booth: 30, train: 14 };

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = Math.sin(Math.PI / 6);
const MARGIN = 40;
const SLAB = 14; // a VPC floor's thickness, below ground level
const ROOF = 6; // the roof slab on top of a building
const RAMP = 18; // a subnet's street ramps down to the ground over this length
const INTERNET_Z = 135; // the internet floats above the city, clear of its highest words
const GLOBE_R = 26; // the internet's globe, in screen pixels
// The city draws the internet this far along the ground plan's -x/+y
// diagonal from the layout's point: straight left on screen (about 100px),
// so the globe floats beside the first subnet's name, not over it like a
// caption. The plain view keeps the layout's point.
const SKY_SHIFT = 90;
const GLOBE_LABEL_DY = -GLOBE_R - 8; // "Internet", just above the globe
const GLOBE_CLEAR = 8; // free room kept under the globe, above the town's highest words
const TURNSTILE_Z = 16; // the turnstile's lights, above its platform
const SIGN_GAP = 5; // from the turnstile's top to its sign's baseline
const SIGN_H = 14; // the sign's text, so marks can clear it
const DOOR_CLEAR = 12; // room in front of a building's door for its turnstile
const GAP_HALF = 12; // half a fence gap, where a road passes
// Labels at a VPC's gateway stand in a column ending this far left of it;
// the box keeps LABEL_ROOM for them, the longest being a road's label.
const GATE_LABEL_DX = -20;
const LABEL_ROOM = 250;
const GATE_WORDS_DY = -42; // "internet gateway", above the gate's foot
const CHEVRON_SPACING = 34;
const ROAD_WIDTH: Record<Road["kind"], number> = { local: 6, igw: 5, nat: 5 };

// The offsets are 0: cityPoint can't know the layout, so the SVG's viewBox
// (cityBounds) moves the drawing to its 40-unit margin instead.
export function cityPoint(p: Point, z = 0): Point {
  return {
    x: (p.x - p.y) * COS30 * ISO_SCALE,
    y: (p.x + p.y) * SIN30 * ISO_SCALE - z * ISO_SCALE,
  };
}

// How high the ground is at a point: a subnet's platform inside it, the
// ramp just outside its fence gap, the internet up in the sky, else 0.
function groundZ(lay: Layout, p: Point): number {
  const sky = skyGround(lay);
  if (p.x === sky.x && p.y === sky.y) return INTERNET_Z;
  if (lay.districts.some((d) => p.x >= d.x && p.x <= d.x + d.w && p.y >= d.y && p.y <= d.y + d.h)) return HEIGHT.platform;
  for (const gap of Object.values(lay.guards)) {
    const down = p.y - gap.y;
    if (p.x === gap.x && down > 0 && down < RAMP) return HEIGHT.platform * (1 - down / RAMP);
  }
  return 0;
}

type Lifted = { p: Point; z: number };

// Where the city puts the internet on the ground plan (see SKY_SHIFT).
function skyGround(lay: Layout): Point {
  return { x: lay.internet.x - SKY_SHIFT, y: lay.internet.y + SKY_SHIFT };
}

// A trip to the internet ends with a bend on the internet's row, then the
// internet itself (layout.ts). The city moves both by SKY_SHIFT, so the
// trip still climbs straight up into the globe.
function toCitySky(lay: Layout, p: Point): Point {
  if (p.x === lay.internet.x && p.y === lay.internet.y) return skyGround(lay);
  if (p.y === lay.internet.y) return { x: p.x, y: p.y + SKY_SHIFT };
  return p;
}

// A run of ground-plan points with the height of the ground under each.
// Legs down a subnet's street get extra points where they cross its fence
// gap and the foot of its ramp, so heights between points are straight.
function lift(lay: Layout, plan: Point[]): Lifted[] {
  const points = plan.map((p) => toCitySky(lay, p));
  const out: Point[] = [];
  points.forEach((b, i) => {
    const a = points[i - 1];
    if (a && a.x === b.x) {
      const cuts = Object.values(lay.guards)
        .filter((g) => g.x === a.x)
        .flatMap((g) => [g.y, g.y + RAMP])
        .filter((y) => y > Math.min(a.y, b.y) && y < Math.max(a.y, b.y))
        .sort((u, v) => (b.y > a.y ? u - v : v - u));
      for (const y of cuts) out.push({ x: a.x, y });
    }
    out.push(b);
  });
  return out.map((p) => ({ p, z: groundZ(lay, p) }));
}

const corners = (r: { x: number; y: number; w: number; h: number }): Point[] => [
  { x: r.x, y: r.y },
  { x: r.x + r.w, y: r.y },
  { x: r.x, y: r.y + r.h },
  { x: r.x + r.w, y: r.y + r.h },
];

function buildingFoot(rect: Rect): Rect {
  return { ...rect, w: rect.w - DOOR_CLEAR };
}

const BOOTH = { halfW: 11, halfD: 9 };

// The town gate: two pillars and a lintel across them, straddling the road
// out, which leaves the gate along -x at y = gate.y. Ground-plan rects.
export type GateArch = { pillars: [Rect, Rect]; lintel: Rect; pillarH: number; lintelH: number };

export function cityGateArch(gate: Point): GateArch {
  // Centred 10 left of the gate: between the roads arriving at x = gate.x
  // and the trip's climb to the internet at x = gate.x - GATE_STEP.
  const x = gate.x - GATE_STEP + 6;
  const pillar = (y: number): Rect => ({ id: "gate-pillar", x, y, w: 8, h: 6 });
  return {
    pillars: [pillar(gate.y - 12 - 6), pillar(gate.y + 12)],
    lintel: { id: "gate-lintel", x, y: gate.y - 18, w: 8, h: 36 },
    pillarH: 40,
    lintelH: 10,
  };
}

// Where the gate sorts among the buildings: its far corner.
function gateDepth(gate: Point): number {
  const a = cityGateArch(gate);
  return Math.max(...[...a.pillars, a.lintel].map((r) => r.x + r.w + r.y + r.h));
}

export type CityBox = { x: number; y: number; width: number; height: number };

// The box a server's building fills on screen, from the ground under its
// plot up to its roof: what the zoom into its room flies to.
export function cityBuildingBox(lay: Layout, buildingId: string): Box {
  const rect = lay.buildings.find((b) => b.id === buildingId);
  if (!rect) throw new Error(`no building ${buildingId}`);
  const ps = [0, HEIGHT.platform + HEIGHT.building + ROOF].flatMap((z) => corners(rect).map((c) => cityPoint(c, z)));
  const xs = ps.map((p) => p.x);
  const ys = ps.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// The box everything drawn fits in, with a 40-unit margin all round. The
// camera (camera.ts) fits and zooms within it.
export function cityBounds(lay: Layout): CityBox {
  const pts: Point[] = [];
  const add = (ps: Point[], z: number) => ps.forEach((p) => pts.push(cityPoint(p, z)));
  for (const c of lay.cities) {
    add(corners(c), -SLAB);
    add(corners(c), HEIGHT.platform);
  }
  for (const d of lay.districts) add(corners(d), HEIGHT.platform + HEIGHT.fenceMetal);
  for (const b of lay.buildings) add(corners(buildingFoot(b)), HEIGHT.platform + HEIGHT.building + ROOF);
  for (const p of Object.values(lay.natBooths)) add([p], HEIGHT.platform + HEIGHT.booth);
  for (const g of Object.values(lay.cityGates)) {
    const arch = cityGateArch(g);
    add(corners(arch.lintel), arch.pillarH + arch.lintelH);
    for (const p of arch.pillars) add(corners(p), arch.pillarH);
    pts.push(shift(cityPoint(g), GATE_LABEL_DX - LABEL_ROOM, 0));
  }
  const loose = [
    ...lay.roads.flatMap((r) => r.points),
    ...Object.values(lay.guards),
    ...Object.values(lay.doors),
    ...Object.values(lay.natBooths),
    ...Object.values(lay.cityGates),
  ];
  add(loose, 0);
  add(loose, HEIGHT.platform);
  for (const path of Object.values(lay.paths)) for (const { p, z } of lift(lay, path.points)) pts.push(cityPoint(p, z));
  const globe = cityInternetBox(lay);
  pts.push({ x: globe.x, y: globe.y }, { x: globe.x + globe.w, y: globe.y + globe.h });

  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return {
    x: minX - MARGIN,
    y: minY - MARGIN,
    width: Math.max(...xs) - minX + 2 * MARGIN,
    height: Math.max(...ys) - minY + 2 * MARGIN,
  };
}

// The plain view's stop clusters, at the same layout points, lifted to
// platform height.
export function cityStopMarks(scene: Scene, lay: Layout): StopCluster[] {
  return stopClusters(scene, lay).map((c) => ({ ...cityPoint(c, HEIGHT.platform), carIds: c.carIds }));
}

// A mark at a server's door goes above its turnstile and its sign, so the
// lights and the name stay in view (and clickable); anything else sits on
// its point. The plain view does the same with markAt, before projecting.
function markAbove(role: Role, at: Point): Point {
  if (role !== "door" && role !== "destDoor") return at;
  return { x: at.x, y: at.y - TURNSTILE_Z * ISO_SCALE - TURNSTILE.halfH - SIGN_GAP - SIGN_H - STOP_MARK_R };
}

// ---- where a server's words, lights and stop mark go ----

// The roof's middle, where the server's name and "EC2 instance (building)" stand.
function roofPoint(foot: Rect): Point {
  return cityPoint({ x: foot.x + foot.w / 2, y: foot.y + foot.h / 2 }, HEIGHT.platform + HEIGHT.building + ROOF);
}

// The middle of the turnstile's lights.
function turnstilePoint(door: Point): Point {
  return cityPoint(door, HEIGHT.platform + TURNSTILE_Z);
}

const NAME_DY = -3; // the server's name, above the roof's middle
const KIND_DY = 12; // "EC2 instance (building)", below it
const KIND_WORDS = "EC2 instance (building)";
const SIGN_DY = -TURNSTILE.halfH - SIGN_GAP; // the security-group sign's baseline
const signWords = (b: Building) => b.gate.groups.map((grp) => grp.label).join(", ") || "No security group";

export type ScreenBox = { what: string; x: number; y: number; w: number; h: number };

// A rough box for a line of text: about 0.62em a character is wide enough
// for the bold system font at these sizes.
function textBox(what: string, at: Point, value: string, size: number, anchor: "start" | "middle" | "end"): ScreenBox {
  const w = value.length * size * 0.62;
  const x = anchor === "start" ? at.x : anchor === "middle" ? at.x - w / 2 : at.x - w;
  return { what, x, y: at.y - size, w, h: size * 1.3 };
}

// Every server's always-on pieces in the city view, in screen units: its
// name and kind on the roof, its turnstile, its security-group sign, and
// the room a stop mark at its door takes (with its count bubble). The
// renderer draws them at these same points; the test checks no two
// servers' pieces overlap.
export function cityServerBoxes(scene: Scene, lay: Layout): Record<string, ScreenBox[]> {
  const out: Record<string, ScreenBox[]> = {};
  const byId = Object.fromEntries(scene.buildings.map((b) => [b.id, b]));
  for (const rect of lay.buildings) {
    const b = byId[rect.id];
    const roof = roofPoint(buildingFoot(rect));
    const c = turnstilePoint(lay.doors[rect.id]);
    const mark = markAbove("door", cityPoint(lay.doors[rect.id], HEIGHT.platform));
    out[rect.id] = [
      textBox("name", shift(roof, 0, NAME_DY), b.label, 13, "middle"),
      textBox("kind", shift(roof, 0, KIND_DY), KIND_WORDS, 12, "middle"),
      { what: "turnstile", x: c.x - TURNSTILE.halfW, y: c.y - TURNSTILE.halfH, w: 2 * TURNSTILE.halfW, h: 2 * TURNSTILE.halfH },
      textBox("sign", shift(c, 0, SIGN_DY), signWords(b), 12, "middle"),
      // the ✕ and, up and to its right, the count bubble (drawStopBadge)
      { what: "stop mark", x: mark.x - STOP_MARK_R, y: mark.y - 21, w: STOP_MARK_R + 22, h: 21 + STOP_MARK_R },
    ];
  }
  return out;
}

// The globe and its "Internet" label above it, in screen units, with
// GLOBE_CLEAR of room under the globe: the label is about 30px either side
// of the middle and 14px tall.
export function cityInternetBox(lay: Layout): ScreenBox {
  const sky = cityPoint(skyGround(lay), INTERNET_Z);
  const top = sky.y + GLOBE_LABEL_DY - 14;
  return { what: "internet", x: sky.x - GLOBE_R - 6, y: top, w: 2 * (GLOBE_R + 6), h: sky.y + GLOBE_R + GLOBE_CLEAR - top };
}

// Each subnet's name, above its back corner (drawn by renderCity at the
// same point), in screen units.
export function citySubnetNameBoxes(scene: Scene, lay: Layout): Record<string, ScreenBox> {
  const out: Record<string, ScreenBox> = {};
  for (const d of lay.districts) {
    const corner = cityPoint({ x: d.x, y: d.y }, HEIGHT.platform + HEIGHT.fenceMetal);
    const label = scene.districts.find((x) => x.id === d.id)?.label ?? "";
    out[d.id] = textBox("subnet", shift(corner, 4, -30), label, 13, "start");
  }
  return out;
}

// The column left of a VPC's gateway where its words stand ("internet
// gateway", "(town gate)", and the road labels at their lanes):
// LABEL_ROOM wide, from the gateway label's top to the internet gateway
// road label's foot.
export function cityGateColumn(lay: Layout, cityId: string): ScreenBox {
  const g = cityPoint(lay.cityGates[cityId]);
  const top = g.y + GATE_WORDS_DY - 13;
  const bottom = g.y + 14 + 4;
  return { what: "gateway words", x: g.x + GATE_LABEL_DX - LABEL_ROOM, y: top, w: LABEL_ROOM, h: bottom - top };
}

// Everything one VPC draws, in screen units: its floor, platforms, fences,
// buildings and booths, its own words (VPC, subnets, servers) and its
// gateway column.
export function cityVpcBox(scene: Scene, lay: Layout, cityId: string): ScreenBox {
  const boxes: ScreenBox[] = [cityGateColumn(lay, cityId)];
  const pt = (p: Point, z: number): ScreenBox => ({ what: "", ...cityPoint(p, z), w: 0, h: 0 });
  const rect = lay.cities.find((c) => c.id === cityId);
  if (!rect) throw new Error(`no VPC ${cityId}`);
  for (const p of corners(rect)) boxes.push(pt(p, -SLAB), pt(p, HEIGHT.platform));
  const vpc = scene.cities.find((c) => c.id === cityId);
  if (vpc) boxes.push(textBox("VPC", vpcLabelPoint(rect), vpcWords(vpc), 13, "middle"));
  const subnets = new Set(scene.districts.filter((d) => d.city === cityId).map((d) => d.id));
  const names = citySubnetNameBoxes(scene, lay);
  for (const d of lay.districts.filter((r) => subnets.has(r.id))) {
    for (const p of corners(d)) boxes.push(pt(p, HEIGHT.platform + HEIGHT.fenceMetal));
    boxes.push(names[d.id]);
  }
  const servers = new Set(scene.buildings.filter((b) => subnets.has(b.district)).map((b) => b.id));
  const serverBoxes = cityServerBoxes(scene, lay);
  for (const r of lay.buildings.filter((b) => servers.has(b.id))) {
    for (const p of corners(buildingFoot(r))) boxes.push(pt(p, HEIGHT.platform + HEIGHT.building + ROOF));
    boxes.push(...serverBoxes[r.id]);
  }
  const booths = new Set(scene.gateways.filter((g) => g.district !== null && subnets.has(g.district)).map((g) => g.id));
  for (const [id, p] of Object.entries(lay.natBooths)) if (booths.has(id)) boxes.push(pt(p, HEIGHT.platform + HEIGHT.booth));
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    what: cityId,
    x,
    y,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  };
}

// A VPC's name sits under its floor's front corner.
function vpcLabelPoint(rect: Rect): Point {
  return shift(cityPoint({ x: rect.x + rect.w, y: rect.y + rect.h }, -SLAB), 0, 22);
}
const vpcWords = (vpc: { label: string; cidr: string | null }) => `${vpc.label}${vpc.cidr ? "  " + vpc.cidr : ""}  VPC (town)`;

// ---- SVG helpers ----

function el<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number> = {},
  parent?: Element,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (parent) parent.appendChild(node);
  return node;
}

function text(parent: Element, at: Point, value: string, cls: string, anchor = "start"): SVGTextElement {
  const t = el("text", { x: at.x.toFixed(1), y: at.y.toFixed(1), class: cls, "text-anchor": anchor }, parent);
  t.textContent = value;
  return t;
}

// The AWS words first, then the analogy word in brackets, smaller and muted.
function awsThenAnalogy(parent: Element, at: Point, aws: string, analogy: string, cls: string, anchor = "start"): void {
  const t = el("text", { x: at.x.toFixed(1), y: at.y.toFixed(1), class: `aws-analogy ${cls}`, "text-anchor": anchor }, parent);
  el("tspan", { class: "aws" }, t).textContent = aws;
  el("tspan", { class: "analogy" }, t).textContent = ` (${analogy})`;
}

const pts = (ps: Point[]) => ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
const pathD = (ps: Point[]) => ps.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
const shift = (p: Point, dx: number, dy: number): Point => ({ x: p.x + dx, y: p.y + dy });

// An upright box on the ground plan: its two front faces and its top.
// A face set with an edge outlines the top.
function box(parent: Element, r: { x: number; y: number; w: number; h: number }, z: number, h: number, fill: Faces): SVGGElement {
  const g = el("g", {}, parent);
  const P = (x: number, y: number, zz: number) => cityPoint({ x, y }, zz);
  const { x, y, w, h: d } = r;
  el("polygon", { points: pts([P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x, y + d, z + h)]), fill: fill.left, class: "left" }, g);
  el("polygon", { points: pts([P(x + w, y, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x + w, y, z + h)]), fill: fill.right, class: "right" }, g);
  el("polygon", { points: pts([P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)]), fill: fill.top, class: "top", ...(fill.edge ? { stroke: fill.edge, "stroke-width": "2" } : {}) }, g);
  return g;
}

// Tags a group for the build-up animation (style.css); --i staggers it.
function tag(g: Element, kind: string, i: number): void {
  g.classList.add(`build-${kind}`);
  (g as SVGElement).style.setProperty("--i", String(i));
}

// ---- the view ----

type Layers = Record<
  "floor" | "ground" | "platforms" | "onPlatforms" | "back" | "buildings" | "trail" | "train" | "front" | "labels" | "marks",
  SVGGElement
>;

// Returns the box it drew in, for the camera (camera.ts) to fit and zoom.
export function renderCity(svg: SVGSVGElement, scene: Scene, lay: Layout, opts: MapOptions): Box {
  svg.replaceChildren();
  svg.classList.remove("flat");
  svg.classList.add("iso");
  const bounds = cityBounds(lay);
  const drawn: Box = { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height };
  // The whole city; the camera sets its own viewBox after the drawing.
  svg.setAttribute("viewBox", `${bounds.x.toFixed(1)} ${bounds.y.toFixed(1)} ${bounds.width.toFixed(1)} ${bounds.height.toFixed(1)}`);

  const names = ["floor", "ground", "platforms", "onPlatforms", "back", "buildings", "trail", "train", "front", "labels", "marks"] as const;
  const L = Object.fromEntries(names.map((n) => [n, el("g", { class: `layer-${n}` }, svg)])) as Layers;
  L.train.id = "train"; // the train runs here (cityTrain)

  const vpcById = Object.fromEntries(scene.cities.map((c) => [c.id, c]));
  const subnetById = Object.fromEntries(scene.districts.map((d) => [d.id, d]));
  const serverById = Object.fromEntries(scene.buildings.map((b) => [b.id, b]));

  // Floors, one per VPC, and the internet above them.
  for (const rect of lay.cities) {
    const vpc = vpcById[rect.id];
    const g = box(L.floor, rect, -SLAB, SLAB, VPC_FLOOR);
    g.setAttribute("class", "city vpc-floor");
    setCard(g, vpcCard(vpc));
    const label = text(L.labels, vpcLabelPoint(rect), `${vpc.label}${vpc.cidr ? "  " + vpc.cidr : ""}`, "city-label", "middle");
    el("tspan", { class: "aws" }, label).textContent = "  VPC";
    el("tspan", { class: "analogy" }, label).textContent = " (town)";
  }
  const sky = cityPoint(skyGround(lay), INTERNET_Z);
  const net = el("g", { class: "internet" }, L.buildings);
  setCard(net, internetCard());
  globe(net, sky, GLOBE_R);
  // Above the globe, clear of the trip's end dot at its middle; kept, so the
  // zoomed-out label fading never hides it.
  keep(text(L.labels, shift(sky, 0, GLOBE_LABEL_DY), "Internet", "internet-label", "middle"));

  drawRoads(L, lay, opts.build === true);
  drawRoadLabels(L.labels, lay);

  // Platforms, back to front, with their streets on top.
  const ordered = [...lay.districts].sort((a, b) => a.x + a.w + a.y + a.h - (b.x + b.w + b.y + b.h));
  for (const rect of ordered) {
    const d = subnetById[rect.id];
    const g = box(L.platforms, rect, 0, HEIGHT.platform, d.public ? PUBLIC_TOP : PRIVATE_TOP);
    g.setAttribute("class", `district ${d.public ? "public" : "private"}`);
    if (opts.build) tag(g, "platform", ordered.indexOf(rect));
    setCard(g, subnetCard(d));
    const gap = lay.guards[rect.id];
    const street = lift(lay, [{ x: gap.x, y: rect.y + 8 }, gap, lay.cityGates[d.city] ? { x: gap.x, y: lay.cityGates[d.city].y } : gap]);
    el("path", { d: pathD(street.map(({ p, z }) => cityPoint(p, z))), class: "street", fill: "none" }, L.onPlatforms);

    // The subnet's name, kind and CIDR above its back corner.
    const corner = cityPoint({ x: rect.x, y: rect.y }, HEIGHT.platform + HEIGHT.fenceMetal);
    keep(text(L.labels, shift(corner, 4, -30), d.label, "district-label"));
    awsThenAnalogy(L.labels, shift(corner, 4, -16), `${d.public ? "Public" : "Private"} subnet`, "neighbourhood", "district-kind");
    if (d.cidr) text(L.labels, shift(corner, 4, -2), d.cidr, "district-cidr");
  }
  for (const rect of lay.buildings) {
    const door = lay.doors[rect.id];
    const gap = lay.guards[serverById[rect.id].district];
    if (gap) {
      el("path", { d: pathD([cityPoint(door, HEIGHT.platform), cityPoint({ x: gap.x, y: door.y }, HEIGHT.platform)]), class: "street", fill: "none" }, L.onPlatforms);
    }
  }

  ordered.forEach((rect, i) => drawFence(L, subnetById[rect.id], rect, lay.guards[rect.id], scene, opts, i));

  // Buildings, NAT booths and town gates, back to front.
  const items: { depth: number; draw: () => void }[] = [];
  for (const rect of lay.buildings) {
    const foot = buildingFoot(rect);
    items.push({ depth: foot.x + foot.w + foot.y + foot.h, draw: () => drawBuilding(L, scene, serverById[rect.id], foot, opts) });
  }
  for (const [id, at] of Object.entries(lay.natBooths)) {
    items.push({ depth: at.x + at.y + BOOTH.halfW + BOOTH.halfD, draw: () => drawBooth(L, scene.gateways.find((g) => g.id === id) ?? { id, kind: "nat", district: null }, at) });
  }
  for (const rect of lay.cities) {
    const gate = lay.cityGates[rect.id];
    items.push({ depth: gateDepth(gate), draw: () => drawGateway(L, lay, vpcById[rect.id], gate) });
  }
  items.sort((a, b) => a.depth - b.depth).forEach((item, i) => {
    const before = L.buildings.children.length;
    item.draw();
    if (opts.build) for (const g of Array.from(L.buildings.children).slice(before)) tag(g, "building", i);
  });
  for (const rect of lay.buildings) drawTurnstile(L, serverById[rect.id], lay.doors[rect.id], opts);

  const route = opts.route ? routeFor(lay, opts.route.carId) : null;
  if (route && opts.route) {
    drawRoute(L, lay, lay.paths[opts.route.carId].roles, route, opts.route.colour);
    const car = scene.cars.find((c) => c.id === opts.route?.carId);
    if (car) markTripEnd(svg, tripEnd(car, scene));
    return drawn;
  }
  const labels: Record<string, string> = { internet: "internet" };
  for (const b of scene.buildings) labels[b.id] = b.label;
  const carById = Object.fromEntries(scene.cars.map((c) => [c.id, c]));
  for (const cluster of cityStopMarks(scene, lay)) {
    const path = lay.paths[cluster.carIds[0]];
    const role = path.roles[path.stopAt ?? 0];
    drawStopBadge(L.marks, { ...cluster, ...markAbove(role, cluster) }, carById, labels, opts.onStopClick);
  }
  return drawn;
}

// Each road as a stroke along its lifted points: legs on the ground go
// under the platforms, legs on a platform or its ramp go on top.
function drawRoads(L: Layers, lay: Layout, build: boolean): void {
  lay.roads.forEach((road, ri) => {
    const lifted = lift(lay, road.points);
    const low = el("g", { class: `road ${road.kind}` }, L.ground);
    const high = el("g", { class: `road ${road.kind}` }, L.onPlatforms);
    setCard(low, noteCard(ROAD_LABEL[road.kind]));
    setCard(high, noteCard(ROAD_LABEL[road.kind]));
    if (build) {
      tag(low, "road", ri);
      tag(high, "road", ri);
    }
    let run: Lifted[] = [];
    let runHigh = false;
    const flush = () => {
      if (run.length > 1) {
        el("path", {
          d: pathD(run.map(({ p, z }) => cityPoint(p, z))),
          class: "road-bed",
          fill: "none",
          "stroke-width": ROAD_WIDTH[road.kind],
          ...(build ? { pathLength: "1" } : {}),
        }, runHigh ? high : low);
      }
    };
    lifted.forEach((b, i) => {
      if (i === 0) return;
      const a = lifted[i - 1];
      const isHigh = a.z > 0 || b.z > 0;
      if (run.length === 0 || isHigh !== runHigh) {
        flush();
        run = [a];
        runHigh = isHigh;
      }
      run.push(b);
    });
    flush();

    for (const c of roadChevrons(road, CHEVRON_SPACING)) {
      const z = groundZ(lay, c.at);
      const at = cityPoint(c.at, z);
      const ahead = cityPoint({ x: c.at.x + c.dir.x, y: c.at.y + c.dir.y }, z);
      const len = Math.hypot(ahead.x - at.x, ahead.y - at.y) || 1;
      const dir = { x: (ahead.x - at.x) / len, y: (ahead.y - at.y) / len };
      // A two-way pair sits back to back, like ↔.
      const mid = c.lane === 0 ? at : shift(at, dir.x * 4, dir.y * 4);
      const s = 2.6;
      const tip = shift(mid, dir.x * s, dir.y * s);
      const l = { x: mid.x - dir.x * s - dir.y * s, y: mid.y - dir.y * s + dir.x * s };
      const r = { x: mid.x - dir.x * s + dir.y * s, y: mid.y - dir.y * s - dir.x * s };
      el("path", { d: pathD([l, tip, r]), class: "chevron", fill: "none" }, z > 0 ? high : low);
    }
  });
}

// Where each kind of road's label goes (one per kind, in the first VPC that
// has one). The internet gateway and NAT lanes run to the gateway, so their
// labels stand in its column, at the height of their lanes: NAT lanes above
// the main road, the internet gateway's below. A NAT road that ends at its
// booth (its NAT's subnet has no road on) is labelled above its own lane
// instead (its words end just left of the lane's middle, clear of the booth's). The main road's label goes under its right
// end.
export function cityRoadLabelSpots(lay: Layout): { kind: Road["kind"]; at: Point; anchor: "start" | "end" }[] {
  const out: { kind: Road["kind"]; at: Point; anchor: "start" | "end" }[] = [];
  const booths = Object.values(lay.natBooths);
  const atBooth = (r: Road) => booths.some((b) => b.x === gateOf(r).x && b.y === gateOf(r).y);
  const igw = lay.roads.find((r) => r.kind === "igw");
  if (igw) out.push({ kind: "igw", at: shift(cityPoint(gateOf(igw)), GATE_LABEL_DX, 14), anchor: "end" });
  const nats = lay.roads.filter((r) => r.kind === "nat");
  const nat = nats.find((r) => !atBooth(r));
  if (nat) {
    out.push({ kind: "nat", at: shift(cityPoint(gateFor(lay, nat)), GATE_LABEL_DX, -6), anchor: "end" });
  } else if (nats.length > 0) {
    const [, a, b] = nats[0].points; // the lane: from above the junction, along
    out.push({ kind: "nat", at: shift(cityPoint({ x: (a.x + b.x) / 2, y: a.y }), -32, -6), anchor: "end" });
  }
  const local = lay.roads.find((r) => r.kind === "local" && r.points[0].x !== r.points[r.points.length - 1].x);
  if (local) {
    const end = local.points[local.points.length - 1];
    out.push({ kind: "local", at: cityPoint({ x: Math.max(local.points[0].x, end.x), y: end.y + 16 }), anchor: "end" });
  }
  return out;
}

function drawRoadLabels(parent: Element, lay: Layout): void {
  for (const s of cityRoadLabelSpots(lay)) text(parent, s.at, ROAD_LABEL[s.kind], `road-label ${s.kind}`, s.anchor);
}

const gateOf = (r: Road): Point => r.points[r.points.length - 1];

// The gateway of the VPC a road starts in: the nearest one to its left on
// its main road's line.
function gateFor(lay: Layout, r: Road): Point {
  const start = r.points[0];
  const gates = Object.values(lay.cityGates).filter((g) => g.y === start.y && g.x <= start.x);
  return gates.reduce((best, g) => (g.x > best.x ? g : best), gates[0] ?? gateOf(r));
}

function drawBuilding(L: Layers, scene: Scene, b: Building, foot: Rect, opts: MapOptions): void {
  const g = el("g", { class: `building clickable${b.id === opts.highlight ? " highlight" : ""}`, "data-building": b.id }, L.buildings);
  actionable(g, `Show trips from ${b.label}`, () => opts.onBuildingClick(b.id));
  box(g, foot, HEIGHT.platform, HEIGHT.building, WALLS);
  // The roof lifts off as the map zooms into the room (main.ts, CSS).
  box(g, { x: foot.x - 3, y: foot.y - 3, w: foot.w + 6, h: foot.h + 6 }, HEIGHT.platform + HEIGHT.building, ROOF, EC2_ROOF).setAttribute("class", "roof");
  setCard(g, serverCard(scene, b));
  const roof = roofPoint(foot);
  keep(text(L.labels, shift(roof, 0, NAME_DY), b.label, "building-label", "middle"));
  awsThenAnalogy(L.labels, shift(roof, 0, KIND_DY), "EC2 instance", "building", "building-kind", "middle");
}

// Two lights on a post at a server's door: trips in on the left, out on
// the right. Its security groups' names are a sign above them.
function drawTurnstile(L: Layers, b: Building, door: Point, opts: MapOptions): void {
  // After the front fences, which would otherwise hide a light.
  const g = el("g", { class: "turnstile", "data-building": b.id }, L.front);
  const foot = cityPoint(door, HEIGHT.platform);
  const c = turnstilePoint(door);
  el("line", { x1: foot.x.toFixed(1), y1: foot.y.toFixed(1), x2: c.x.toFixed(1), y2: c.y.toFixed(1), class: "turnstile-post" }, g);
  el("rect", {
    x: (c.x - TURNSTILE.halfW).toFixed(1),
    y: (c.y - TURNSTILE.halfH).toFixed(1),
    width: 2 * TURNSTILE.halfW,
    height: 2 * TURNSTILE.halfH,
    rx: 4,
    class: "turnstile-box",
  }, g);
  const inn = LIGHT[b.gate.inbound];
  const out = LIGHT[b.gate.outbound];
  for (const [light, dx] of [[inn, -LIGHT_R - 1], [out, LIGHT_R + 1]] as const) {
    el("circle", { cx: (c.x + dx).toFixed(1), cy: c.y.toFixed(1), r: LIGHT_R, fill: light.colour, class: "light" }, g);
    keep(text(g, shift(c, dx, 4), light.symbol, "light-symbol", "middle"));
  }
  setCard(g, turnstileCard(b));
  actionable(g, turnstileAria(b), () => opts.onInspect({ kind: "turnstile", buildingId: b.id }));
  // A sign over the door: the only clear spot, between the stop mark at
  // the fence gap below and the next subnet's building to the right.
  text(L.labels, shift(c, 0, SIGN_DY), signWords(b), "sg-label", "middle");
}

function drawBooth(L: Layers, nat: Gateway, at: Point): void {
  const g = el("g", { class: "nat-booth" }, L.buildings);
  box(g, { x: at.x - BOOTH.halfW, y: at.y - BOOTH.halfD, w: 2 * BOOTH.halfW, h: 2 * BOOTH.halfD }, HEIGHT.platform, HEIGHT.booth, NAT_BOOTH);
  setCard(g, natGatewayCard(nat));
  const top = cityPoint({ x: at.x - BOOTH.halfW, y: at.y + BOOTH.halfD }, HEIGHT.platform + HEIGHT.booth);
  text(L.labels, shift(top, -6, 0), "NAT gateway", "booth-label", "end");
  text(L.labels, shift(top, -6, 14), "(exit booth)", "analogy-label", "end");
}

// A VPC's internet gateway: a town gate, an archway the road out runs
// through, where its roads meet. With no gateway, a low grey wall.
function drawGateway(L: Layers, lay: Layout, vpc: City, gate: Point): void {
  const at = shift(cityPoint(gate), GATE_LABEL_DX, GATE_WORDS_DY);
  if (vpc.gate) {
    const g = el("g", { class: "city-gate" }, L.buildings);
    // The road out, where trips leave the gate and climb to the internet.
    const out = el("g", { class: "road igw road-out" }, L.ground);
    setCard(out, noteCard(ROAD_LABEL.igw));
    el("path", {
      d: pathD(lift(lay, [gate, { x: gate.x - GATE_STEP, y: gate.y }]).map(({ p, z }) => cityPoint(p, z))),
      class: "road-bed",
      fill: "none",
      "stroke-width": ROAD_WIDTH.igw,
    }, out);
    const arch = cityGateArch(gate);
    const [far, near] = arch.pillars;
    box(g, far, 0, arch.pillarH, TOWN_GATE).setAttribute("class", "gate-pillar");
    box(g, near, 0, arch.pillarH, TOWN_GATE).setAttribute("class", "gate-pillar");
    box(g, arch.lintel, arch.pillarH, arch.lintelH, TOWN_GATE).setAttribute("class", "gate-lintel");
    setCard(g, internetGatewayCard(vpc));
    text(L.labels, at, "Internet gateway", "gate-label", "end");
    text(L.labels, shift(at, 0, 14), "(town gate)", "analogy-label", "end");
  } else {
    const g = el("g", { class: "city-wall" }, L.buildings);
    box(g, { x: gate.x - 3, y: gate.y - 12, w: 6, h: 24 }, 0, 20, CLOSED_WALL);
    setCard(g, internetGatewayCard(vpc));
    text(L.labels, at, "No internet gateway", "gate-label", "end");
    text(L.labels, shift(at, 0, 14), "(no town gate)", "analogy-label", "end");
  }
}

// A fence round the platform's edge, open at its gap: picket (low, sparse)
// for a network ACL that lets everything through, metal mesh with a guard
// post for one with rules. Its back half is drawn behind the buildings and
// its front half in front of them; both open the network ACL's rules.
function drawFence(
  L: Layers,
  d: District,
  rect: Rect,
  gap: Point,
  scene: Scene,
  opts: MapOptions,
  index = 0,
): void {
  const style = fenceStyle(d, scene.guard_rules);
  const metal = style === "metal";
  const h = metal ? HEIGHT.fenceMetal : HEIGHT.fencePicket;
  const x0 = rect.x;
  const x1 = rect.x + rect.w;
  const y0 = rect.y;
  const y1 = rect.y + rect.h;
  const back: [Point, Point][] = [
    [{ x: x0, y: y1 }, { x: x0, y: y0 }],
    [{ x: x0, y: y0 }, { x: x1, y: y0 }],
  ];
  const front: [Point, Point][] = [
    [{ x: x0, y: y1 }, { x: gap.x - GAP_HALF, y: y1 }],
    [{ x: gap.x + GAP_HALF, y: y1 }, { x: x1, y: y1 }],
    [{ x: x1, y: y1 }, { x: x1, y: y0 }],
  ];

  const card = fenceCard(d, scene.guard_rules);
  const inspect = () => opts.onInspect({ kind: "fence", districtId: d.id });

  const draw = (parent: Element, edges: [Point, Point][]) => {
    const g = el("g", { class: `guard fence ${style}`, "data-district": d.id }, parent);
    setCard(g, card);
    if (opts.build) tag(g, "fence", index);
    for (const [a, b] of edges) fenceEdge(g, a, b, h, metal);
    return g;
  };
  const backG = draw(L.back, back);
  backG.addEventListener("click", inspect); // the front half takes keyboard focus
  const frontG = draw(L.front, front);
  actionable(frontG, fenceAria(d), inspect);

  if (metal) {
    const post = { x: gap.x + GAP_HALF, y: y1 - 14, w: 14, h: 14 };
    const postG = el("g", { class: "guard-post" }, frontG);
    box(postG, post, HEIGHT.platform, 34, GUARD_POST);
    box(postG, { x: post.x - 2, y: post.y - 2, w: 18, h: 18 }, HEIGHT.platform + 34, 5, GUARD_CAP);
  }
  const named = fenceAnalogy(d, scene.guard_rules);
  if (named) {
    // On the platform's front face, left of the gap (and of any stop mark
    // there), clear of the buildings.
    const at = shift(cityPoint({ x: gap.x - GAP_HALF - 48, y: rect.y + rect.h }), 0, -4);
    awsThenAnalogy(L.labels, at, named.aws, named.analogy, "fence-label", "end");
  }
}

// Posts and rails along one edge, standing on the platform; a see-through
// panel behind them makes the whole edge easy to click.
function fenceEdge(parent: Element, a: Point, b: Point, h: number, metal: boolean): void {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1) return;
  const z = HEIGHT.platform;
  el("polygon", { points: pts([cityPoint(a, z), cityPoint(b, z), cityPoint(b, z + h), cityPoint(a, z + h)]), class: "fence-panel" }, parent);
  const step = metal ? 6 : 14;
  const n = Math.max(1, Math.round(len / step));
  for (let k = 0; k <= n; k++) {
    const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
    const lo = cityPoint(p, z);
    const hi = cityPoint(p, z + h);
    const post = !metal || k % 3 === 0;
    el("line", { x1: lo.x.toFixed(1), y1: lo.y.toFixed(1), x2: hi.x.toFixed(1), y2: hi.y.toFixed(1), class: post ? "fence-post" : "fence-wire" }, parent);
  }
  const rail = (zz: number) =>
    el("path", { d: pathD([cityPoint(a, zz), cityPoint(b, zz)]), class: "fence-rail", fill: "none" }, parent);
  rail(z + h);
  if (metal) rail(z + h * 0.45);
}

// The picked trip: its route as a bright line, lifted with the ground, then
// the station dots and where it ends. Marks at a door sit above its
// turnstile, as on the plain view.
function drawRoute(
  L: Layers,
  lay: Layout,
  roles: Role[],
  route: { reached: Point[]; rest: Point[]; stopped: boolean },
  colour: string,
): void {
  const up = (ps: Point[]) => lift(lay, ps).map(({ p, z }) => cityPoint(p, z + 2));
  const arrived = route.stopped ? "" : " arrived";
  const g = el("g", { class: `route${arrived}` }, L.trail);
  if (route.rest.length > 1) el("path", { d: pathD(up(route.rest)), class: "route-rest", fill: "none" }, g);
  el("path", { d: pathD(up(route.reached)), class: "route-glow", stroke: colour, fill: "none" }, g);
  el("path", { d: pathD(up(route.reached)), class: "route-line", stroke: colour, fill: "none" }, g);

  const marks = el("g", { class: `route${arrived}` }, L.marks);
  route.reached.slice(0, -1).forEach((p, i) => {
    if (roles[i] === "bend") return;
    const at = markAbove(roles[i], cityPoint(p, groundZ(lay, p) + 2));
    el("circle", { cx: at.x.toFixed(1), cy: at.y.toFixed(1), r: 5.5, class: "route-station", stroke: colour }, marks);
  });
  const last = route.reached.length - 1;
  const p = route.reached[last];
  if (route.stopped) {
    const end = markAbove(roles[last], cityPoint(p, HEIGHT.platform));
    cross(el("g", { class: "stop-mark big" }, marks), end.x, end.y, STOP_MARK_R, 5);
  } else {
    const end = cityPoint(p, groundZ(lay, p) + 2);
    arrivedMark(el("g", { class: "route-end" }, marks), end.x, end.y);
  }
}

const TRAIN = { long: 38, wide: 18 };
export const TRAIN_HALT = 44; // a stopped train halts this far short of its gate, leaving the gate in view

// Moves the train along a trip drawn by renderCity: returns a function that
// puts it at time t (0..1), with the route's line drawn up to it. It runs
// on the same lifted points as the route line, so it rides the ramps and
// climbs to the internet just as the line does. At t = 1 it stays parked
// at the end, under the ✓, or (a stopped trip) just short of its gate, so
// the gate and its ✕ stay in view.
export function cityTrain(svg: SVGSVGElement, lay: Layout, points: Point[], stopped: boolean): (t: number) => void {
  const layer = svg.querySelector("#train");
  const trail = [...svg.querySelectorAll<SVGPathElement>(".layer-trail .route-glow, .layer-trail .route-line")];
  const lifted = lift(lay, points);
  const ground = lifted.map(({ p }) => p);
  const track = stopped ? trimEnd(ground, TRAIN_HALT) : ground;
  const full = pathD(lifted.map(({ p, z }) => cityPoint(p, z + 2)));
  return (t) => {
    if (!layer) return;
    const { at, along, leg } = trainAt(track, t);
    // The height under the train, along the lifted leg it's on.
    const a = lifted[leg];
    const b = lifted[Math.min(leg + 1, lifted.length - 1)];
    const len = Math.hypot(b.p.x - a.p.x, b.p.y - a.p.y);
    const z = len > 0 ? a.z + ((b.z - a.z) * Math.hypot(at.x - a.p.x, at.y - a.p.y)) / len : a.z;
    const behind = [...lifted.slice(0, leg + 1), { p: at, z }];
    const d = t >= 1 ? full : pathD(behind.map(({ p, z: zz }) => cityPoint(p, zz + 2)));
    for (const path of trail) path.setAttribute("d", d);
    layer.replaceChildren();
    const [w, h] = along === "x" ? [TRAIN.long, TRAIN.wide] : [TRAIN.wide, TRAIN.long];
    const g = box(layer, { x: at.x - w / 2, y: at.y - h / 2, w, h }, z + 1, HEIGHT.train, TRAIN_COLOURS);
    g.setAttribute("class", "train");
  };
}
