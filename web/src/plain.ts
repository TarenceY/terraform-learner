// The plain view: the network map in SVG, flat and top-down, drawn straight
// from the ground plan in layout.ts. Roads carry chevrons for their
// direction, each subnet's fence looks as strong as its network ACL, and
// each server's turnstile shows two lights (in, out) for its security
// groups. With no trip picked it puts a red ✕ badge wherever trips stop
// (click one to list those trips); with a trip picked or hovered it draws
// that trip's route as a bold line up to where it stops. Only draws:
// positions come from layout.ts, looks from look.ts and every verdict from
// the Python engine.
//
// CSS class names keep the scene JSON's names (city, district, building,
// guard, door); everything a person reads leads with the AWS word and puts
// the analogy word second, in brackets.

import { stationFor } from "./board.js";
import { GATE_STEP, routeFor, stopClusters, type Layout, type Point, type Rect, type Road, type Role, type StopCluster } from "./layout.js";
import {
  LIGHT,
  LIGHT_R,
  ROAD_LABEL,
  STOP_MARK_R,
  TURNSTILE,
  actionable,
  fenceAria,
  fenceLabelLines,
  fenceAnalogy,
  fenceStyle,
  markAt,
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
import type { Building, Car, District, Scene } from "./types.js";
import { trainAt, trimEnd } from "./train.js";
import type { Inspect } from "./view.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export type MapOptions = {
  onBuildingClick: (buildingId: string) => void;
  onStopClick: (carIds: string[]) => void;
  onInspect: (target: Inspect) => void; // a turnstile or fence was picked
  highlight: string | null; // server whose trips the board lists
  route: { carId: string; colour: string } | null; // trip to draw
  build?: boolean; // City only: the map builds itself (Plain ignores it)
};

const CHEVRON_SPACING = 34;
const GAP_HALF = 12; // half the width of a fence gap, where a road passes
const BOOTH_ROW_CLEAR = 36; // a NAT booth's row at the foot of its subnet, and its stop badge
const GLOBE_R = 22; // the internet's globe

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

function text(parent: Element, x: number, y: number, value: string, cls: string): SVGTextElement {
  const t = el("text", { x, y, class: cls }, parent);
  t.textContent = value;
  return t;
}

// The AWS words first, then the analogy word in brackets, smaller and muted.
function awsThenAnalogy(parent: Element, x: number, y: number, aws: string, analogy: string, cls = ""): SVGTextElement {
  const t = el("text", { x, y, class: `aws-analogy ${cls}`.trim() }, parent);
  el("tspan", { class: "aws" }, t).textContent = aws;
  el("tspan", { class: "analogy" }, t).textContent = ` (${analogy})`;
  return t;
}

// The internet as a globe: a circle, one meridian and the equator. Both
// views draw it; the city passes screen units.
export function globe(parent: Element, at: Point, r: number): void {
  const c = { cx: at.x.toFixed(1), cy: at.y.toFixed(1) };
  el("circle", { ...c, r, class: "globe" }, parent);
  el("ellipse", { ...c, rx: (0.45 * r).toFixed(1), ry: r, class: "globe-line" }, parent);
  el("line", { x1: (at.x - r).toFixed(1), y1: c.cy, x2: (at.x + r).toFixed(1), y2: c.cy, class: "globe-line" }, parent);
}

// Marks text that stays drawn however far out the map is zoomed (camera.ts
// fades the rest when it would draw under 11px): server and subnet names,
// ✕ badges and their counts, and the lights' symbols.
export function keep<T extends Element>(t: T): T {
  t.setAttribute("data-keep", "");
  return t;
}

function pathD(points: Point[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

// A green ✓ where an arriving trip ends, standing just above its end point
// so the train parked there stays in view.
const ARRIVED_LIFT = 24;
export function arrivedMark(parent: Element, x: number, at: number): void {
  const y = at - ARRIVED_LIFT;
  el("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: 12 }, parent);
  const t = keep(text(parent, x, y + 5, "✓", "arrived-symbol"));
  t.setAttribute("text-anchor", "middle");
}

export function cross(parent: Element, x: number, y: number, r: number, arm: number): void {
  el("circle", { cx: x, cy: y, r }, parent);
  el("path", { d: `M${x - arm},${y - arm} L${x + arm},${y + arm} M${x + arm},${y - arm} L${x - arm},${y + arm}`, fill: "none" }, parent);
}

// The box a server fills on the plain map (its layout rect): what the
// zoom into its room flies to.
export function plainBuildingBox(lay: Layout, buildingId: string): Box {
  const rect = lay.buildings.find((b) => b.id === buildingId);
  if (!rect) throw new Error(`no building ${buildingId}`);
  return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}

// Returns the box it drew in, for the camera (camera.ts) to fit and zoom.
export function renderPlain(svg: SVGSVGElement, scene: Scene, lay: Layout, opts: MapOptions): Box {
  const drawn: Box = { x: 0, y: 0, w: lay.width, h: lay.height };
  drawGround(svg, scene, lay, opts);
  svg.classList.remove("iso");
  svg.classList.add("flat");
  const route = opts.route ? routeFor(lay, opts.route.carId) : null;
  if (route && opts.route) {
    const roles = lay.paths[opts.route.carId].roles;
    const car = scene.cars.find((c) => c.id === opts.route?.carId);
    const end = car ? tripEnd(car, scene) : { kind: "stopped" as const };
    drawRoute(svg, route.reached, roles, route.rest, route.stopped, opts.route.colour);
    markTripEnd(svg, end);
    return drawn;
  }
  const labels: Record<string, string> = { internet: "internet" };
  for (const b of scene.buildings) labels[b.id] = b.label;
  const carById = Object.fromEntries(scene.cars.map((c) => [c.id, c]));
  const marks = el("g", { class: "stop-marks" }, svg);
  // Layout never stops a trip at a bend, so every badge sits on a gate.
  for (const cluster of stopClusters(scene, lay)) {
    const path = lay.paths[cluster.carIds[0]];
    const role = path.roles[path.stopAt ?? 0];
    drawStopBadge(marks, { ...cluster, ...markAt(role, cluster) }, carById, labels, opts.onStopClick);
  }
  return drawn;
}

// Station dots and the stop mark go where markAt puts them, so none hides
// a turnstile's lights; the line itself still runs through the door.
function drawRoute(
  svg: SVGSVGElement,
  reached: Point[],
  roles: Role[],
  rest: Point[],
  stopped: boolean,
  colour: string,
): void {
  const g = el("g", { class: `route${stopped ? "" : " arrived"}` }, svg);
  if (rest.length > 1) el("path", { d: pathD(rest), class: "route-rest", fill: "none" }, g);
  // fill="none" here as well as in the CSS, so a missing stylesheet can never
  // paint the route as a solid shape.
  el("path", { d: pathD(reached), class: "route-glow", stroke: colour, fill: "none" }, g);
  el("path", { d: pathD(reached), class: "route-line", stroke: colour, fill: "none" }, g);
  el("g", { class: "train" }, g); // the train runs here, under the stations and the end mark
  reached.slice(0, -1).forEach((p, i) => {
    const at = markAt(roles[i], p);
    el("circle", { cx: at.x, cy: at.y, r: 5.5, class: "route-station", stroke: colour }, g);
  });
  const last = reached.length - 1;
  const end = markAt(roles[last], reached[last]);
  if (stopped) {
    cross(el("g", { class: "stop-mark big" }, g), end.x, end.y, STOP_MARK_R, 5);
  } else {
    arrivedMark(el("g", { class: "route-end" }, g), end.x, end.y);
  }
}

const TRAIN = { long: 30, wide: 14 };
export const TRAIN_HALT = TRAIN.long / 2 + TURNSTILE.halfW + 4; // a stopped train halts this far short of its gate

// Moves the train along a trip drawn by renderPlain: returns a function that
// puts it at time t (0..1), above the route, with the route's line drawn up
// to it. At t = 1 it stays parked at the end, under the ✓, or (a stopped
// trip) just short of its gate, so the gate and its ✕ stay in view.
export function plainTrain(svg: SVGSVGElement, points: Point[], stopped: boolean): (t: number) => void {
  const trail = [...svg.querySelectorAll<SVGPathElement>(".route .route-glow, .route .route-line")];
  const layer = svg.querySelector(".route .train") ?? el("g", { class: "train" }, svg);
  const track = stopped ? trimEnd(points, TRAIN_HALT) : points;
  return (t) => {
    const { at, along, leg } = trainAt(track, t);
    const d = t >= 1 ? pathD(points) : pathD([...track.slice(0, leg + 1), at]);
    for (const path of trail) path.setAttribute("d", d);
    layer.replaceChildren();
    const [w, h] = along === "x" ? [TRAIN.long, TRAIN.wide] : [TRAIN.wide, TRAIN.long];
    el("rect", { x: (at.x - w / 2).toFixed(1), y: (at.y - h / 2).toFixed(1), width: w, height: h, rx: 4, class: "train-car" }, layer);
  };
}

function drawGround(svg: SVGSVGElement, scene: Scene, lay: Layout, opts: MapOptions): void {
  svg.replaceChildren();
  // The whole map; the camera sets its own viewBox after the drawing.
  svg.setAttribute("viewBox", `0 0 ${lay.width} ${lay.height}`);

  const ground = el("g", { class: "ground" }, svg);

  // The internet, beyond every VPC.
  const net = el("g", { class: "internet" }, ground);
  setCard(net, internetCard());
  globe(net, lay.internet, GLOBE_R);
  // Above the globe, clear of the trip's end dot at its middle; kept, so the
  // zoomed-out label fading never hides it.
  keep(text(net, lay.internet.x, lay.internet.y - GLOBE_R - 6, "Internet", "internet-label"));

  const vpcById = Object.fromEntries(scene.cities.map((c) => [c.id, c]));
  for (const rect of lay.cities) {
    const vpc = vpcById[rect.id];
    const g = el("g", { class: "city" }, ground);
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 14 }, g);
    const label = text(g, rect.x + 14, rect.y + 22, `${vpc.label}${vpc.cidr ? "  " + vpc.cidr : ""}`, "city-label");
    el("tspan", { class: "aws" }, label).textContent = "  VPC";
    el("tspan", { class: "analogy" }, label).textContent = " (town)";
    setCard(g, vpcCard(vpc));
  }

  const subnetById = Object.fromEntries(scene.districts.map((d) => [d.id, d]));
  for (const rect of lay.districts) {
    const d = subnetById[rect.id];
    const g = el("g", { class: `district ${d.public ? "public" : "private"}` }, ground);
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 4 }, g);
    keep(text(g, rect.x + 10, rect.y + 17, d.label, "district-label"));
    awsThenAnalogy(g, rect.x + 10, rect.y + 31, `${d.public ? "public" : "private"} subnet`, "neighbourhood");
    if (d.cidr) text(g, rect.x + 10, rect.y + 45, d.cidr, "district-cidr");
    setCard(g, subnetCard(d));

    // The street down the subnet's right side, out through its fence gap to
    // the main road.
    const gap = lay.guards[rect.id];
    const toY = lay.cityGates[d.city]?.y ?? gap.y;
    el("line", { x1: gap.x, y1: rect.y + 8, x2: gap.x, y2: toY, class: "street" }, g);
  }

  drawRoads(ground, lay.roads, Object.values(lay.natBooths));
  drawGateways(ground, scene, lay);

  const boothDistricts = new Set(scene.gateways.filter((g) => g.id in lay.natBooths).map((g) => g.district));
  for (const rect of lay.districts) {
    drawFence(ground, subnetById[rect.id], rect, lay.guards[rect.id], boothDistricts.has(rect.id), scene, opts);
  }

  for (const [id, booth] of Object.entries(lay.natBooths)) {
    const g = el("g", { class: "nat-booth" }, ground);
    el("rect", { x: booth.x - 11, y: booth.y - 9, width: 22, height: 18, rx: 3 }, g);
    text(g, booth.x - 16, booth.y - 3, "NAT gateway", "booth-label");
    text(g, booth.x - 16, booth.y + 11, "(exit booth)", "analogy-label");
    setCard(g, natGatewayCard(scene.gateways.find((n) => n.id === id) ?? { id, kind: "nat", district: null }));
  }

  const serverById = Object.fromEntries(scene.buildings.map((b) => [b.id, b]));
  for (const rect of lay.buildings) {
    const b = serverById[rect.id];
    const g = el("g", { class: `building clickable${b.id === opts.highlight ? " highlight" : ""}` }, ground);
    actionable(g, `Show trips from ${b.label}`, () => opts.onBuildingClick(b.id));
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 4 }, g);
    keep(text(g, rect.x + 8, rect.y + 19, b.label, "building-label"));
    awsThenAnalogy(g, rect.x + 8, rect.y + 35, "EC2 instance", "building");
    setCard(g, serverCard(scene, b));
    const door = lay.doors[rect.id];
    el("line", { x1: door.x, y1: door.y, x2: lay.guards[b.district]?.x ?? door.x, y2: door.y, class: "street" }, g);
    drawTurnstile(g, b, door, opts);
  }
}

// The town gate's ground shape: two posts and a beam across the road out,
// which leaves the gate along -x at y = gate.y. Centred 10 left of the gate,
// between the roads arriving at x = gate.x and the trip's climb at
// x = gate.x - GATE_STEP. The gap between the posts (12) clears the road (6).
export function plainGateArch(gate: Point): { posts: [Rect, Rect]; beam: Rect } {
  const x = gate.x - GATE_STEP + 6;
  return {
    posts: [
      { id: "gate-post", x, y: gate.y - 14, w: 8, h: 8 },
      { id: "gate-post", x, y: gate.y + 6, w: 8, h: 8 },
    ],
    beam: { id: "gate-beam", x: x + 2, y: gate.y - 14, w: 4, h: 28 },
  };
}

// Each VPC's gateway (or the wall where it has none), drawn over the roads
// that end there. Its words go just below the VPC, clear of its lanes.
function drawGateways(parent: Element, scene: Scene, lay: Layout): void {
  const vpcById = Object.fromEntries(scene.cities.map((c) => [c.id, c]));
  for (const rect of lay.cities) {
    const vpc = vpcById[rect.id];
    const gate = lay.cityGates[rect.id];
    const under = rect.y + rect.h + 16;
    if (vpc.gate) {
      const out = el("g", { class: "road igw road-out" }, parent);
      el("path", { d: pathD([gate, { x: gate.x - GATE_STEP, y: gate.y }]), class: "road-bed", fill: "none", "stroke-width": ROAD_WIDTH.igw }, out);
      setCard(out, noteCard(ROAD_LABEL.igw));
      const gg = el("g", { class: "city-gate" }, parent);
      // An invisible target over the arch's whole span, under the posts and beam.
      el("rect", { x: gate.x - GATE_STEP + 3, y: gate.y - 14, width: GATE_STEP - 6, height: 28, class: "gate-hit" }, gg);
      const arch = plainGateArch(gate);
      for (const r of arch.posts) el("rect", { x: r.x, y: r.y, width: r.w, height: r.h, class: "gate-post" }, gg);
      el("rect", { x: arch.beam.x, y: arch.beam.y, width: arch.beam.w, height: arch.beam.h, class: "gate-beam" }, gg);
      awsThenAnalogy(gg, gate.x - 12, under, "internet gateway", "town gate", "gate-words");
      setCard(gg, internetGatewayCard(vpc));
    } else {
      const gg = el("g", { class: "city-wall" }, parent);
      el("rect", { x: gate.x - 4, y: gate.y - 14, width: 8, height: 28 }, gg);
      awsThenAnalogy(gg, gate.x - 4, under, "no internet gateway", "no town gate", "gate-words");
      setCard(gg, internetGatewayCard(vpc));
    }
  }
}

const ROAD_WIDTH: Record<Road["kind"], number> = { local: 8, igw: 6, nat: 6 };

function drawRoads(parent: Element, roads: Road[], booths: Point[]): void {
  const g = el("g", { class: "roads" }, parent);
  for (const road of roads) {
    const rg = el("g", { class: `road ${road.kind}` }, g);
    el("path", { d: pathD(road.points), class: "road-bed", fill: "none", "stroke-width": ROAD_WIDTH[road.kind] }, rg);
    for (const c of roadChevrons(road, CHEVRON_SPACING)) {
      // A two-way pair sits back to back, like ↔.
      const at = c.lane === 0 ? c.at : { x: c.at.x + c.dir.x * 6, y: c.at.y + c.dir.y * 6 };
      const s = 3;
      const tip = { x: at.x + c.dir.x * s, y: at.y + c.dir.y * s };
      const l = { x: at.x - c.dir.x * s - c.dir.y * s, y: at.y - c.dir.y * s + c.dir.x * s };
      const r = { x: at.x - c.dir.x * s + c.dir.y * s, y: at.y - c.dir.y * s - c.dir.x * s };
      el("path", { d: pathD([l, tip, r]), class: "chevron", fill: "none" }, rg);
    }
    setCard(rg, noteCard(ROAD_LABEL[road.kind]));
  }
  for (const label of roadLabels(roads, booths)) {
    const t = text(g, label.x, label.y, ROAD_LABEL[label.kind], `road-label ${label.kind}`);
    t.setAttribute("text-anchor", label.anchor);
  }
}

type RoadLabel = { kind: Road["kind"]; x: number; y: number; anchor: "start" | "end" };

// One label per kind of road, in the first VPC that has one, set in the
// clear strips the layout leaves: NAT lanes' label above the topmost NAT
// lane, the internet gateway lanes' label below the lowest one, and the
// main road's label on that same lower row, at its right-hand end. A NAT
// road that ends at its booth (no road on) is labelled above its own lane.
function roadLabels(roads: Road[], booths: Point[]): RoadLabel[] {
  const out: RoadLabel[] = [];
  const end = (r: Road) => r.points[r.points.length - 1];
  // A lane road's last leg drops from its lane to the gate.
  const laneYs = (rs: Road[]) => rs.map((r) => r.points[r.points.length - 2]?.y ?? end(r).y);
  const sameGate = (r: Road, gate: Point) => end(r).x === gate.x && end(r).y === gate.y;
  const atBooth = (r: Road) => booths.some((b) => b.x === end(r).x && b.y === end(r).y);

  const nats = roads.filter((r) => r.kind === "nat");
  const nat = nats.find((r) => !atBooth(r));
  if (nat) {
    const gate = end(nat);
    const ys = laneYs(roads.filter((r) => r.kind === "nat" && sameGate(r, gate)));
    out.push({ kind: "nat", x: gate.x + 8, y: Math.min(...ys) - 6, anchor: "start" });
  } else if (nats.length > 0) {
    const [, a, b] = nats[0].points; // the lane: from above the junction, along
    out.push({ kind: "nat", x: Math.min(a.x, b.x) + 8, y: a.y - 6, anchor: "start" });
  }
  const igw = roads.find((r) => r.kind === "igw");
  if (igw) {
    const gate = end(igw);
    const ys = laneYs(roads.filter((r) => r.kind === "igw" && sameGate(r, gate)));
    out.push({ kind: "igw", x: gate.x + 8, y: Math.max(...ys) + 15, anchor: "start" });
  }
  const local = roads.find((r) => r.kind === "local" && r.points[0].x !== end(r).x);
  if (local) {
    const roadY = local.points[0].y;
    const below = laneYs(roads.filter((r) => r.kind === "igw" && end(r).y === roadY));
    const y = Math.max(roadY, ...below) + 15;
    out.push({ kind: "local", x: Math.max(local.points[0].x, end(local).x) - 8, y, anchor: "end" });
  }
  return out;
}

function drawFence(
  parent: Element,
  d: District,
  rect: { x: number; y: number; w: number; h: number },
  gap: Point,
  hasBooth: boolean,
  scene: Scene,
  opts: MapOptions,
): void {
  const style = fenceStyle(d, scene.guard_rules);
  const g = el("g", { class: `guard fence ${style}`, "data-district": d.id }, parent);
  const bottom = rect.y + rect.h;
  // Round the subnet from one side of the gap to the other.
  const line: Point[] = [
    { x: gap.x + GAP_HALF, y: bottom },
    { x: rect.x + rect.w, y: bottom },
    { x: rect.x + rect.w, y: rect.y },
    { x: rect.x, y: rect.y },
    { x: rect.x, y: bottom },
    { x: gap.x - GAP_HALF, y: bottom },
  ];
  el("path", { d: pathD(line), class: "fence-line", fill: "none" }, g);
  if (style === "metal") {
    el("rect", { x: gap.x + GAP_HALF, y: bottom - 7, width: 14, height: 14, rx: 2, class: "guard-post" }, g);
  }
  // Only a custom network ACL has an address to show, picket or metal.
  const words = fenceAnalogy(d, scene.guard_rules);
  if (words) {
    // Inside the subnet, on two lines just above its fence (the layout
    // leaves the room), between its left edge and the gap; above the NAT
    // booth's row when the booth stands here too.
    const right = gap.x - GAP_HALF - 4;
    const y = bottom - 6 - (hasBooth ? BOOTH_ROW_CLEAR : 0);
    const lines = fenceLabelLines(words.aws, words.analogy, right - (rect.x + 6));
    lines.forEach((line, i) => {
      const t = el("text", { x: right, y: y - (lines.length - 1 - i) * 14, class: "aws-analogy fence-label", "text-anchor": "end" }, g);
      if (line.aws) el("tspan", { class: "aws" }, t).textContent = line.aws;
      if (line.analogy) el("tspan", { class: "analogy" }, t).textContent = line.aws ? ` (${line.analogy})` : `(${line.analogy})`;
    });
  }
  setCard(g, fenceCard(d, scene.guard_rules));
  actionable(g, fenceAria(d), () => opts.onInspect({ kind: "fence", districtId: d.id }));
}

// Two lights at a server's door: trips in on the left, out on the right.
function drawTurnstile(parent: Element, b: Building, door: Point, opts: MapOptions): void {
  const g = el("g", { class: "turnstile", "data-building": b.id }, parent);
  const inn = LIGHT[b.gate.inbound];
  const out = LIGHT[b.gate.outbound];
  el("rect", {
    x: door.x - TURNSTILE.halfW,
    y: door.y - TURNSTILE.halfH,
    width: 2 * TURNSTILE.halfW,
    height: 2 * TURNSTILE.halfH,
    rx: 4,
    class: "turnstile-box",
  }, g);
  for (const [light, dx] of [[inn, -LIGHT_R - 1], [out, LIGHT_R + 1]] as const) {
    el("circle", { cx: door.x + dx, cy: door.y, r: LIGHT_R, fill: light.colour, class: "light" }, g);
    const t = keep(text(g, door.x + dx, door.y + 4, light.symbol, "light-symbol"));
    t.setAttribute("text-anchor", "middle");
  }
  setCard(g, turnstileCard(b));
  actionable(g, turnstileAria(b), () => opts.onInspect({ kind: "turnstile", buildingId: b.id }));
}

// Shared with the city view, which passes its own lifted point.
export function drawStopBadge(
  parent: Element,
  cluster: StopCluster,
  carById: Record<string, Car>,
  labels: Record<string, string>,
  onStopClick: (carIds: string[]) => void,
): void {
  const { x, y, carIds } = cluster;
  const g = el("g", { class: "stop-mark" }, parent);
  const count = carIds.length === 1 ? "1 trip stops here" : `${carIds.length} trips stop here`;
  actionable(g, count, () => onStopClick(carIds));
  const rows = carIds.map((id): [string, string] => {
    const car = carById[id];
    const stop = car.blocked ? stationFor(car.blocked.gate, car.destination === "internet" ? "internet" : "pair") : null;
    return [
      `${labels[car.source] ?? car.source} → ${labels[car.destination] ?? car.destination}:${car.port}`,
      stop ? `${stop.aws} (${stop.analogy})` : "stopped",
    ];
  });
  setCard(g, noteCard(count, rows, "Click to see why"));

  cross(g, x, y, 12, 5);
  if (carIds.length > 1) {
    el("circle", { cx: x + 13, cy: y - 12, r: 9, class: "stop-count" }, g);
    keep(text(g, x + 13, y - 8.5, String(carIds.length), "stop-count-label"));
  }
}
