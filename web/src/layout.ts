// Pure geometry: where every VPC, subnet, server, ticket gate and zone
// barrier sits on the map, and the waypoints each trip passes. No drawing,
// no DOM, no verdicts: a stopped trip's stop point comes from the check the
// engine named. (Identifiers keep the scene JSON's names: a "city" is a VPC,
// a "district" a subnet, a "building" a server, a "door" its security group
// and a "guard" its subnet's network ACL.)
//
// The map, top-down:
//
//   internet (top)
//      |
//   [gateway]=============== main line ===============
//   | subnet (public) | subnet | subnet |   <- zone barrier where each
//   |  server -> gate |  ...                  subnet meets the main line
//
// VPCs sit side by side. In a VPC, public subnets come first (nearest the
// gateway on the left edge), then the rest, in scene order. Servers stack
// inside their subnet; each subnet has a branch line down its right side
// that leads to its zone barrier and on to the main line.

import type { Scene } from "./types.js";

export type Point = { x: number; y: number };
export type Rect = { id: string; x: number; y: number; w: number; h: number };

export type Role =
  | "building"
  | "door"
  | "guard"
  | "junction"
  | "cityGate"
  | "internet"
  | "destJunction"
  | "destGuard"
  | "destDoor"
  | "destBuilding";

export type CarPath = { points: Point[]; roles: Role[]; stopAt: number | null };

export type Layout = {
  width: number;
  height: number;
  cities: Rect[];
  districts: Rect[];
  buildings: Rect[];
  cityGates: Record<string, Point>;
  guards: Record<string, Point>;
  doors: Record<string, Point>; // keyed by building id
  internet: Point;
  paths: Record<string, CarPath>;
};

// Where a car blocked at each gate halts.
export const GATE_STOP: Record<string, Role> = {
  Subnet: "building",
  "Security group": "door",
  NACL: "guard",
  "Route table": "junction",
  "Default route": "junction",
  "Destination subnet": "junction",
  "Same VPC": "junction",
  Gateway: "cityGate",
  "NAT subnet route": "cityGate", // Task 4 gives these their own stops
  "NAT subnet NACL": "cityGate",
  "NACL (destination)": "destGuard",
  "Security group (destination)": "destDoor",
};

const MARGIN = 40;
const TOP = 96; // room for the internet above the cities
const CITY_PAD = 36; // inside a city, around its districts
const CITY_LABEL = 28;
const CITY_GAP = 90;
const DISTRICT_W = 230;
const DISTRICT_GAP = 30;
const DISTRICT_LABEL = 40;
const DISTRICT_PAD = 16;
const STREET = 24; // the street down a district's right side
const BUILDING_H = 46;
const BUILDING_GAP = 14;
const ROAD_GAP = 40; // from the bottom of the districts to the main road

const INTERNET_ROLES: Role[] = ["building", "door", "guard", "junction", "cityGate", "internet"];
const PAIR_ROLES: Role[] = [
  "building",
  "door",
  "guard",
  "junction",
  "destJunction",
  "destGuard",
  "destDoor",
  "destBuilding",
];

export function layout(scene: Scene): Layout {
  const cities: Rect[] = [];
  const districts: Rect[] = [];
  const buildings: Rect[] = [];
  const cityGates: Record<string, Point> = {};
  const guards: Record<string, Point> = {};
  const doors: Record<string, Point> = {};
  const junctions: Record<string, Point> = {}; // keyed by district id
  const centres: Record<string, Point> = {}; // building centres

  const buildingsIn = (districtId: string) => scene.buildings.filter((b) => b.district === districtId);

  let x = MARGIN;
  let maxCityH = 0;
  for (const city of scene.cities) {
    const own = scene.districts.filter((d) => d.city === city.id);
    const ordered = [...own.filter((d) => d.public), ...own.filter((d) => !d.public)];

    const tallest = Math.max(1, ...ordered.map((d) => buildingsIn(d.id).length));
    const districtH = DISTRICT_LABEL + tallest * (BUILDING_H + BUILDING_GAP) - BUILDING_GAP + DISTRICT_PAD;
    const n = Math.max(1, ordered.length);
    const cityW = CITY_PAD * 2 + n * DISTRICT_W + (n - 1) * DISTRICT_GAP;
    const districtsTop = TOP + CITY_LABEL + CITY_PAD;
    const roadY = districtsTop + districtH + ROAD_GAP;
    const cityH = roadY - TOP + CITY_PAD;

    cities.push({ id: city.id, x, y: TOP, w: cityW, h: cityH });
    cityGates[city.id] = { x, y: roadY };
    maxCityH = Math.max(maxCityH, cityH);

    ordered.forEach((d, j) => {
      const dx = x + CITY_PAD + j * (DISTRICT_W + DISTRICT_GAP);
      districts.push({ id: d.id, x: dx, y: districtsTop, w: DISTRICT_W, h: districtH });
      const streetX = dx + DISTRICT_W - STREET / 2;
      guards[d.id] = { x: streetX, y: districtsTop + districtH };
      junctions[d.id] = { x: streetX, y: roadY };

      buildingsIn(d.id).forEach((b, k) => {
        const rect = {
          id: b.id,
          x: dx + DISTRICT_PAD,
          y: districtsTop + DISTRICT_LABEL + k * (BUILDING_H + BUILDING_GAP),
          w: DISTRICT_W - DISTRICT_PAD - STREET - 8,
          h: BUILDING_H,
        };
        buildings.push(rect);
        centres[b.id] = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
        doors[b.id] = { x: rect.x + rect.w, y: rect.y + rect.h / 2 };
      });
    });

    x += cityW + CITY_GAP;
  }

  const width = Math.max(x - CITY_GAP + MARGIN, 400);
  const height = TOP + maxCityH + MARGIN;
  const internet: Point = { x: MARGIN + 30, y: 50 };

  const districtOf: Record<string, string> = {};
  for (const b of scene.buildings) districtOf[b.id] = b.district;
  const cityOf: Record<string, string> = {};
  for (const d of scene.districts) cityOf[d.id] = d.city;

  const origin: Point = { x: 0, y: 0 };
  const paths: Record<string, CarPath> = {};
  for (const car of scene.cars) {
    const srcDistrict = districtOf[car.source];
    const start = [
      centres[car.source] ?? origin,
      doors[car.source] ?? origin,
      guards[srcDistrict] ?? origin,
      junctions[srcDistrict] ?? origin,
    ];

    let points: Point[];
    let roles: Role[];
    if (car.destination === "internet") {
      roles = INTERNET_ROLES;
      points = [...start, cityGates[cityOf[srcDistrict]] ?? origin, internet];
    } else {
      const dstDistrict = districtOf[car.destination];
      roles = PAIR_ROLES;
      points = [
        ...start,
        junctions[dstDistrict] ?? origin,
        guards[dstDistrict] ?? origin,
        doors[car.destination] ?? origin,
        centres[car.destination] ?? origin,
      ];
    }

    let stopAt: number | null = null;
    if (car.blocked) {
      const at = roles.indexOf(GATE_STOP[car.blocked.gate]);
      stopAt = at >= 0 ? at : 0;
    }
    paths[car.id] = { points, roles, stopAt };
  }

  return { width, height, cities, districts, buildings, cityGates, guards, doors, internet, paths };
}

export type StopCluster = { x: number; y: number; carIds: string[] };

// Stopped cars that halt at the same waypoint, grouped so the map can draw
// one badge with a count instead of a pile of overlapping ✕ marks.
export function stopClusters(scene: Scene, lay: Layout): StopCluster[] {
  const byPoint = new Map<string, StopCluster>();
  for (const car of scene.cars) {
    const path = lay.paths[car.id];
    if (!path || path.stopAt === null) continue;
    const p = path.points[path.stopAt];
    const key = `${p.x},${p.y}`;
    const cluster = byPoint.get(key) ?? { x: p.x, y: p.y, carIds: [] };
    cluster.carIds.push(car.id);
    byPoint.set(key, cluster);
  }
  return [...byPoint.values()];
}

export type Route = { reached: Point[]; rest: Point[]; stopped: boolean };

// One trip's route for the map: the part it rode (up to and including the
// stop) and the part it never reached (starting at the stop point).
export function routeFor(lay: Layout, carId: string): Route | null {
  const path = lay.paths[carId];
  if (!path) return null;
  if (path.stopAt === null) return { reached: [...path.points], rest: [], stopped: false };
  return {
    reached: path.points.slice(0, path.stopAt + 1),
    rest: path.points.slice(path.stopAt),
    stopped: true,
  };
}
