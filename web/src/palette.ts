// Every colour the map paints from TypeScript, in one place. The AWS anchors:
// VPC purple edge, public subnets green, private subnets blue, EC2 orange.
// The stylesheet paints the rest (ground, grid, text); the contrast test
// reads SURFACES, so the CSS and the TS agree on what labels sit on.

export type Faces = { top: string; left: string; right: string; edge?: string };

export const VPC_FLOOR: Faces = { top: "#f5f0ff", left: "#c9b3ff", right: "#ddd0ff", edge: "#8c4fff" };
// The edge is the AWS green (#7aa116) darkened to 3:1 on its own fill.
export const PUBLIC_TOP: Faces = { top: "#eef6e2", left: "#6e9a14", right: "#8db83a", edge: "#5b7d10" };
export const PRIVATE_TOP: Faces = { top: "#e5f1fa", left: "#147eba", right: "#3d98cf", edge: "#147eba" };
export const WALLS: Faces = { top: "#ffffff", left: "#d0d5dd", right: "#e4e7ec" };
export const EC2_ROOF: Faces = { top: "#ed7100", left: "#a34e00", right: "#c75f00" };
export const NAT_BOOTH: Faces = { top: "#fdba74", left: "#c2410c", right: "#ea580c" };
export const TOWN_GATE: Faces = { top: "#c4b5fd", left: "#6d28d9", right: "#8b5cf6" };
export const CLOSED_WALL: Faces = { top: "#cbd5e1", left: "#64748b", right: "#94a3b8" };
// Neutral slate at rest, like the plain view's grey post; it turns red
// (CSS, .fence.trip-stop) only when the picked trip stops at this NACL.
export const GUARD_POST: Faces = { top: "#cbd5e1", left: "#64748b", right: "#94a3b8" };
export const GUARD_CAP: Faces = { top: "#94a3b8", left: "#475569", right: "#64748b" };
export const TRAIN: Faces = { top: "#93c5fd", left: "#1d4ed8", right: "#2563eb" };

export const MAP_GROUND = "#f8fafc";
// What labels and trails sit on.
export const SURFACES: Record<string, string> = {
  ground: MAP_GROUND,
  vpc: VPC_FLOOR.top,
  public: PUBLIC_TOP.top,
  private: PRIVATE_TOP.top,
  white: "#ffffff",
};

// "Arrived" green.
export const ARRIVED = "#15803d";
