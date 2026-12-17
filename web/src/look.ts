// How the map's pieces look, shared by both views (plain and city). Pure:
// no DOM, no geometry beyond the ground plan, no verdicts. A fence looks as
// strong as its network ACL's rules, a light says what a server's security
// groups let through, and chevrons show which way a road runs.

import type { Point, Road, Role } from "./layout.js";
import type { District, GuardRules, Light } from "./types.js";

// Text is never drawn smaller than this many screen pixels.
export const MIN_FONT_PX = 11;

// A low picket fence lets everything through both ways: the VPC's default
// network ACL, or one whose rules allow all. Anything else is a metal fence
// with a guard post.
export function fenceStyle(district: District, guards: GuardRules[]): "picket" | "metal" {
  if (district.guard === null) return "picket";
  const rules = guards.find((g) => g.id === district.guard);
  return rules?.allows_all ? "picket" : "metal";
}

// Always a colour and a symbol, so a light never relies on colour alone.
export const LIGHT: Record<Light, { colour: string; symbol: string; words: string }> = {
  anything: { colour: "#22c55e", symbol: "✓", words: "anything" },
  some: { colour: "#f59e0b", symbol: "~", words: "some" },
  nothing: { colour: "#ef4444", symbol: "✕", words: "nothing" },
};

export const ROAD_LABEL: Record<Road["kind"], string> = {
  local: "local route · two-way inside the VPC",
  igw: "0.0.0.0/0 → internet gateway · two-way",
  nat: "0.0.0.0/0 → NAT gateway · one-way out",
};

export type Chevron = { at: Point; dir: Point; lane: -1 | 0 | 1 };

// Direction marks every `spacing` along the road, centred on it, none closer
// than spacing/2 to either end. Each points along its own leg (a unit
// vector). A two-way road gets a pair at each mark: lane -1 pointing back,
// lane +1 forward; a one-way road gets one, lane 0, pointing forward.
export function chevrons(road: Road, spacing: number): Chevron[] {
  const legs: { from: Point; dir: Point; start: number; len: number }[] = [];
  let total = 0;
  road.points.forEach((p, i) => {
    if (i === 0) return;
    const from = road.points[i - 1];
    const len = Math.hypot(p.x - from.x, p.y - from.y);
    if (len === 0) return;
    legs.push({ from, dir: { x: (p.x - from.x) / len, y: (p.y - from.y) / len }, start: total, len });
    total += len;
  });
  if (spacing <= 0 || total < spacing) return [];

  const count = Math.floor((total - spacing) / spacing) + 1;
  const first = (total - (count - 1) * spacing) / 2;
  const out: Chevron[] = [];
  for (let k = 0; k < count; k++) {
    const s = first + k * spacing;
    const leg = legs.find((l) => s <= l.start + l.len) ?? legs[legs.length - 1];
    const t = s - leg.start;
    const at = { x: leg.from.x + leg.dir.x * t, y: leg.from.y + leg.dir.y * t };
    if (road.direction === "one-way") {
      out.push({ at, dir: leg.dir, lane: 0 });
    } else {
      out.push({ at, dir: { x: -leg.dir.x || 0, y: -leg.dir.y || 0 }, lane: -1 });
      out.push({ at, dir: leg.dir, lane: 1 });
    }
  }
  return out;
}

// A server's turnstile, centred on its door: two lights side by side.
export const LIGHT_R = 7.5; // big enough for an 11px symbol
export const TURNSTILE = { halfW: 2 * LIGHT_R + 4, halfH: LIGHT_R + 3 };

// The largest stop mark drawn at a point (a stopped trip's big ✕).
export const STOP_MARK_R = 13;

// Where a stop mark or station dot is drawn for a route point. Trips still
// pass through the door itself; a mark there goes just above the turnstile
// so its lights stay in view (and clickable). Anything else sits on its point.
export function markAt(role: Role, at: Point): Point {
  if (role === "door" || role === "destDoor") return { x: at.x, y: at.y - TURNSTILE.halfH - STOP_MARK_R - 2 };
  return at;
}
