// The network map in SVG, drawn as a metro. It shows no moving traffic.
// With no trip picked it puts a red ✕ badge wherever trips stop (click one
// to list those trips); with a trip picked or hovered it draws that trip's
// route as a bold line up to where it stops. Only draws: positions come from
// layout.ts and every verdict from the Python engine.
//
// CSS class names keep the scene JSON's names (city, district, building,
// guard, door); everything a person reads uses metro and AWS words.

import { stationFor } from "./board.js";
import { routeFor, stopClusters, type Layout, type Point, type StopCluster } from "./layout.js";
import type { Car, Scene } from "./types.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export type MapOptions = {
  onBuildingClick: (buildingId: string) => void;
  onStopClick: (carIds: string[]) => void;
  highlight: string | null; // server whose trips the board lists
  route: { carId: string; colour: string } | null; // trip to draw
};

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
  g.addEventListener("click", action);
  g.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      action();
    }
  });
}

function cross(parent: Element, x: number, y: number, r: number, arm: number): void {
  el("circle", { cx: x, cy: y, r }, parent);
  el("path", { d: `M${x - arm},${y - arm} L${x + arm},${y + arm} M${x + arm},${y - arm} L${x - arm},${y + arm}`, fill: "none" }, parent);
}

export function renderMap(svg: SVGSVGElement, scene: Scene, lay: Layout, opts: MapOptions): void {
  drawGround(svg, scene, lay, opts);
  svg.classList.add("metro");
  const route = opts.route ? routeFor(lay, opts.route.carId) : null;
  if (route && opts.route) {
    drawRoute(svg, route.reached, route.rest, route.stopped, opts.route.colour);
    return;
  }
  const labels: Record<string, string> = { internet: "internet" };
  for (const b of scene.buildings) labels[b.id] = b.label;
  const carById = Object.fromEntries(scene.cars.map((c) => [c.id, c]));
  const marks = el("g", { class: "stop-marks" }, svg);
  for (const cluster of stopClusters(scene, lay)) {
    drawStopBadge(marks, cluster, carById, labels, opts.onStopClick);
  }
}

function drawRoute(svg: SVGSVGElement, reached: Point[], rest: Point[], stopped: boolean, colour: string): void {
  const g = el("g", { class: "route" }, svg);
  if (rest.length > 1) el("path", { d: pathD(rest), class: "route-rest", fill: "none" }, g);
  // fill="none" here as well as in the CSS, so a missing stylesheet can never
  // paint the route as a solid shape.
  el("path", { d: pathD(reached), class: "route-glow", stroke: colour, fill: "none" }, g);
  el("path", { d: pathD(reached), class: "route-line", stroke: colour, fill: "none" }, g);
  reached.slice(0, -1).forEach((p) => {
    el("circle", { cx: p.x, cy: p.y, r: 5.5, class: "route-station", stroke: colour }, g);
  });
  const end = reached[reached.length - 1];
  if (stopped) {
    cross(el("g", { class: "stop-mark big" }, g), end.x, end.y, 13, 5);
  } else {
    el("circle", { cx: end.x, cy: end.y, r: 9, fill: colour, class: "route-end" }, g);
  }
}

function drawGround(svg: SVGSVGElement, scene: Scene, lay: Layout, opts: MapOptions): void {
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${lay.width} ${lay.height}`);
  // Scale to the pane's width, but never so small that labels can't be read
  // (the pane scrolls instead).
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  svg.style.width = "100%";
  svg.style.height = "auto";
  svg.style.minWidth = `${Math.min(lay.width, 600)}px`;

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
    text(g, rect.x + 14, rect.y + 22, `${vpc.label}${vpc.cidr ? "  " + vpc.cidr : ""}`, "city-label");
    title(g, `Metro (VPC) ${vpc.id}`);

    const gate = lay.cityGates[rect.id];
    el("line", { x1: rect.x, y1: gate.y, x2: rect.x + rect.w, y2: gate.y, class: "road" }, g);
    if (vpc.gate) {
      const gg = el("g", { class: "city-gate" }, g);
      el("rect", { x: gate.x - 12, y: gate.y - 14, width: 24, height: 28, rx: 4 }, gg);
      text(gg, gate.x, gate.y + 30, "gateway", "small-label");
      title(gg, `Mainline interchange (internet gateway) ${vpc.gate}`);
    } else {
      const gg = el("g", { class: "city-wall" }, g);
      el("rect", { x: gate.x - 4, y: gate.y - 14, width: 8, height: 28 }, gg);
      title(gg, "No internet gateway: no mainline interchange out of this metro");
    }
  }

  const subnetById = Object.fromEntries(scene.districts.map((d) => [d.id, d]));
  for (const rect of lay.districts) {
    const d = subnetById[rect.id];
    const g = el("g", { class: `district ${d.public ? "public" : "private"}` }, ground);
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 8 }, g);
    text(g, rect.x + 10, rect.y + 18, d.label, "district-label");
    text(g, rect.x + 10, rect.y + 32, `${d.public ? "public" : "private"}${d.cidr ? "  " + d.cidr : ""}`, "small-label");
    title(g, `Station zone (subnet) ${d.id}`);

    const barrier = lay.guards[rect.id];
    el("line", {
      x1: barrier.x, y1: rect.y + 8, x2: barrier.x, y2: lay.cityGates[d.city]?.y ?? barrier.y, class: "street",
    }, g);
    const bg = el("g", { class: d.guard ? "guard" : "guard default" }, g);
    el("circle", { cx: barrier.x, cy: barrier.y, r: 8 }, bg);
    title(bg, d.guard
      ? `Zone barrier (network ACL) ${d.guard}`
      : "Default zone barrier: the VPC's default network ACL, which allows everything");
  }

  const serverById = Object.fromEntries(scene.buildings.map((b) => [b.id, b]));
  for (const rect of lay.buildings) {
    const b = serverById[rect.id];
    const g = el("g", { class: `building clickable${b.id === opts.highlight ? " highlight" : ""}` }, ground);
    actionable(g, `Show trips from ${b.label}`, () => opts.onBuildingClick(b.id));
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 4 }, g);
    text(g, rect.x + 8, rect.y + 19, b.label, "building-label");
    text(g, rect.x + 8, rect.y + 35, b.doors.map((s) => s.split(".")[1]).join(", ") || "no security group", "small-label");
    title(g, `Server (instance) ${b.id}\nTicket gates (security groups): ${b.doors.join(", ") || "none"}`);
    const door = lay.doors[rect.id];
    el("rect", { x: door.x - 3, y: door.y - 7, width: 6, height: 14, class: "door" }, g);
  }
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
