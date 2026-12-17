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
// the metro word second.

import { stationFor } from "./board.js";
import { routeFor, stopClusters, type Layout, type Point, type Road, type Role, type StopCluster } from "./layout.js";
import { LIGHT, LIGHT_R, ROAD_LABEL, STOP_MARK_R, TURNSTILE, chevrons, fenceStyle, markAt } from "./look.js";
import type { Building, Car, District, Scene } from "./types.js";
import type { Inspect } from "./view.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export type MapOptions = {
  onBuildingClick: (buildingId: string) => void;
  onStopClick: (carIds: string[]) => void;
  onInspect: (target: Inspect) => void; // a turnstile or fence was picked
  highlight: string | null; // server whose trips the board lists
  route: { carId: string; colour: string } | null; // trip to draw
};

const CHEVRON_SPACING = 34;
const GAP_HALF = 12; // half the width of a fence gap, where a road passes
const BOOTH_ROW_CLEAR = 30; // a NAT booth's row at the foot of its subnet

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

// The AWS words first, then the metro word, smaller and muted.
function awsThenMetro(parent: Element, x: number, y: number, aws: string, metro: string, cls = ""): SVGTextElement {
  const t = el("text", { x, y, class: `aws-metro ${cls}`.trim() }, parent);
  el("tspan", { class: "aws" }, t).textContent = aws;
  el("tspan", { class: "metro" }, t).textContent = ` · ${metro}`;
  return t;
}

function title(parent: Element, value: string): void {
  const t = el("title", {}, parent);
  t.textContent = value;
}

function pathD(points: Point[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

// Click, Enter and Space all do the same thing, so the map works by keyboard.
function actionable(g: SVGGElement, label: string, action: () => void): void {
  g.setAttribute("tabindex", "0");
  g.setAttribute("role", "button");
  g.setAttribute("aria-label", label);
  g.addEventListener("click", (event) => {
    event.stopPropagation(); // a turnstile sits inside its building
    action();
  });
  g.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      action();
    }
  });
}

function cross(parent: Element, x: number, y: number, r: number, arm: number): void {
  el("circle", { cx: x, cy: y, r }, parent);
  el("path", { d: `M${x - arm},${y - arm} L${x + arm},${y + arm} M${x + arm},${y - arm} L${x - arm},${y + arm}`, fill: "none" }, parent);
}

export function renderPlain(svg: SVGSVGElement, scene: Scene, lay: Layout, opts: MapOptions): void {
  drawGround(svg, scene, lay, opts);
  svg.classList.add("metro");
  const route = opts.route ? routeFor(lay, opts.route.carId) : null;
  if (route && opts.route) {
    const roles = lay.paths[opts.route.carId].roles;
    drawRoute(svg, route.reached, roles, route.rest, route.stopped, opts.route.colour);
    return;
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
  const g = el("g", { class: "route" }, svg);
  if (rest.length > 1) el("path", { d: pathD(rest), class: "route-rest", fill: "none" }, g);
  // fill="none" here as well as in the CSS, so a missing stylesheet can never
  // paint the route as a solid shape.
  el("path", { d: pathD(reached), class: "route-glow", stroke: colour, fill: "none" }, g);
  el("path", { d: pathD(reached), class: "route-line", stroke: colour, fill: "none" }, g);
  reached.slice(0, -1).forEach((p, i) => {
    const at = markAt(roles[i], p);
    el("circle", { cx: at.x, cy: at.y, r: 5.5, class: "route-station", stroke: colour }, g);
  });
  const last = reached.length - 1;
  const end = markAt(roles[last], reached[last]);
  if (stopped) {
    cross(el("g", { class: "stop-mark big" }, g), end.x, end.y, STOP_MARK_R, 5);
  } else {
    el("circle", { cx: end.x, cy: end.y, r: 9, fill: colour, class: "route-end" }, g);
  }
}

function drawGround(svg: SVGSVGElement, scene: Scene, lay: Layout, opts: MapOptions): void {
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${lay.width} ${lay.height}`);
  // Drawn at its own size, never scaled down, so text keeps its size; the
  // map pane scrolls instead.
  svg.setAttribute("width", String(lay.width));
  svg.setAttribute("height", String(lay.height));
  svg.style.removeProperty("width");
  svg.style.removeProperty("height");
  svg.style.removeProperty("min-width");

  const ground = el("g", { class: "ground" }, svg);

  // The internet, beyond every VPC.
  const net = el("g", { class: "internet" }, ground);
  el("ellipse", { cx: lay.internet.x, cy: lay.internet.y, rx: 48, ry: 26 }, net);
  text(net, lay.internet.x, lay.internet.y + 5, "internet", "internet-label");

  const vpcById = Object.fromEntries(scene.cities.map((c) => [c.id, c]));
  for (const rect of lay.cities) {
    const vpc = vpcById[rect.id];
    const g = el("g", { class: "city" }, ground);
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 14 }, g);
    const label = text(g, rect.x + 14, rect.y + 22, `${vpc.label}${vpc.cidr ? "  " + vpc.cidr : ""}`, "city-label");
    el("tspan", { class: "aws" }, label).textContent = "  VPC";
    el("tspan", { class: "metro" }, label).textContent = " · metro";
    title(g, `VPC (metro) ${vpc.id}`);
  }

  const subnetById = Object.fromEntries(scene.districts.map((d) => [d.id, d]));
  for (const rect of lay.districts) {
    const d = subnetById[rect.id];
    const g = el("g", { class: `district ${d.public ? "public" : "private"}` }, ground);
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 4 }, g);
    text(g, rect.x + 10, rect.y + 17, d.label, "district-label");
    awsThenMetro(g, rect.x + 10, rect.y + 31, `${d.public ? "public" : "private"} subnet`, "station zone");
    if (d.cidr) text(g, rect.x + 10, rect.y + 45, d.cidr, "district-cidr");
    title(g, `${d.public ? "Public" : "Private"} subnet (station zone) ${d.id}`);

    // The street down the subnet's right side, out through its fence gap to
    // the main road.
    const gap = lay.guards[rect.id];
    const toY = lay.cityGates[d.city]?.y ?? gap.y;
    el("line", { x1: gap.x, y1: rect.y + 8, x2: gap.x, y2: toY, class: "street" }, g);
  }

  drawRoads(ground, lay.roads);
  drawGateways(ground, scene, lay);

  const boothDistricts = new Set(scene.gateways.filter((g) => g.id in lay.natBooths).map((g) => g.district));
  for (const rect of lay.districts) {
    drawFence(ground, subnetById[rect.id], rect, lay.guards[rect.id], boothDistricts.has(rect.id), scene, opts);
  }

  for (const [id, booth] of Object.entries(lay.natBooths)) {
    const g = el("g", { class: "nat-booth" }, ground);
    el("rect", { x: booth.x - 11, y: booth.y - 9, width: 22, height: 18, rx: 3 }, g);
    text(g, booth.x - 16, booth.y - 3, "NAT gateway", "booth-label");
    text(g, booth.x - 16, booth.y + 11, "one-way exit", "metro-label");
    title(g, `NAT gateway (one-way exit) ${id}\nServers routed here can start trips out; nobody outside can start one in.`);
  }

  const serverById = Object.fromEntries(scene.buildings.map((b) => [b.id, b]));
  for (const rect of lay.buildings) {
    const b = serverById[rect.id];
    const g = el("g", { class: `building clickable${b.id === opts.highlight ? " highlight" : ""}` }, ground);
    actionable(g, `Show trips from ${b.label}`, () => opts.onBuildingClick(b.id));
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 4 }, g);
    text(g, rect.x + 8, rect.y + 19, b.label, "building-label");
    awsThenMetro(g, rect.x + 8, rect.y + 35, "instance", "server");
    title(g, `Instance (server) ${b.id}\nSecurity groups (ticket gates): ${b.doors.join(", ") || "none"}`);
    const door = lay.doors[rect.id];
    el("line", { x1: door.x, y1: door.y, x2: lay.guards[b.district]?.x ?? door.x, y2: door.y, class: "street" }, g);
    drawTurnstile(g, b, door, opts);
  }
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
      const gg = el("g", { class: "city-gate" }, parent);
      el("rect", { x: gate.x - 12, y: gate.y - 14, width: 24, height: 28, rx: 4 }, gg);
      awsThenMetro(gg, gate.x - 12, under, "internet gateway", "mainline interchange");
      title(gg, `Internet gateway (mainline interchange) ${vpc.gate}`);
    } else {
      const gg = el("g", { class: "city-wall" }, parent);
      el("rect", { x: gate.x - 4, y: gate.y - 14, width: 8, height: 28 }, gg);
      awsThenMetro(gg, gate.x - 4, under, "no internet gateway", "no way out of this metro");
      title(gg, "No internet gateway: no mainline interchange out of this metro");
    }
  }
}

const ROAD_WIDTH: Record<Road["kind"], number> = { local: 8, igw: 6, nat: 6 };

function drawRoads(parent: Element, roads: Road[]): void {
  const g = el("g", { class: "roads" }, parent);
  for (const road of roads) {
    const rg = el("g", { class: `road ${road.kind}` }, g);
    el("path", { d: pathD(road.points), class: "road-bed", fill: "none", "stroke-width": ROAD_WIDTH[road.kind] }, rg);
    const back = retraced(road.points);
    for (const c of chevrons(road, CHEVRON_SPACING)) {
      // A NAT road runs into its booth and back out the same way; marks
      // there would point both ways at once, so that stretch has none.
      if (back.some(([a, b]) => onLeg(c.at, a, b))) continue;
      // A two-way pair sits back to back, like ↔.
      const at = c.lane === 0 ? c.at : { x: c.at.x + c.dir.x * 6, y: c.at.y + c.dir.y * 6 };
      const s = 3;
      const tip = { x: at.x + c.dir.x * s, y: at.y + c.dir.y * s };
      const l = { x: at.x - c.dir.x * s - c.dir.y * s, y: at.y - c.dir.y * s + c.dir.x * s };
      const r = { x: at.x - c.dir.x * s + c.dir.y * s, y: at.y - c.dir.y * s - c.dir.x * s };
      el("path", { d: pathD([l, tip, r]), class: "chevron", fill: "none" }, rg);
    }
    title(rg, ROAD_LABEL[road.kind]);
  }
  for (const label of roadLabels(roads)) {
    const t = text(g, label.x, label.y, ROAD_LABEL[label.kind], `road-label ${label.kind}`);
    t.setAttribute("text-anchor", label.anchor);
  }
}

// Legs a road runs along in both directions.
function retraced(points: Point[]): [Point, Point][] {
  const key = (a: Point, b: Point) => `${a.x},${a.y}>${b.x},${b.y}`;
  const legs = new Set(points.slice(1).map((p, i) => key(points[i], p)));
  return points
    .slice(1)
    .map((p, i): [Point, Point] => [points[i], p])
    .filter(([a, b]) => legs.has(key(b, a)));
}

function onLeg(p: Point, a: Point, b: Point): boolean {
  const within = (v: number, u: number, w: number) => v >= Math.min(u, w) - 0.01 && v <= Math.max(u, w) + 0.01;
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  return Math.abs(cross) < 0.01 && within(p.x, a.x, b.x) && within(p.y, a.y, b.y);
}

type RoadLabel = { kind: Road["kind"]; x: number; y: number; anchor: "start" | "end" };

// One label per kind of road, in the first VPC that has one, set in the
// clear strips the layout leaves: NAT lanes' label above the topmost NAT
// lane, the internet gateway lanes' label below the lowest one, and the
// main road's label on that same lower row, at its right-hand end.
function roadLabels(roads: Road[]): RoadLabel[] {
  const out: RoadLabel[] = [];
  const end = (r: Road) => r.points[r.points.length - 1];
  // A lane road's last leg drops from its lane to the gate.
  const laneYs = (rs: Road[]) => rs.map((r) => r.points[r.points.length - 2]?.y ?? end(r).y);
  const sameGate = (r: Road, gate: Point) => end(r).x === gate.x && end(r).y === gate.y;

  const nat = roads.find((r) => r.kind === "nat");
  if (nat) {
    const gate = end(nat);
    const ys = laneYs(roads.filter((r) => r.kind === "nat" && sameGate(r, gate)));
    out.push({ kind: "nat", x: gate.x + 8, y: Math.min(...ys) - 6, anchor: "start" });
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
  const g = el("g", { class: `guard fence ${style}` }, parent);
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
  const rules = d.guard ? scene.guard_rules.find((r) => r.id === d.guard) : undefined;
  if (style === "metal") {
    el("rect", { x: gap.x + GAP_HALF, y: bottom - 7, width: 14, height: 14, rx: 2, class: "guard-post" }, g);
    // Inside the subnet, just above its fence; above the NAT booth's row
    // when the booth stands here too.
    const y = bottom - 6 - (hasBooth ? BOOTH_ROW_CLEAR : 0);
    const t = awsThenMetro(g, gap.x - GAP_HALF - 4, y, "network ACL", "guard post", "fence-label");
    t.setAttribute("text-anchor", "end");
  }
  const what = d.guard
    ? `Network ACL (zone barrier) ${d.guard}: ${style === "metal" ? "a guard post that checks its rules" : "lets everything through both ways"}`
    : "Default network ACL (zone barrier): lets everything through both ways";
  const lines = rules ? [`In:`, ...rules.rules_in.map((r) => `  ${r}`), `Out:`, ...rules.rules_out.map((r) => `  ${r}`)] : [];
  title(g, [what, ...lines].join("\n"));
  actionable(g, `Network ACL of ${d.label}`, () => opts.onInspect({ kind: "fence", districtId: d.id }));
}

// Two lights at a server's door: trips in on the left, out on the right.
function drawTurnstile(parent: Element, b: Building, door: Point, opts: MapOptions): void {
  const g = el("g", { class: "turnstile" }, parent);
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
    const t = text(g, door.x + dx, door.y + 4, light.symbol, "light-symbol");
    t.setAttribute("text-anchor", "middle");
  }
  const groups = b.gate.groups.flatMap((grp) => [
    `${grp.label} (${grp.id})`,
    `  in: ${grp.rules_in.join("; ") || "nothing"}`,
    `  out: ${grp.rules_out.join("; ") || "nothing"}`,
  ]);
  title(g, [
    `Security groups (ticket gate) of ${b.label}`,
    `In: ${inn.symbol} ${inn.words} · Out: ${out.symbol} ${out.words}`,
    ...(groups.length ? groups : ["No security group: nothing in or out"]),
  ].join("\n"));
  actionable(g, `Security groups of ${b.label}: in ${inn.words}, out ${out.words}`, () =>
    opts.onInspect({ kind: "turnstile", buildingId: b.id }),
  );
}

function drawStopBadge(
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
  const lines = carIds.map((id) => {
    const car = carById[id];
    const stop = car.blocked ? stationFor(car.blocked.gate, car.destination === "internet" ? "internet" : "pair") : null;
    return `${labels[car.source] ?? car.source} → ${labels[car.destination] ?? car.destination}:${car.port}` +
      (stop ? ` (${stop.aws}, the ${stop.name})` : "");
  });
  title(g, `${count}:\n${lines.join("\n")}`);

  cross(g, x, y, 12, 5);
  if (carIds.length > 1) {
    el("circle", { cx: x + 13, cy: y - 12, r: 9, class: "stop-count" }, g);
    text(g, x + 13, y - 8.5, String(carIds.length), "stop-count-label");
  }
}
