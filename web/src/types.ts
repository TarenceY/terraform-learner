// The scene JSON produced by tfsandbox/scene.py (via tfsandbox.web.run).
// These types mirror it exactly; TypeScript only draws it and never
// decides reachability.

export interface City {
  id: string;
  label: string;
  cidr: string | null;
  gate: string | null; // the city's internet gateway, if any
}

export interface District {
  id: string;
  city: string;
  label: string;
  cidr: string | null;
  public: boolean;
  guard: string | null; // the NACL address, or null for the VPC default NACL
}

export interface Building {
  id: string;
  district: string;
  label: string;
  doors: string[]; // security group addresses
}

export interface Check {
  gate: string;
  passed: boolean;
  detail: string;
}

export interface Blocked {
  gate: string;
  subject: string | null;
  explanation: string;
  detail: string;
  fix: string | null;
  lines: [number, number] | null;
}

export interface Car {
  id: string;
  source: string;
  destination: string; // "internet" or an instance address
  port: number;
  protocol: string;
  reachable: boolean;
  checks: Check[];
  blocked: Blocked | null;
}

export interface Truncated {
  shown: number;
  total: number;
}

export interface Scene {
  cities: City[];
  districts: District[];
  buildings: Building[];
  cars: Car[];
  ignored: string[];
  truncated: Truncated | null;
}

export interface EngineError {
  kind: "parse" | "unsupported" | "empty" | "internal";
  message: string;
  line: number | null;
  address: string | null;
}

export type EngineResult = { ok: true; scene: Scene } | { ok: false; error: EngineError };

export type Probe = { source: string; destination: string; port: number };
