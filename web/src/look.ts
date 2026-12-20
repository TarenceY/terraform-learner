// How the map's pieces look, shared by both views (plain and city). Pure
// apart from actionable(), which wires a drawn piece up for clicks and keys:
// no geometry beyond the ground plan, no verdicts. A fence looks as
// strong as its network ACL's rules, a light says what a server's security
// groups let through, and chevrons show which way a road runs.

import type { Point, Road, Role } from "./layout.js";
import type { Building, Car, District, GuardRules, Light, Scene } from "./types.js";

// Text is never drawn smaller than this many screen pixels.
export const MIN_FONT_PX = 11;

// A low picket fence lets everything through both ways: the VPC's default
// network ACL, or one whose rules allow all. Anything else is a metal fence
// with a guard.
export function fenceStyle(district: District, guards: GuardRules[]): "picket" | "metal" {
  if (district.guard === null) return "picket";
  const rules = guards.find((g) => g.id === district.guard);
  return rules?.allows_all ? "picket" : "metal";
}

// The label a fence carries in both views: its network ACL's address, then
// the analogy word ("fence" for a metal fence with a guard, "low fence" for
// a picket one). Only a custom network ACL has an address to show.
export function fenceAnalogy(district: District, guards: GuardRules[]): { aws: string; analogy: string } | null {
  if (district.guard === null) return null;
  return { aws: district.guard, analogy: fenceAnalogyWord(district, guards) };
}

function fenceAnalogyWord(district: District, guards: GuardRules[]): string {
  return fenceStyle(district, guards) === "metal" ? "fence" : "low fence";
}

// The plain view's NACL label, fitted to maxPx on two lines: the address on
// line one and the analogy word (smaller) on line two; or, when the address
// is too long, its type on line one and its name, then the analogy word, on
// line two, the name cut short with "…" if even that won't fit. Widths
// are estimated at 0.6em a character (12px AWS words, 11px analogy words).
export type LabelLine = { aws: string; analogy: string | null };
const AWS_CHAR = 12 * 0.6;
const ANALOGY_CHAR = 11 * 0.6;
const SEP = " ()"; // the brackets round the analogy word: three characters

export function fenceLabelLines(aws: string, analogy: string, maxPx: number): LabelLine[] {
  if (aws.length * AWS_CHAR <= maxPx) return [{ aws, analogy: null }, { aws: "", analogy }];
  const dot = aws.indexOf(".") + 1;
  const head = aws.slice(0, dot);
  let name = aws.slice(dot);
  const room = Math.floor((maxPx - (SEP.length + analogy.length) * ANALOGY_CHAR) / AWS_CHAR);
  if (name.length > room) name = name.slice(0, Math.max(1, room - 1)) + "…";
  return [{ aws: head, analogy: null }, { aws: name, analogy }];
}

// Always a colour and a symbol, so a light never relies on colour alone.
// `colour` paints the lamp; `text` is the light variant for words on the dark map (4.5:1).
export const LIGHT: Record<Light, { colour: string; text: string; symbol: string; words: string }> = {
  anything: { colour: "#22c55e", text: "#5EE08A", symbol: "✓", words: "anything" },
  some: { colour: "#f59e0b", text: "#FBBF24", symbol: "~", words: "some" },
  nothing: { colour: "#ef4444", text: "#F38B8B", symbol: "✕", words: "nothing" },
};

export const ROAD_LABEL: Record<Road["kind"], string> = {
  local: "Local route · two-way inside the VPC",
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

// The chevrons a road shows. A NAT road runs into its booth and back out
// the same way; marks there would point both ways at once, so that stretch
// has none.
export function roadChevrons(road: Road, spacing: number): Chevron[] {
  const back = retraced(road.points);
  return chevrons(road, spacing).filter((c) => !back.some(([a, b]) => onLeg(c.at, a, b)));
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

// The words both views show for a server's turnstile (its security
// groups) and a subnet's fence (its network ACL): one source, so the two
// views can never describe the same gate differently.
export function turnstileTitle(b: Building): string {
  const inn = LIGHT[b.gate.inbound];
  const out = LIGHT[b.gate.outbound];
  const groups = b.gate.groups.flatMap((grp) => [
    `${grp.label} (${grp.id})`,
    `  in: ${grp.rules_in.join("; ") || "nothing"}`,
    `  out: ${grp.rules_out.join("; ") || "nothing"}`,
  ]);
  return [
    `Security groups (turnstile) of ${b.label}`,
    `In: ${inn.symbol} ${inn.words} · Out: ${out.symbol} ${out.words}`,
    ...(groups.length ? groups : ["No security group, so nothing gets in or out"]),
  ].join("\n");
}

export function turnstileAria(b: Building): string {
  return `Security groups of ${b.label}: in ${LIGHT[b.gate.inbound].words}, out ${LIGHT[b.gate.outbound].words}`;
}

export function fenceTitle(d: District, guards: GuardRules[]): string {
  const metal = fenceStyle(d, guards) === "metal";
  const rules = d.guard ? guards.find((r) => r.id === d.guard) : undefined;
  const what = d.guard
    ? `Network ACL (${fenceAnalogyWord(d, guards)}) ${d.guard}: ${metal ? "a guard checks its rules" : "lets everything through, both ways"}`
    : "Default network ACL (low fence): lets everything through, both ways";
  const lines = rules ? [`In:`, ...rules.rules_in.map((r) => `  ${r}`), `Out:`, ...rules.rules_out.map((r) => `  ${r}`)] : [];
  return [what, ...lines].join("\n");
}

export function fenceAria(d: District): string {
  return `Network ACL of ${d.label}`;
}

// Click, Enter and Space all do the same thing, so the map works by keyboard.
export function actionable(g: SVGGElement, label: string, action: () => void): void {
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

// How a picked trip ends on the map, from the engine's verdict and the gate
// it named: arrives (green trail, ✓), stopped at a server's security groups
// (that turnstile turns red), stopped at a subnet's network ACL (that fence
// and fence turn red), or stopped somewhere with no light or fence (a
// route table, a gateway), which keeps just the ✕.
export type TripEnd =
  | { kind: "arrives" }
  | { kind: "turnstile"; buildingId: string }
  | { kind: "fence"; districtId: string }
  | { kind: "stopped" };

export function tripEnd(car: Car, scene: Scene): TripEnd {
  if (!car.blocked) return { kind: "arrives" };
  const subnetOf = (serverId: string) => scene.buildings.find((b) => b.id === serverId)?.district ?? null;
  const fence = (districtId: string | null | undefined): TripEnd =>
    districtId ? { kind: "fence", districtId } : { kind: "stopped" };
  switch (car.blocked.gate) {
    case "Security group":
      return { kind: "turnstile", buildingId: car.source };
    case "Security group (destination)":
      return { kind: "turnstile", buildingId: car.destination };
    case "NACL":
      return fence(subnetOf(car.source));
    case "NACL (destination)":
      return fence(subnetOf(car.destination));
    case "NAT subnet NACL": {
      const via = scene.districts.find((d) => d.id === subnetOf(car.source))?.exit.via;
      return fence(scene.gateways.find((g) => g.id === via)?.district);
    }
    default:
      return { kind: "stopped" };
  }
}

// Marks the turnstile or fence a picked trip stopped at, so it draws red.
// The renderers tag each turnstile and fence with data-building or
// data-district.
export function markTripEnd(svg: SVGSVGElement, end: TripEnd): void {
  const selector =
    end.kind === "turnstile" ? `.turnstile[data-building="${CSS.escape(end.buildingId)}"]`
    : end.kind === "fence" ? `.fence[data-district="${CSS.escape(end.districtId)}"]`
    : null;
  if (selector) svg.querySelectorAll(selector).forEach((g) => g.classList.add("trip-stop"));
}
