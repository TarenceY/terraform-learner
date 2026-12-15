// The connection list beside the map: one row per car, easier to click
// than a moving dot.

import type { Scene } from "./types.js";

export type ConnectionRow = {
  id: string;
  label: string; // "web → db:5432"
  port: number;
  reachable: boolean;
  gate: string | null; // where it stopped, or null if it gets through
};

export function connectionRows(scene: Scene): ConnectionRow[] {
  const names: Record<string, string> = { internet: "internet" };
  for (const b of scene.buildings) names[b.id] = b.label;
  return scene.cars.map((car) => ({
    id: car.id,
    label: `${names[car.source] ?? car.source} → ${names[car.destination] ?? car.destination}:${car.port}`,
    port: car.port,
    reachable: car.reachable,
    gate: car.blocked?.gate ?? null,
  }));
}

export function renderConnections(
  el: HTMLElement,
  rows: ConnectionRow[],
  colours: Record<number, string>,
  selected: string | null,
  focus: string[] | null,
  onSelect: (carId: string) => void,
  onShowAll: () => void,
): void {
  el.replaceChildren();
  const stopped = rows.filter((r) => !r.reachable).length;
  const head = document.createElement("div");
  head.className = "connections-head";
  const shown = focus ? rows.filter((r) => focus.includes(r.id)) : rows;
  if (focus) {
    head.textContent = `${shown.length === 1 ? "1 car" : `${shown.length} cars`} stopped at this spot. `;
    const all = document.createElement("button");
    all.type = "button";
    all.textContent = "Show all connections";
    all.addEventListener("click", onShowAll);
    head.appendChild(all);
  } else {
    head.textContent = `${rows.length} connections: ${rows.length - stopped} get through, ${stopped} stopped.`;
  }
  el.appendChild(head);

  const list = document.createElement("ul");
  for (const row of shown) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = `connection${row.reachable ? " ok" : " blocked"}${row.id === selected ? " selected" : ""}`;
    button.addEventListener("click", () => onSelect(row.id));

    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = colours[row.port];
    const label = document.createElement("span");
    label.className = "connection-label";
    label.textContent = row.label;
    const outcome = document.createElement("span");
    outcome.className = "connection-outcome";
    outcome.textContent = row.reachable ? "✓ gets through" : `✕ ${row.gate}`;

    button.append(swatch, label, outcome);
    item.appendChild(button);
    list.appendChild(item);
  }
  el.appendChild(list);
}
