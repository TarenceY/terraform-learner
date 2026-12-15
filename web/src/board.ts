// The line board: one lane per trip (connection attempt). A lane's stations
// are the engine's checks in the order the engine runs them, so the line
// stops (✕) at the first "no" and the stations after it are greyed out:
// the engine never reached them. Each station has a metro name and the AWS
// term it stands for.

import type { Scene } from "./types.js";

export type StationState = "passed" | "stopped" | "unreached";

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

// The metro name and AWS term for an engine check. The internet table wins
// for the checks both tables share ("Ticket gate", not "Ticket gate out").
export function stationFor(gate: string): { name: string; aws: string } {
  const spec = [...INTERNET_STATIONS, ...PAIR_STATIONS].find(([g]) => g === gate);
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
      stations: specs.map(([gate, name, aws]) => {
        const check = checks.get(gate);
        const state: StationState = !check ? "unreached" : check.passed ? "passed" : "stopped";
        return { gate, name, aws, state, detail: check?.detail ?? null };
      }),
    };
  });
}
