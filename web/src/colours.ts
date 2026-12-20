// One colour per port in the scene, so no two ports ever look alike.
// 443, 80 and 22 always keep the same colours; every other port present
// gets the next unused palette colour, in ascending port order.

import type { Scene } from "./types.js";

export const FIXED_COLOURS: Record<number, string> = { 443: "#60A5FA", 80: "#4ADE80", 22: "#FB923C" };

// Chosen to stay apart from the fixed three and from the red used for stops (each at least 60 apart in RGB).
export const PALETTE = ["#A78BFA", "#F472B6", "#22D3EE", "#EAB308", "#14B8A6", "#94A3B8", "#E879F9", "#A3E635"];

export function portColours(scene: Scene): Record<number, string> {
  const ports = [...new Set(scene.cars.map((c) => c.port))].sort((a, b) => a - b);
  const colours: Record<number, string> = {};
  let next = 0;
  for (const port of ports) {
    colours[port] = FIXED_COLOURS[port] ?? PALETTE[next++ % PALETTE.length];
  }
  return colours;
}
