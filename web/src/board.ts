// The data behind the connections table and the panel's checks in order: one
// lane per trip (connection attempt). A lane's stations are the engine's
// checks in the order the engine runs them, so the trip stops (✕) at the
// first "no" and the stations after it were never reached. Each station has
// the AWS term it checks and the analogy word the map draws for it.

import type { Scene } from "./types.js";

export type StationState = "passed" | "stopped" | "unreached" | "skipped";

export type Station = {
  gate: string; // the engine's check name
  aws: string; // what it is in AWS
  analogy: string; // what the map draws for it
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

export type StationSpec = [gate: string, aws: string, analogy: string];

export const INTERNET_STATIONS: StationSpec[] = [
  ["Subnet", "subnet", "neighbourhood"],
  ["Route table", "route table", "road signs"],
  ["Default route", "0.0.0.0/0 route", "road out of town"],
  ["Gateway", "internet gateway", "town gate"],
  ["Public IP address", "public IP address", "return address"],
  ["NAT subnet route", "NAT subnet route", "exit booth's road out"],
  ["NAT subnet NACL", "NAT subnet network ACL", "exit booth's fence"],
  ["Security group", "security group", "turnstile"],
  ["NACL", "network ACL", "fence"],
];

export const PAIR_STATIONS: StationSpec[] = [
  ["Subnet", "subnet", "neighbourhood"],
  ["Destination subnet", "destination subnet", "destination neighbourhood"],
  ["Same VPC", "same VPC", "same town"],
  ["Security group", "security group out", "turnstile out"],
  ["NACL", "network ACL out", "fence out"],
  ["NACL (destination)", "network ACL in", "fence in"],
  ["Security group (destination)", "security group in", "turnstile in"],
];

// The AWS term and its analogy for an engine check. Checks both kinds of trip
// share are named for the trip: "security group" on the way to the internet,
// "security group out" between servers.
export function stationFor(gate: string, kind: Lane["kind"] = "internet"): { aws: string; analogy: string } {
  const [own, other] = kind === "pair" ? [PAIR_STATIONS, INTERNET_STATIONS] : [INTERNET_STATIONS, PAIR_STATIONS];
  const spec = [...own, ...other].find(([g]) => g === gate);
  return spec ? { aws: spec[1], analogy: spec[2] } : { aws: "", analogy: gate };
}

// A station written for a person: "Security group out (turnstile out)".
export function stationName(gate: string, kind: Lane["kind"]): string {
  const { aws, analogy } = stationFor(gate, kind);
  const term = aws ? aws[0].toUpperCase() + aws.slice(1) : gate;
  return aws ? `${term} (${analogy})` : term;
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
      stations: specs.map(([gate, aws, analogy], i) => {
        const check = checks.get(gate);
        // No check: "skipped" when a later station was still checked (this
        // trip never needed it), "unreached" when the trip stopped before it.
        const later = specs.slice(i + 1).some(([g]) => checks.has(g));
        const state: StationState = check ? (check.passed ? "passed" : "stopped") : later ? "skipped" : "unreached";
        return { gate, aws, analogy, state, detail: check?.detail ?? null };
      }),
    };
  });
}
