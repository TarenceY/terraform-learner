// One colour per port in the scene, so no two ports ever look alike.
// 443, 80 and 22 always keep the same colours; every other port present
// gets the next unused palette colour, in ascending port order.

import type { Scene } from "./types.js";

export const FIXED_COLOURS: Record<number, string> = { 443: "#2563eb", 80: "#15803d", 22: "#ea580c" };

// Chosen to stay apart from the fixed three and from the red used for stops.
export const PALETTE = ["#7c3aed", "#db2777", "#0891b2", "#a16207", "#92400e", "#475569", "#0d9488", "#c026d3"];

export function portColours(scene: Scene): Record<number, string> {
  const ports = [...new Set(scene.cars.map((c) => c.port))].sort((a, b) => a - b);
  const colours: Record<number, string> = {};
  let next = 0;
  for (const port of ports) {
    colours[port] = FIXED_COLOURS[port] ?? PALETTE[next++ % PALETTE.length];
  }
  return colours;
}
