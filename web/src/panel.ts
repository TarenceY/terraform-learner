// The right-hand panel, short by default. The headline says where the trip
// stopped and what stopped it; everything else (the fix, the Terraform, the
// longer explanation, every check) sits in dropdowns.

import { stationFor } from "./board.js";
import { LIGHT, fenceStyle } from "./look.js";
import type { Car, Scene } from "./types.js";
import type { Inspect } from "./view.js";

export type GateDetails = {
  title: string;
  subtitle: string;
  sections: { heading: string; lines: string[]; codeLines?: [number, number] | null }[];
  codeLines: [number, number] | null;
};

const orNothing = (rules: string[]): string[] => (rules.length ? rules : ["nothing"]);

// What the panel shows for a clicked turnstile or fence, built from the same
// scene fields as the hover text (look.ts), so the two always agree. Null when
// the gate isn't in this scene.
export function gateDetails(scene: Scene, target: Inspect): GateDetails | null {
  if (target.kind === "turnstile") {
    const b = scene.buildings.find((x) => x.id === target.buildingId);
    if (!b) return null;
    return {
      title: `${b.label} · security groups`,
      subtitle: `In: ${LIGHT[b.gate.inbound].words}. Out: ${LIGHT[b.gate.outbound].words}.`,
      sections: b.gate.groups.length
        ? b.gate.groups.map((g) => ({
            heading: `${g.label} (${g.id})`,
            lines: ["In:", ...orNothing(g.rules_in), "Out:", ...orNothing(g.rules_out)],
            codeLines: g.lines,
          }))
        : [{ heading: "No security group", lines: ["nothing in or out"] }],
      // One group: its lines. Several: each section carries its own, since the
      // span between them can hold groups that aren't on this server.
      codeLines: b.gate.groups.length === 1 ? b.gate.groups[0].lines : null,
    };
  }
  const d = scene.districts.find((x) => x.id === target.districtId);
  if (!d) return null;
  const rules = d.guard ? scene.guard_rules.find((r) => r.id === d.guard) : undefined;
  const metal = fenceStyle(d, scene.guard_rules) === "metal";
  const subtitle = `${d.label}: ${metal ? "a guard post checks these rules." : "lets everything through both ways."}`;
  if (!d.guard || !rules) {
    return { title: "default network ACL", subtitle, sections: [{ heading: "Rules", lines: ["lets all traffic in and out"] }], codeLines: null };
  }
  return {
    title: d.guard,
    subtitle,
    sections: [
      { heading: "In", lines: orNothing(rules.rules_in) },
      { heading: "Out", lines: orNothing(rules.rules_out) },
    ],
    codeLines: rules.lines,
  };
}

// One plain sentence per stop: AWS words, with the town analogy where it helps.
export const SHORT_WHY: Record<string, string> = {
  Subnet: "This server isn't in any subnet, so it has no neighbourhood to leave from.",
  "Destination subnet": "The destination server isn't in any subnet, so there's no neighbourhood to arrive at.",
  "Route table": "This subnet has no route table of its own, so there's no road out to the internet.",
  "Default route": "The route table has no 0.0.0.0/0 route: no road leaves town.",
  Gateway: "The 0.0.0.0/0 route doesn't lead to a working internet gateway.",
  "NAT subnet route": "The NAT gateway's own subnet has no route to an internet gateway, so the exit leads nowhere.",
  "NAT subnet NACL": "The network ACL on the NAT gateway's subnet blocked it, on the way through or on the way back.",
  "Same VPC": "The servers are in different VPCs: two separate towns with no road between them.",
  "Security group": "The security group lets nothing out on this port to this destination.",
  "Security group (destination)": "The destination's security group lets nothing in on this port from here.",
  NACL: "The network ACL blocked it. It has no memory, so the reply needs its own rule too.",
  "NACL (destination)": "The destination's network ACL blocked it. It has no memory, so the reply needs its own rule too.",
};

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}

function short(address: string): string {
  return address === "internet" ? "internet" : address.split(".").slice(1).join(".") || address;
}

function dropdown(title: string, open = false): HTMLDetailsElement {
  const d = node("details", undefined, "more");
  d.open = open;
  d.append(node("summary", title));
  return d;
}

function codeBlock(sourceText: string, [first, last]: [number, number]): HTMLPreElement {
  const pre = node("pre", undefined, "code");
  sourceText.split("\n").slice(first - 1, last).forEach((line, i) => {
    const row = node("div");
    row.append(node("span", String(first + i).padStart(4, " ") + "  ", "line-no"), document.createTextNode(line));
    pre.appendChild(row);
  });
  return pre;
}

function renderGate(el: HTMLElement, d: GateDetails, sourceText: string): void {
  el.append(node("h2", d.title), node("p", d.subtitle, "lead"));
  for (const section of d.sections) {
    el.append(node("h3", section.heading, "gate-heading"));
    const list = node("ul", undefined, "gate-rules");
    for (const line of section.lines) list.append(node("li", line, line.endsWith(":") ? "gate-label" : undefined));
    el.append(list);
    if (section.codeLines) {
      const code = dropdown("Show the Terraform");
      code.append(codeBlock(sourceText, section.codeLines));
      el.append(code);
    }
  }
  if (d.codeLines && !d.sections.some((s) => s.codeLines)) {
    const code = dropdown("Show the Terraform");
    code.append(codeBlock(sourceText, d.codeLines));
    el.append(code);
  }
}

export function renderPanel(el: HTMLElement, car: Car | null, sourceText: string, gate: GateDetails | null = null): void {
  el.replaceChildren();
  if (gate && !car) {
    renderGate(el, gate, sourceText);
    return;
  }
  if (!car) {
    el.append(node("h2", "Pick a trip"), node("p", "Click a lane, or a red ✕ on the map.", "muted"));
    return;
  }

  el.append(node("h2", `${short(car.source)} → ${short(car.destination)} : ${car.port}`));
  const kind = car.destination === "internet" ? "internet" : "pair";

  const b = car.blocked;
  if (!b) {
    el.append(node("p", "✓ Arrives", "verdict ok"), node("p", "Every check on the way allows it.", "lead"));
  } else {
    const station = stationFor(b.gate, kind);
    const verdict = node("p", undefined, "verdict blocked");
    verdict.append(`✕ Stopped at the ${station.aws}`, node("small", station.analogy));
    el.append(verdict, node("p", SHORT_WHY[b.gate] ?? b.detail, "lead"));
    if (b.subject) {
      el.append(node("p", `${b.subject}${b.lines ? `  ·  lines ${b.lines[0]}-${b.lines[1]}` : ""}`, "culprit"));
    }

    if (b.fix) {
      const fix = dropdown("How to fix it", true);
      fix.append(node("p", b.fix));
      el.append(fix);
    }

    if (b.subject && b.lines) {
      const code = dropdown("Show the Terraform");
      code.append(codeBlock(sourceText, b.lines));
      el.append(code);
    }

    const why = dropdown("Explain it in more detail");
    why.append(node("p", b.explanation), node("p", b.detail, "muted"));
    el.append(why);
  }

  const checks = dropdown(`Every check (${car.checks.length})`);
  const list = node("ul", undefined, "checks");
  for (const check of car.checks) {
    const item = node("li", undefined, check.passed ? "pass" : "fail");
    const station = stationFor(check.gate, kind);
    item.append(
      node("span", check.passed ? "✓ " : "✕ ", "mark"),
      node("strong", station.aws),
      document.createTextNode(` (${station.analogy}): ${check.detail}`),
    );
    list.appendChild(item);
  }
  checks.append(list);
  el.append(checks);
}
