// The connections table under the map: one row per connection (trip), in the
// scene's order. The first cell is a button, so a row can be picked with the
// keyboard; a click anywhere on the row picks it too.

import { boardLanes, stationName } from "./board.js";
import type { Scene } from "./types.js";

export type ConnectionRow = {
  id: string;
  from: string;
  to: string;
  port: number;
  arrives: boolean;
  stoppedAt: string | null;
};

export function connectionRows(scene: Scene): ConnectionRow[] {
  return boardLanes(scene).map((lane) => {
    const stop = lane.stations.find((s) => s.state === "stopped");
    return {
      id: lane.id,
      from: lane.sourceLabel,
      to: lane.destinationLabel,
      port: lane.port,
      arrives: lane.reachable,
      stoppedAt: stop ? stationName(stop.gate, lane.kind) : null,
    };
  });
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

export function renderConnections(
  el: HTMLElement,
  scene: Scene,
  colours: Record<number, string>,
  selected: string | null,
  filter: { title: string; ids: string[] } | null,
  onSelect: (id: string) => void,
  onShowAll: () => void,
  onHover: (id: string | null) => void,
  flipped: ReadonlySet<string> = new Set(), // rows to highlight briefly: their result just changed
): void {
  // A redraw destroys the focused button; remember which row had focus.
  const active = document.activeElement;
  const focusedTrip = active instanceof HTMLElement && el.contains(active) ? (active.dataset.trip ?? null) : null;
  el.replaceChildren();
  // Every connection starts or ends at a server: without one there are none to list.
  if (scene.buildings.length === 0) {
    const bare = node("div", "connections-head");
    bare.append(node("h3", undefined, "Connections"));
    el.append(bare, node("p", "connections-none", "No servers yet, so there are no connections to check. Add an EC2 instance (building) to a subnet to see where its traffic goes."));
    return;
  }
  const all = connectionRows(scene);
  const rows = filter ? all.filter((r) => filter.ids.includes(r.id)) : all;
  const blocked = all.filter((r) => !r.arrives).length;

  const head = node("div", "connections-head");
  head.append(node("h3", undefined, "Connections"));
  if (filter) {
    head.append(`${filter.title}: ${rows.length}. `);
    const button = node("button", undefined, "Show every connection");
    button.type = "button";
    button.addEventListener("click", onShowAll);
    head.append(button);
  } else {
    head.append(
      node("strong", "count ok", `${all.length - blocked} arrive`),
      node("strong", "count blocked", `${blocked} blocked`),
    );
  }
  el.append(head);

  const table = node("table", "connections-table");
  const headRow = node("tr");
  for (const title of ["From → to", "Port", "Result", "Stopped at"]) {
    const th = node("th", undefined, title);
    th.scope = "col";
    headRow.append(th);
  }
  const thead = node("thead");
  thead.append(headRow);
  table.append(thead);

  const body = node("tbody");
  for (const row of rows) {
    const tr = node("tr", `${row.arrives ? "ok" : "blocked"}${row.id === selected ? " selected" : ""}${flipped.has(row.id) ? " flipped" : ""}`);
    tr.addEventListener("click", () => onSelect(row.id));

    const button = node("button");
    button.type = "button";
    button.dataset.trip = row.id;
    button.setAttribute("aria-pressed", row.id === selected ? "true" : "false");
    button.style.setProperty("--port", colours[row.port] ?? "#7D8BA0");
    button.append(node("span", "swatch"), `${row.from} → ${row.to}`);
    // Hovering or focusing a row previews its route on the map.
    button.addEventListener("click", (e) => {
      e.stopPropagation();
      onSelect(row.id);
    });
    button.addEventListener("mouseenter", () => onHover(row.id));
    button.addEventListener("mouseleave", () => onHover(null));
    button.addEventListener("focus", () => onHover(row.id));
    button.addEventListener("blur", () => onHover(null));

    const first = node("td", "conn-trip");
    first.append(button);
    tr.append(
      first,
      node("td", "conn-port", String(row.port)),
      node("td", "conn-result", row.arrives ? "✓ Arrives" : "✕ Blocked"),
      node("td", "conn-stop", row.stoppedAt ?? "—"),
    );
    body.append(tr);
  }
  table.append(body);
  el.append(table);
  if (focusedTrip !== null) {
    for (const b of table.querySelectorAll<HTMLElement>("button[data-trip]")) if (b.dataset.trip === focusedTrip) b.focus();
  }
}
