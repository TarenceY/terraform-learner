// The line board: one lane per trip (connection attempt). A lane's stations
// are the engine's checks in the order the engine runs them, so the line
// stops (✕) at the first "no" and the stations after it are greyed out:
// the engine never reached them. Each station has a metro name and the AWS
// term it stands for.

import type { Scene } from "./types.js";

export type StationState = "passed" | "stopped" | "unreached" | "skipped";

export type Station = {
  gate: string; // the engine's check name
  name: string; // metro name
  aws: string; // what it is in AWS
  state: StationState;
  detail: string | null;
};

export type Lane = {
  id: string;
  kind: "internet" | "pair";
  source: string;
  destination: string;
  port: number;
  sourceLabel: string;
  destinationLabel: string;
  reachable: boolean;
  stations: Station[];
};

export type StationSpec = [gate: string, name: string, aws: string];

export const INTERNET_STATIONS: StationSpec[] = [
  ["Subnet", "Home station", "subnet"],
  ["Route table", "Line map", "route table"],
  ["Default route", "Line out of town", "0.0.0.0/0 route"],
  ["Gateway", "Mainline interchange", "internet gateway"],
  ["NAT subnet route", "NAT booth's line out", "NAT subnet route"],
  ["NAT subnet NACL", "NAT booth's zone barrier", "NAT subnet network ACL"],
  ["Security group", "Ticket gate", "security group"],
  ["NACL", "Zone barrier", "network ACL"],
];

export const PAIR_STATIONS: StationSpec[] = [
  ["Subnet", "Home station", "subnet"],
  ["Destination subnet", "Destination station", "subnet"],
  ["Same VPC", "Same metro", "VPC"],
  ["Security group", "Ticket gate out", "security group"],
  ["NACL", "Zone barrier out", "network ACL"],
  ["NACL (destination)", "Zone barrier in", "network ACL"],
  ["Security group (destination)", "Ticket gate in", "security group"],
];

// The metro name and AWS term for an engine check. Checks both kinds of trip
// share are named for the trip: "Ticket gate" on the way to the internet,
// "Ticket gate out" between servers.
export function stationFor(gate: string, kind: Lane["kind"] = "internet"): { name: string; aws: string } {
  const [own, other] = kind === "pair" ? [PAIR_STATIONS, INTERNET_STATIONS] : [INTERNET_STATIONS, PAIR_STATIONS];
  const spec = [...own, ...other].find(([g]) => g === gate);
  return spec ? { name: spec[1], aws: spec[2] } : { name: gate, aws: "" };
}

export function boardLanes(scene: Scene): Lane[] {
  const labels: Record<string, string> = { internet: "internet" };
  for (const b of scene.buildings) labels[b.id] = b.label;

  return scene.cars.map((car) => {
    const kind = car.destination === "internet" ? "internet" : "pair";
    const specs = kind === "internet" ? INTERNET_STATIONS : PAIR_STATIONS;
    const checks = new Map(car.checks.map((c) => [c.gate, c]));
    return {
      id: car.id,
      kind,
      source: car.source,
      destination: car.destination,
      port: car.port,
      sourceLabel: labels[car.source] ?? car.source,
      destinationLabel: labels[car.destination] ?? car.destination,
      reachable: car.reachable,
      stations: specs.map(([gate, name, aws], i) => {
        const check = checks.get(gate);
        // No check: "skipped" when a later station was still checked (this
        // trip never needed it), "unreached" when the trip stopped before it.
        const later = specs.slice(i + 1).some(([g]) => checks.has(g));
        const state: StationState = check ? (check.passed ? "passed" : "stopped") : later ? "skipped" : "unreached";
        return { gate, name, aws, state, detail: check?.detail ?? null };
      }),
    };
  });
}

// ---------------------------------------------------------------------------
// drawing
// ---------------------------------------------------------------------------
function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

export function renderBoard(
  el: HTMLElement,
  scene: Scene,
  colours: Record<number, string>,
  selected: string | null,
  filter: { title: string; ids: string[] } | null,
  onSelect: (carId: string) => void,
  onShowAll: () => void,
  onHover: (carId: string | null) => void,
): void {
  el.replaceChildren();
  const all = boardLanes(scene);
  const lanes = filter ? all.filter((l) => filter.ids.includes(l.id)) : all;
  const stopped = all.filter((l) => !l.reachable).length;

  const head = node("div", "board-head");
  if (filter) {
    head.append(`${filter.title}: ${lanes.length}. `);
    const button = node("button", undefined, "Show every trip");
    button.type = "button";
    button.addEventListener("click", onShowAll);
    head.append(button);
  } else {
    head.append(
      node("strong", "count ok", `${all.length - stopped} arrive`),
      node("strong", "count blocked", `${stopped} stopped`),
    );
  }
  el.appendChild(head);

  const sections: [Lane["kind"], string, StationSpec[]][] = [
    ["internet", "To the internet", INTERNET_STATIONS],
    ["pair", "Between your servers", PAIR_STATIONS],
  ];
  for (const [kind, title, specs] of sections) {
    const own = lanes.filter((l) => l.kind === kind);
    if (!own.length) continue;
    const section = node("section", `board-section ${kind}`);
    section.style.setProperty("--stations", String(specs.length));
    section.append(node("h3", undefined, title));

    const header = node("div", "lane lane-header");
    header.append(node("span", "lane-label", "Trip"));
    const track = node("span", "track");
    for (const [, name, aws] of specs) {
      const cell = node("span", "station-name");
      cell.append(node("span", undefined, aws), node("small", undefined, name));
      track.append(cell);
    }
    const end = node("span", "station-name terminus-name", "End");
    end.title = "Arrives at the destination";
    track.append(end);
    header.append(track, node("span", "lane-outcome", "Result"));
    section.append(header);

    let lastSource = "";
    for (const lane of own) {
      if (lane.source !== lastSource) {
        section.append(node("div", "lane-group", `from ${lane.sourceLabel}`));
        lastSource = lane.source;
      }
      section.append(drawLane(lane, colours[lane.port] ?? "#57534e", lane.id === selected, onSelect, onHover));
    }
    el.appendChild(section);
  }
}

function drawLane(
  lane: Lane,
  colour: string,
  isSelected: boolean,
  onSelect: (id: string) => void,
  onHover: (id: string | null) => void,
): HTMLElement {
  const row = node("button", `lane${lane.reachable ? " ok" : " blocked"}${isSelected ? " selected" : ""}`);
  row.type = "button";
  row.dataset.trip = lane.id;
  row.style.setProperty("--line", colour);
  row.addEventListener("click", () => onSelect(lane.id));
  // Hovering or focusing a lane previews its route on the map.
  row.addEventListener("mouseenter", () => onHover(lane.id));
  row.addEventListener("mouseleave", () => onHover(null));
  row.addEventListener("focus", () => onHover(lane.id));
  row.addEventListener("blur", () => onHover(null));

  const label = node("span", "lane-label");
  label.append(node("span", "lane-swatch"), `${lane.sourceLabel} → ${lane.destinationLabel}:${lane.port}`);

  const track = node("span", "track");
  for (const station of lane.stations) {
    const cell = node("span", `stop ${station.state}`);
    cell.title = `${station.aws} (${station.name}): ${
      station.state === "unreached" ? "not checked: the trip stopped earlier"
        : station.state === "skipped" ? "not needed: this trip doesn't go through it"
        : station.detail ?? ""
    }`;
    if (station.state !== "skipped") cell.append(node("span", "dot", station.state === "stopped" ? "✕" : ""));
    track.append(cell);
  }
  const terminus = node("span", `stop terminus ${lane.reachable ? "passed" : "unreached"}`);
  terminus.append(node("span", "dot", lane.reachable ? "▶" : ""));
  terminus.title = lane.reachable ? `Arrives at ${lane.destinationLabel}` : "Never arrives";
  track.append(terminus);

  const stoppedAt = lane.stations.find((s) => s.state === "stopped");
  const outcome = node("span", "lane-outcome", lane.reachable ? "✓ arrives" : `✕ ${stoppedAt?.aws}`);
  if (stoppedAt) outcome.append(node("small", undefined, stoppedAt.name));

  row.append(label, track, outcome);
  return row;
}
