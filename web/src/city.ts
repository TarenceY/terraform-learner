// Draws the scene as a top-down city in SVG. Only draws: positions come
// from layout.ts and every verdict from the Python engine.

import { portColours } from "./colours.js";
import { stopClusters, type Layout, type Point, type StopCluster } from "./layout.js";
import type { Car, Scene } from "./types.js";

const SVG_NS = "http://www.w3.org/2000/svg";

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

function pathLength(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return total;
}

export function renderCity(
  svg: SVGSVGElement,
  scene: Scene,
  lay: Layout,
  onCarClick: (carId: string) => void,
  selected: string | null = null,
  onStopClick: (carIds: string[]) => void = (ids) => onCarClick(ids[0]),
): void {
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${lay.width} ${lay.height}`);
  // Scale to the pane's width, but never so small that labels can't be read
  // (the pane scrolls instead).
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  svg.style.width = "100%";
  svg.style.height = "auto";
  svg.style.minWidth = `${Math.min(lay.width, 720)}px`;

  const ground = el("g", { class: "ground" }, svg);

  // The internet, beyond every city.
  const net = el("g", { class: "internet" }, ground);
  el("ellipse", { cx: lay.internet.x, cy: lay.internet.y, rx: 48, ry: 26 }, net);
  text(net, lay.internet.x, lay.internet.y + 5, "internet", "internet-label");

  const cityById = Object.fromEntries(scene.cities.map((c) => [c.id, c]));
  for (const rect of lay.cities) {
    const city = cityById[rect.id];
    const g = el("g", { class: "city" }, ground);
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 14 }, g);
    text(g, rect.x + 14, rect.y + 22, `${city.label}${city.cidr ? "  " + city.cidr : ""}`, "city-label");
    title(g, `City (VPC) ${city.id}`);

    const gate = lay.cityGates[rect.id];
    el("line", { x1: rect.x, y1: gate.y, x2: rect.x + rect.w, y2: gate.y, class: "road" }, g);
    if (city.gate) {
      const gg = el("g", { class: "city-gate" }, g);
      el("rect", { x: gate.x - 12, y: gate.y - 14, width: 24, height: 28, rx: 4 }, gg);
      text(gg, gate.x, gate.y + 30, "gate", "small-label");
      title(gg, `City gate (internet gateway) ${city.gate}`);
    } else {
      const gg = el("g", { class: "city-wall" }, g);
      el("rect", { x: gate.x - 4, y: gate.y - 14, width: 8, height: 28 }, gg);
      title(gg, "No internet gateway: this city has no gate to the internet");
    }
  }

  const districtById = Object.fromEntries(scene.districts.map((d) => [d.id, d]));
  for (const rect of lay.districts) {
    const d = districtById[rect.id];
    const g = el("g", { class: `district ${d.public ? "public" : "private"}` }, ground);
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 8 }, g);
    text(g, rect.x + 10, rect.y + 18, d.label, "district-label");
    text(g, rect.x + 10, rect.y + 32, `${d.public ? "public" : "private"}${d.cidr ? "  " + d.cidr : ""}`, "small-label");
    title(g, `District (subnet) ${d.id}`);

    const guard = lay.guards[rect.id];
    el("line", {
      x1: guard.x, y1: rect.y + 8, x2: guard.x, y2: lay.cityGates[d.city]?.y ?? guard.y, class: "street",
    }, g);
    const gg = el("g", { class: d.guard ? "guard" : "guard default" }, g);
    el("circle", { cx: guard.x, cy: guard.y, r: 8 }, gg);
    title(gg, d.guard ? `Border guard (network ACL) ${d.guard}` : "Default border guard: the VPC default NACL, which allows everything");
  }

  const buildingById = Object.fromEntries(scene.buildings.map((b) => [b.id, b]));
  for (const rect of lay.buildings) {
    const b = buildingById[rect.id];
    const g = el("g", { class: "building" }, ground);
    el("rect", { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 4 }, g);
    text(g, rect.x + 8, rect.y + 19, b.label, "building-label");
    text(g, rect.x + 8, rect.y + 35, b.doors.map((s) => s.split(".")[1]).join(", ") || "no door", "small-label");
    title(g, `Building (instance) ${b.id}\nDoors (security groups): ${b.doors.join(", ") || "none"}`);
    const door = lay.doors[rect.id];
    el("rect", { x: door.x - 3, y: door.y - 7, width: 6, height: 14, class: "door" }, g);
  }

  // Cars on top.
  const traffic = el("g", { class: "traffic" }, svg);
  const perSource: Record<string, number> = {};
  const colours = portColours(scene);
  scene.cars.forEach((car, index) =>
    drawCar(traffic, car, lay, index, perSource, colours[car.port], onCarClick, selected),
  );

  // One badge per stopping point, on top of the cars, with a count when
  // several cars stop at the same place.
  const labels: Record<string, string> = { internet: "internet" };
  for (const b of scene.buildings) labels[b.id] = b.label;
  const carById = Object.fromEntries(scene.cars.map((c) => [c.id, c]));
  const marks = el("g", { class: "stop-marks" }, svg);
  for (const cluster of stopClusters(scene, lay)) {
    drawStopBadge(marks, cluster, carById, labels, selected, onStopClick);
  }
}

function drawStopBadge(
  parent: Element,
  cluster: StopCluster,
  carById: Record<string, Car>,
  labels: Record<string, string>,
  selected: string | null,
  onStopClick: (carIds: string[]) => void,
): void {
  const { x, y, carIds } = cluster;
  const g = el("g", { class: `stop-mark${selected && carIds.includes(selected) ? " selected" : ""}` }, parent);
  g.addEventListener("click", () => onStopClick(carIds));
  const lines = carIds.map((id) => {
    const car = carById[id];
    return `${labels[car.source] ?? car.source} → ${labels[car.destination] ?? car.destination}:${car.port} (${car.blocked?.gate})`;
  });
  title(g, `${carIds.length === 1 ? "1 car stopped here" : `${carIds.length} cars stopped here`}:\n${lines.join("\n")}`);

  el("circle", { cx: x, cy: y, r: 9 }, g);
  el("path", { d: `M${x - 4},${y - 4} L${x + 4},${y + 4} M${x + 4},${y - 4} L${x - 4},${y + 4}` }, g);
  if (carIds.length > 1) {
    el("circle", { cx: x + 11, cy: y - 10, r: 8, class: "stop-count" }, g);
    text(g, x + 11, y - 6.5, String(carIds.length), "stop-count-label");
  }
}

function drawCar(
  parent: Element,
  car: Car,
  lay: Layout,
  index: number,
  perSource: Record<string, number>,
  colour: string,
  onCarClick: (carId: string) => void,
  selected: string | null,
): void {
  const path = lay.paths[car.id];
  if (!path) return;

  // Fan cars from one building out a little so they don't sit on top of
  // each other. Purely cosmetic.
  const k = (perSource[car.source] = (perSource[car.source] ?? -1) + 1);
  const off = ((k % 7) - 3) * 3;
  const shifted = path.points.map((p, i) => (i === 0 ? p : { x: p.x + off, y: p.y + off }));
  const route = path.stopAt === null ? shifted : shifted.slice(0, path.stopAt + 1);

  const g = el("g", { class: `car${car.reachable ? "" : " blocked"}${car.id === selected ? " selected" : ""}` }, parent);
  g.addEventListener("click", () => onCarClick(car.id));
  title(g, `${car.source} → ${car.destination}:${car.port} — ${car.reachable ? "gets through" : "stopped at " + car.blocked?.gate}`);

  const d = pathD(route);
  el("path", { d, class: "car-trail", stroke: colour }, g);

  const body = el("circle", { r: 6, fill: colour, class: "car-body" }, g);
  const end = route[route.length - 1];
  const seconds = Math.max(1.5, pathLength(route) / 120);
  if (route.length > 1) {
    const anim = el(
      "animateMotion",
      {
        dur: `${seconds.toFixed(2)}s`,
        begin: `${(index * 0.12).toFixed(2)}s`,
        path: d,
        fill: "freeze",
        repeatCount: car.reachable ? "indefinite" : "1",
      },
      body,
    );
    anim.setAttribute("rotate", "0");
  } else {
    body.setAttribute("cx", String(end.x));
    body.setAttribute("cy", String(end.y));
  }
}

export function renderLegend(el: HTMLElement, scene: Scene): void {
  el.replaceChildren();
  const colours = portColours(scene);
  const ports = Object.keys(colours).map(Number).sort((a, b) => a - b);
  for (const port of ports) {
    const item = document.createElement("span");
    item.className = "legend-item";
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = colours[port];
    item.append(swatch, document.createTextNode(`port ${port}`));
    el.appendChild(item);
  }
  const stop = document.createElement("span");
  stop.className = "legend-item";
  stop.innerHTML = '<span class="swatch stop">✕</span>stopped here';
  el.appendChild(stop);
}
