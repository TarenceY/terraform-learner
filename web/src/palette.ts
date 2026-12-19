// Every colour the map paints from TypeScript, in one place. The AWS anchors:
// VPC purple edge, public subnets green, private subnets blue, EC2 orange,
// all on a dark night ground with light labels on a dark halo. The
// stylesheet paints the rest (grid, text); the contrast test reads SURFACES,
// so the CSS and the TS agree on what labels sit on.

export type Faces = { top: string; left: string; right: string; edge?: string };

export const VPC_FLOOR: Faces = { top: "#151A33", left: "#0F1226", right: "#1B2142", edge: "#8B7BE0" };
export const PUBLIC_TOP: Faces = { top: "#16240A", left: "#101B07", right: "#1D3010", edge: "#6E9F2A" };
export const PRIVATE_TOP: Faces = { top: "#0A2433", left: "#081C28", right: "#0E2E42", edge: "#2D8FC0" };
export const WALLS: Faces = { top: "#95A0B3", left: "#5A667A", right: "#7F8BA0" };
export const EC2_ROOF: Faces = { top: "#D9651C", left: "#8F4513", right: "#B3561A" };
export const NAT_BOOTH: Faces = { top: "#F2994A", left: "#9A4A12", right: "#C2601A" };
export const TOWN_GATE: Faces = { top: "#A99CF0", left: "#5E4FB8", right: "#8B7BE0" };
export const CLOSED_WALL: Faces = { top: "#8793A8", left: "#3E485A", right: "#566175" };
// Slate at rest; it turns red (CSS, .fence.trip-stop) only when the picked trip
// stops at this NACL. 3D: a light cap on darker sides. 2D (CSS): a dark fill with
// a light outline. Either way it stands apart from the metal fence beside it.
export const GUARD_POST: Faces = { top: "#B4BECE", left: "#3E485A", right: "#566175" };
export const GUARD_CAP: Faces = { top: "#566175", left: "#2E3747", right: "#3E485A" };
export const TRAIN: Faces = { top: "#7DB4F5", left: "#1E4FA8", right: "#2F6FD6" };
// The server room's floor (servers sit in subnets, so the private blue) and walls.
export const ROOM_FLOOR: Faces = { top: "#0D2B3D", left: "#0A2230", right: "#10364C" };
export const ROOM_WALL = { in: "#2A3344", out: "#364156" };

export const MAP_GROUND = "#0C1220";
// What labels and trails sit on.
export const SURFACES: Record<string, string> = {
  ground: MAP_GROUND,
  vpc: VPC_FLOOR.top,
  public: PUBLIC_TOP.top,
  private: PRIVATE_TOP.top,
};

// "Arrived" green, the stop red, and the internet globe.
export const ARRIVED = "#3FBF6E";
export const STOPPED = "#E06A6A";
export const GLOBE = "#1BB5CC";
