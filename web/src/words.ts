// One vocabulary for the whole site. The AWS term always comes first; the
// analogy word (the shape the map draws) follows in brackets so the picture
// helps the reader remember the AWS name, never replaces it.

export type Term =
  | "vpc"
  | "subnet"
  | "publicSubnet"
  | "privateSubnet"
  | "instance"
  | "securityGroup"
  | "networkAcl"
  | "routeTable"
  | "defaultRoute"
  | "internetGateway"
  | "natGateway"
  | "connection"
  | "internet";

export const TERMS: Record<Term, { aws: string; analogy: string | null }> = {
  vpc: { aws: "VPC", analogy: "town" },
  subnet: { aws: "Subnet", analogy: "neighbourhood" },
  publicSubnet: { aws: "Public subnet", analogy: "neighbourhood with a road out" },
  privateSubnet: { aws: "Private subnet", analogy: "neighbourhood" },
  instance: { aws: "EC2 instance", analogy: "building" },
  securityGroup: { aws: "Security group", analogy: "turnstile" },
  networkAcl: { aws: "Network ACL", analogy: "fence" },
  routeTable: { aws: "Route table", analogy: "road signs" },
  defaultRoute: { aws: "0.0.0.0/0 route", analogy: "road out of town" },
  internetGateway: { aws: "Internet gateway", analogy: "town gate" },
  natGateway: { aws: "NAT gateway", analogy: "exit booth" },
  connection: { aws: "Connection", analogy: "trip" },
  internet: { aws: "Internet", analogy: null },
};

/** "Security group (turnstile)"; just "Internet" when there is no analogy. */
export function named(term: Term): string {
  const { aws, analogy } = TERMS[term];
  return analogy ? `${aws} (${analogy})` : aws;
}

/** Words from the old metro analogy that must not survive anywhere. */
export const STALE_WORDS =
  /\b(?:metros?|ticket gates?|zone barriers?|line maps?|mainline interchanges?|home stations?|station zones?|guard posts?|lines? out of town|destination stations?)\b/i;
