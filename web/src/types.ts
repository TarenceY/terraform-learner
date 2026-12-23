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
  exit: Exit;
}

export interface Exit {
  kind: "two-way" | "outbound-only" | null;
  via: string | null;
  route_table: string | null; // null for a main route table with no block of its own
}

export interface Gateway {
  id: string;
  kind: "nat";
  district: string | null;
}

export type Light = "anything" | "some" | "nothing";

/** The project the engine reads: file path to text. */
export type Project = Record<string, string>;

/** Where a resource's block sits: 1-based, inclusive lines of one file. */
export interface CodeSpan {
  file: string;
  first: number;
  last: number;
}

export interface GroupRules {
  id: string;
  label: string;
  rules_in: string[];
  rules_out: string[];
  lines: CodeSpan | null;
}

export interface DoorSummary {
  inbound: Light;
  outbound: Light;
  groups: GroupRules[];
}

export interface GuardRules {
  id: string;
  allows_all: boolean;
  rules_in: string[];
  rules_out: string[];
  lines: CodeSpan | null;
}

export interface Building {
  id: string;
  district: string;
  label: string;
  private_ip: string | null; // the instance's literal private_ip, if set
  doors: string[]; // security group addresses
  gate: DoorSummary;
}

export interface Check {
  gate: string;
  passed: boolean;
  detail: string;
  /** Address of the resource that decided this check; on a passing
   * security group check, the group whose rule matched. */
  subject: string | null;
  /** On a passing security group check, the matching rule, exactly as the
   * group's rules_in / rules_out line prints it. Otherwise null. */
  rule: string | null;
}

export interface Blocked {
  gate: string;
  subject: string | null;
  explanation: string;
  analogy: string | null;
  detail: string;
  fix: string | null;
  lines: CodeSpan | null;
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
  gateways: Gateway[];
  guard_rules: GuardRules[];
  cars: Car[];
  ignored: string[];
  truncated: Truncated | null;
}

export interface EngineError {
  kind: "parse" | "unsupported" | "empty" | "internal";
  message: string;
  line: number | null;
  address: string | null;
  file: string | null;
}

/** Something a lesson step asks for, checked by the engine (challenge.py). */
export type Goal = { text: string } & (
  | { kind: "trip"; source: string; destination: string; port: number; want: "arrives" | "blocked" }
  | { kind: "has_gateway" | "has_route"; vpc: string }
);

export interface GoalResult {
  met: boolean;
  note: string | null;
}

export type EngineResult = { ok: true; scene: Scene; goals?: GoalResult[] } | { ok: false; error: EngineError };

export type Probe = { source: string; destination: string; port: number };
