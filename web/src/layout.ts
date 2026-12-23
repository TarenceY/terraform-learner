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
//
// Roads (all axis-aligned, so a trip is a run of straight legs):
//
//   - local:<vpc>   the main road itself, between the first and last
//                   junction. Two-way. Pair trips ride it.
//   - nat:<subnet>  one-way, in a lane ABOVE the main road: from the
//                   subnet's junction up into its lane, along to the NAT
//                   subnet's street, up through that subnet's fence gap to
//                   the NAT booth and back out, then along the lane to the
//                   VPC's left edge and down to the gateway. When the NAT's
//                   own subnet has no road out (its exit isn't two-way), the
//                   road ends at the booth.
//   - igw:<subnet>  two-way, in a lane BELOW the main road: from the
//                   subnet's junction down into its lane, along to the VPC's
//                   left edge and up to the gateway.
//
// NAT lanes sit above and internet-gateway lanes below so that a NAT road
// climbing into its NAT subnet's street never runs along that subnet's own
// road down to its lane. Every road leaves a subnet through its fence gap
// (the guard point). From a VPC's gateway, trips step left out of the VPC
// and climb to the internet.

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
  | "destBuilding"
  | "natBooth"
  | "bend"; // a corner on the way; never a stop

export type CarPath = { points: Point[]; roles: Role[]; stopAt: number | null };

// A one-way road's points run outward, the way trips may start.
export type Road = {
  id: string;
  kind: "local" | "igw" | "nat";
  direction: "two-way" | "one-way";
  points: Point[];
};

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
  roads: Road[];
  natBooths: Record<string, Point>; // keyed by NAT gateway id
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
  "Public IP address": "cityGate",
  "NAT subnet route": "natBooth",
  "NAT subnet NACL": "natBooth",
  "NACL (destination)": "destGuard",
  "Security group (destination)": "destDoor",
};

const MARGIN = 40;
const TOP = 96; // room for the internet above the cities
const CITY_PAD = 36; // inside a city, around its districts
const CITY_LABEL = 28;
const CITY_GAP = 90;
// The next VPC's gateway sits at least this much further along x + y than
// the previous VPC's front corner. The city view draws a point further
// along x + y lower on screen, so this keeps a VPC's gateway words (in a
// column to its gateway's left) below everything the VPC before it draws.
const GATE_CLEAR = 310;
const DISTRICT_W = 230;
const DISTRICT_GAP = 30;
const DISTRICT_LABEL = 54; // three lines: name, kind, CIDR
const DISTRICT_PAD = 16;
const STREET = 24; // the street down a district's right side
const BUILDING_H = 46;
const BUILDING_GAP = 90; // the city view needs this much so stacked servers' roofs, signs and stop marks clear each other
const ROAD_GAP = 40; // from the bottom of the districts to the main road
const LANE = 12; // between neighbouring road lanes
const LANE_CLEAR = 20; // from the outermost lane to a district or the city edge
const BOOTH_ROW = 30; // extra room at a district's foot when its city has a NAT booth
const NACL_ROW = 30; // extra room at a district's foot for a custom NACL's two-line label
const BOOTH_INSET = 20; // booth centre, left of the street's left kerb
const BOOTH_STEP = 36; // between booths in one district
export const GATE_STEP = 20; // a trip leaves a city gate this far left before climbing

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

  const roads: Road[] = [];
  const natBooths: Record<string, Point> = {};
  const roadOf: Record<string, Road> = {}; // a district's own exit road
  const gatewayDistrict: Record<string, string> = {};
  for (const g of scene.gateways) if (g.district !== null) gatewayDistrict[g.id] = g.district;
  const districtById = Object.fromEntries(scene.districts.map((d) => [d.id, d]));

  let x = MARGIN;
  let maxCityH = 0;
  let frontCorner: number | null = null; // x + y of the previous VPC's front corner
  for (const city of scene.cities) {
    const own = scene.districts.filter((d) => d.city === city.id);
    const ordered = [...own.filter((d) => d.public), ...own.filter((d) => !d.public)];
    const ownIds = new Set(ordered.map((d) => d.id));

    // NAT gateways placed in this city, and the roads it will carry.
    const booths = scene.gateways.filter((g) => g.district !== null && ownIds.has(g.district));
    const boothIds = new Set(booths.map((g) => g.id));
    const natRoads = ordered.filter(
      (d) => d.exit.kind === "outbound-only" && d.exit.via !== null && boothIds.has(d.exit.via),
    );
    const igwRoads = ordered.filter((d) => d.exit.kind === "two-way");

    const tallest = Math.max(1, ...ordered.map((d) => buildingsIn(d.id).length));
    const districtH =
      DISTRICT_LABEL +
      tallest * (BUILDING_H + BUILDING_GAP) -
      BUILDING_GAP +
      DISTRICT_PAD +
      (ordered.some((d) => d.guard !== null) ? NACL_ROW : 0) +
      (booths.length > 0 ? BOOTH_ROW : 0);
    const n = Math.max(1, ordered.length);
    const cityW = CITY_PAD * 2 + n * DISTRICT_W + (n - 1) * DISTRICT_GAP;
    const districtsTop = TOP + CITY_LABEL + CITY_PAD;
    const roadGap = Math.max(ROAD_GAP, natRoads.length * LANE + LANE_CLEAR);
    const roadY = districtsTop + districtH + roadGap;
    const cityH = roadY - TOP + Math.max(CITY_PAD, igwRoads.length * LANE + LANE_CLEAR);

    if (frontCorner !== null) x = Math.max(x, frontCorner + GATE_CLEAR - roadY);
    cities.push({ id: city.id, x, y: TOP, w: cityW, h: cityH });
    frontCorner = x + cityW + TOP + cityH;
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

      // Booths stand in the row at the district's foot, just left of the
      // street, below every building.
      booths
        .filter((g) => g.district === d.id)
        .forEach((g, k) => {
          natBooths[g.id] = {
            x: Math.max(dx + DISTRICT_PAD + 10, streetX - STREET / 2 - BOOTH_INSET - k * BOOTH_STEP),
            y: districtsTop + districtH - BOOTH_ROW / 2,
          };
        });
    });

    const gate = cityGates[city.id];
    if (ordered.length > 0) {
      const first = junctions[ordered[0].id];
      const last = junctions[ordered[ordered.length - 1].id];
      roads.push({ id: `local:${city.id}`, kind: "local", direction: "two-way", points: [first, last] });
    }
    // Lanes are numbered from the main road outward, in district order.
    igwRoads.forEach((d, k) => {
      const j = junctions[d.id];
      const laneY = roadY + (k + 1) * LANE;
      const road: Road = {
        id: `igw:${d.id}`,
        kind: "igw",
        direction: "two-way",
        points: dedupe([j, { x: j.x, y: laneY }, { x: gate.x, y: laneY }, gate]),
      };
      roads.push(road);
      roadOf[d.id] = road;
    });
    natRoads.forEach((d, k) => {
      const j = junctions[d.id];
      const booth = natBooths[d.exit.via as string];
      const boothDistrict = gatewayDistrict[d.exit.via as string];
      const gap = guards[boothDistrict];
      const laneY = roadY - (k + 1) * LANE;
      const toBooth = [j, { x: j.x, y: laneY }, { x: gap.x, y: laneY }, gap, { x: gap.x, y: booth.y }, booth];
      // On from the booth to the gateway only when the engine found the
      // booth's own subnet a road out to an internet gateway (its exit,
      // worked out by the same checks as "NAT subnet route").
      const onward = districtById[boothDistrict]?.exit.kind === "two-way";
      const road: Road = {
        id: `nat:${d.id}`,
        kind: "nat",
        direction: "one-way",
        points: dedupe(
          onward
            ? [...toBooth, { x: gap.x, y: booth.y }, gap, { x: gap.x, y: laneY }, { x: gate.x, y: laneY }, gate]
            : toBooth,
        ),
      };
      roads.push(road);
      roadOf[d.id] = road;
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
  const boothSet = new Set(Object.values(natBooths).map((p) => `${p.x},${p.y}`));
  const paths: Record<string, CarPath> = {};
  for (const car of scene.cars) {
    const srcDistrict = districtOf[car.source];
    const srcGuard = guards[srcDistrict] ?? origin;
    const srcDoor = doors[car.source] ?? origin;
    const start: [Point, Role][] = [
      [centres[car.source] ?? origin, "building"],
      [srcDoor, "door"],
      [{ x: srcGuard.x, y: srcDoor.y }, "bend"], // round the corner into the street
      [srcGuard, "guard"],
      [junctions[srcDistrict] ?? origin, "junction"],
    ];

    let legs: [Point, Role][];
    if (car.destination === "internet") {
      const gate = cityGates[cityOf[srcDistrict]] ?? origin;
      const road = roadOf[srcDistrict];
      // The car's own exit road, past its junction; with no road out, the
      // main road straight to the gate (the engine stops it at the junction).
      const along: [Point, Role][] = road
        ? road.points.slice(1).map((p, i, all): [Point, Role] => {
            if (road.kind === "nat" && boothSet.has(`${p.x},${p.y}`)) return [p, "natBooth"];
            return [p, i === all.length - 1 ? "cityGate" : "bend"];
          })
        : [[gate, "cityGate"]];
      // A NAT road that ends at its booth has no way on: the trip's path
      // ends there too (the engine stops it at "NAT subnet route").
      const onward = along[along.length - 1][1] === "cityGate";
      legs = onward
        ? [
            ...start,
            ...along,
            [{ x: gate.x - GATE_STEP, y: gate.y }, "bend"],
            [{ x: gate.x - GATE_STEP, y: internet.y }, "bend"],
            [internet, "internet"],
          ]
        : [...start, ...along];
    } else {
      const dstDistrict = districtOf[car.destination];
      const dstGuard = guards[dstDistrict] ?? origin;
      const dstDoor = doors[car.destination] ?? origin;
      legs = [
        ...start,
        [junctions[dstDistrict] ?? origin, "destJunction"],
        [dstGuard, "destGuard"],
        [{ x: dstGuard.x, y: dstDoor.y }, "bend"],
        [dstDoor, "destDoor"],
        [centres[car.destination] ?? origin, "destBuilding"],
      ];
    }
    legs = squareUp(legs);
    const points = legs.map(([p]) => p);
    const roles = legs.map(([, r]) => r);

    let stopAt: number | null = null;
    if (car.blocked) {
      const want = GATE_STOP[car.blocked.gate];
      let at = roles.indexOf(want);
      // A NAT exit whose gateway has no subnet has no booth: stop at the gate.
      if (at < 0 && want === "natBooth") at = roles.indexOf("cityGate");
      stopAt = at >= 0 ? at : 0;
    }
    paths[car.id] = { points, roles, stopAt };
  }

  return {
    width,
    height,
    cities,
    districts,
    buildings,
    cityGates,
    guards,
    doors,
    internet,
    roads,
    natBooths,
    paths,
  };
}

function dedupe(points: Point[]): Point[] {
  return points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
}

// Drop bends that land on the point before them, and add a bend (across,
// then along) wherever two points share neither x nor y, e.g. between
// cities whose main roads sit at different heights.
function squareUp(legs: [Point, Role][]): [Point, Role][] {
  const out: [Point, Role][] = [];
  for (const leg of legs) {
    const prev = out[out.length - 1];
    if (prev) {
      const [a] = prev;
      const [b, role] = leg;
      if (role === "bend" && a.x === b.x && a.y === b.y) continue;
      if (a.x !== b.x && a.y !== b.y) out.push([{ x: b.x, y: a.y }, "bend"]);
    }
    out.push(leg);
  }
  return out;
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
