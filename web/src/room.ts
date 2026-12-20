// The room inside a server, as a pure model: the wall titles, one plaque per
// security group rule, which plaque is lit, and the "missing" slot. Every
// verdict and the matching rule come from the engine's scene; this only lays
// them out. The drawing lives elsewhere.
//
// Room-ground coordinates: the In wall runs down the left edge (x = 0, y grows
// toward the viewer); the Out wall runs along the back (y = 0, x grows toward
// the right). Each wall's door is at its front (high) end. A wall's slots sit
// PLAQUE_PITCH apart: a header per group, then one slot per rule, and one
// slot is kept free after the last for the missing-rule slot.

import type { Building, Car, Check, GroupRules, Scene } from "./types.js";
import type { Point } from "./layout.js";
import { named } from "./words.js";

/** Room units between plaques along a wall. */
export const PLAQUE_PITCH = 26;

const MIN_WALL = 260;
const DOOR_CLEAR = 60; // wall past the last slot, holding the door
const DOOR_FROM_END = 30;
const OUTSIDE = 40; // how far outside the door an inbound path starts

export type Plaque = { groupId: string; text: string; lit: boolean; at: Point };

export type Wall = {
  dir: "in" | "out";
  title: string;
  groups: { id: string; label: string; at: Point }[];
  plaques: Plaque[];
  empty: string | null;
  /** Where the dashed missing-rule slot goes: the slot after the last plaque,
   * strictly before the door. Set whether or not there is a story. */
  slot: Point;
  door: Point;
};

export type RoomStory = {
  door: "in" | "out";
  outcome: "through" | "stopped";
  missing: string | null;
  noGroup: boolean;
  path: Point[];
} | null;

export type RoomModel = {
  building: Building;
  size: { w: number; d: number };
  walls: { in: Wall; out: Wall };
  story: RoomStory;
  noGroupText: string | null;
};

const SG_GATE = { out: "Security group", in: "Security group (destination)" } as const;

function wallLength(slots: number): number {
  return Math.max(MIN_WALL, PLAQUE_PITCH * (slots + 2) + DOOR_CLEAR);
}

function slotsFor(groups: GroupRules[], dir: "in" | "out"): number {
  return groups.reduce((n, g) => n + 1 + (dir === "in" ? g.rules_in : g.rules_out).length, 0);
}

function buildWall(building: Building, dir: "in" | "out", length: number, passing: Check | null): Wall {
  const at = (k: number): Point => {
    const along = PLAQUE_PITCH * (1 + k);
    return dir === "in" ? { x: 0, y: along } : { x: along, y: 0 };
  };
  const groups: Wall["groups"] = [];
  const plaques: Plaque[] = [];
  let slot = 0;
  for (const g of building.gate.groups) {
    groups.push({ id: g.id, label: g.label, at: at(slot++) });
    for (const text of dir === "in" ? g.rules_in : g.rules_out) {
      // Lit only when the engine named this exact line in this exact group.
      const lit = passing !== null && passing.rule !== null && passing.subject === g.id && passing.rule === text;
      plaques.push({ groupId: g.id, text, lit, at: at(slot++) });
    }
  }
  const door: Point = dir === "in" ? { x: 0, y: length - DOOR_FROM_END } : { x: length - DOOR_FROM_END, y: 0 };
  const bare = building.gate.groups.length === 0; // noGroupText speaks for it
  return {
    dir,
    title: `${named("securityGroup")}: ${dir === "in" ? "In" : "Out"}`,
    groups,
    plaques,
    slot: at(slot),
    empty: bare || plaques.length > 0 ? null : dir === "in" ? "No inbound rules" : "No outbound rules",
    door,
  };
}

function dedupe(path: Point[]): Point[] {
  return path.filter((p, i) => i === 0 || p.x !== path[i - 1].x || p.y !== path[i - 1].y);
}

export function roomModel(scene: Scene, buildingId: string, car: Car | null): RoomModel {
  const building = scene.buildings.find((b) => b.id === buildingId);
  if (!building) throw new Error(`no building ${buildingId}`);

  // Which side of the trip this server is, and the engine's check for it.
  const dir: "in" | "out" | null =
    car === null ? null : buildingId === car.source ? "out" : buildingId === car.destination ? "in" : null;
  const sgChecks = car && dir ? car.checks.filter((k) => k.gate === SG_GATE[dir]) : [];
  const passing = sgChecks.find((k) => k.passed) ?? null;
  const failing = sgChecks.find((k) => !k.passed) ?? null;

  const groups = building.gate.groups;
  const w = wallLength(slotsFor(groups, "out"));
  const d = wallLength(slotsFor(groups, "in"));
  const walls = {
    in: buildWall(building, "in", d, dir === "in" ? passing : null),
    out: buildWall(building, "out", w, dir === "out" ? passing : null),
  };

  const noGroup = groups.length === 0;
  const noGroupText = noGroup
    ? building.doors.length === 0
      ? "No security group attached"
      : `${building.doors[0]} isn't in this plan`
    : null;

  // A trip that never reached this server's security group has no story here.
  let story: RoomStory = null;
  if (car && dir && (passing || failing)) {
    const outcome = passing ? "through" : "stopped";
    const peerId = dir === "out" ? car.destination : car.source;
    const peer = scene.buildings.find((b) => b.id === peerId)?.label ?? "the internet";
    const missing =
      outcome === "through"
        ? null
        : noGroup
          ? "Missing: a security group"
          : dir === "out"
            ? `Missing: ${car.protocol} ${car.port} → ${peer}`
            : `Missing: ${car.protocol} ${car.port} from ${peer}`;

    const server = { x: w / 2, y: d / 2 };
    const door = walls[dir].door;
    let path: Point[];
    if (dir === "out") {
      path = [server, { x: door.x, y: server.y }, door];
    } else {
      const start = { x: -OUTSIDE, y: door.y };
      path = outcome === "stopped" ? [start, door] : [start, door, { x: server.x, y: door.y }, server];
    }
    story = { door: dir, outcome, missing, noGroup, path: dedupe(path) };
  }

  return { building, size: { w, d }, walls, story, noGroupText };
}
