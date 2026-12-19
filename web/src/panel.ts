// The right-hand panel: the selected connection, where it stopped and why,
// the checks in the order the engine runs them, then the fix and the analogy.

import { boardLanes, stationName } from "./board.js";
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
      title: `Security groups · ${b.label}`,
      subtitle: `In: ${LIGHT[b.gate.inbound].words}. Out: ${LIGHT[b.gate.outbound].words}.`,
      sections: b.gate.groups.length
        ? b.gate.groups.map((g) => ({
            heading: `${g.label} (${g.id})`,
            lines: ["In:", ...orNothing(g.rules_in), "Out:", ...orNothing(g.rules_out)],
            codeLines: g.lines,
          }))
        : [{ heading: "No security group", lines: ["Nothing gets in or out"] }],
      // One group: its lines. Several: each section carries its own, since the
      // span between them can hold groups that aren't on this server.
      codeLines: b.gate.groups.length === 1 ? b.gate.groups[0].lines : null,
    };
  }
  const d = scene.districts.find((x) => x.id === target.districtId);
  if (!d) return null;
  const rules = d.guard ? scene.guard_rules.find((r) => r.id === d.guard) : undefined;
  const metal = fenceStyle(d, scene.guard_rules) === "metal";
  const subtitle = `${d.label}: ${metal ? "a guard checks these rules." : "lets everything through, both ways."}`;
  if (!d.guard || !rules) {
    return { title: "Default network ACL", subtitle, sections: [{ heading: "Rules", lines: ["Lets all traffic in and out"] }], codeLines: null };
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

const buildingLabel = (scene: Scene, id: string): string =>
  id === "internet" ? "internet" : (scene.buildings.find((b) => b.id === id)?.label ?? id);

const subnetLabel = (scene: Scene, id: string): string => {
  const b = scene.buildings.find((x) => x.id === id);
  return scene.districts.find((d) => d.id === b?.district)?.label ?? buildingLabel(scene, id);
};

// The headline of a connection: where it stopped, AWS term first, analogy in brackets.
export function verdictLine(car: Car, scene: Scene): string {
  const b = car.blocked;
  if (!b) return "✓ Arrives";
  const src = buildingLabel(scene, car.source);
  const dst = buildingLabel(scene, car.destination);
  const srcSubnet = subnetLabel(scene, car.source);
  const dstSubnet = subnetLabel(scene, car.destination);
  switch (b.gate) {
    case "Subnet": return `✕ Blocked: ${src} isn't in a subnet (neighbourhood)`;
    case "Destination subnet": return `✕ Blocked: ${dst} isn't in a subnet (neighbourhood)`;
    case "Route table": return `✕ Blocked at ${srcSubnet}'s route table (road signs)`;
    case "Default route": return `✕ Blocked at ${srcSubnet}'s 0.0.0.0/0 route (road out of town)`;
    case "Gateway": return "✕ Blocked at the internet gateway (town gate)";
    case "NAT subnet route": return "✕ Blocked at the NAT gateway (exit booth): its subnet has no route out";
    case "NAT subnet NACL": return "✕ Blocked at the NAT gateway's network ACL (fence)";
    case "Same VPC": return "✕ Blocked: the two servers are in different VPCs (towns)";
    case "Security group": return `✕ Blocked at ${src}'s security group (turnstile)`;
    case "Security group (destination)": return `✕ Blocked at ${dst}'s security group (turnstile)`;
    case "NACL": return `✕ Blocked at ${srcSubnet}'s network ACL (fence)`;
    case "NACL (destination)": return `✕ Blocked at ${dstSubnet}'s network ACL (fence)`;
    default: return `✕ Blocked at ${b.gate}`;
  }
}

// What the editor shows for a blocked connection, or why it shows nothing.
export function codePointer(car: Car): string | null {
  const b = car.blocked;
  if (!b) return null;
  if (b.lines) return `Highlighted in the editor: ${b.subject}, lines ${b.lines[0]}–${b.lines[1]}.`;
  switch (b.gate) {
    case "Route table":
      return "This subnet has no route table association, so there's no block to highlight: it uses the VPC's main route table.";
    case "Same VPC":
      return "The two VPCs aren't linked anywhere in your Terraform, so there's no block to highlight.";
    case "Gateway":
      return "The 0.0.0.0/0 route points at no internet gateway in your Terraform, so there's no block to highlight.";
    default:
      return "There's no block in your Terraform to highlight for this check.";
  }
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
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

const MARK = { passed: "✓ ", stopped: "✕ ", unreached: "Not reached: " } as const;

// "Security group (turnstile)" → "security group (turnstile)"; an acronym
// ("NAT subnet route", "VPC") keeps its capitals.
function lowerFirst(text: string): string {
  return /^[A-Z][^A-Z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
}

function checksList(scene: Scene, car: Car): HTMLOListElement {
  const lane = boardLanes(scene).find((l) => l.id === car.id);
  const list = node("ol", undefined, "checks");
  // The two NAT-only gates show only for a trip that went through a NAT gateway.
  const viaNat = car.checks.some((c) => c.gate.startsWith("NAT subnet"));
  for (const st of lane?.stations ?? []) {
    if (st.state === "skipped") continue;
    if (st.gate.startsWith("NAT subnet") && !viaNat) continue;
    const item = node("li", undefined, st.state);
    // After "Not reached:" the name carries on the sentence, so it starts lower case.
    const name = stationName(st.gate, lane!.kind);
    const words = st.state === "unreached" ? lowerFirst(name) : name;
    item.append(node("span", MARK[st.state], "mark"), document.createTextNode(words));
    if (st.detail) item.append(node("small", st.detail));
    list.append(item);
  }
  return list;
}

export function renderPanel(el: HTMLElement, car: Car | null, scene: Scene | null, sourceText: string, gate: GateDetails | null = null): void {
  el.replaceChildren();
  if (gate && !car) {
    renderGate(el, gate, sourceText);
    return;
  }
  if (!car || !scene) {
    el.append(node("h2", "Pick a connection"), node("p", "Click a row in the table, or a red ✕ on the map.", "muted"));
    return;
  }

  el.append(
    node("p", "Selected connection", "eyebrow"),
    node("h2", `${buildingLabel(scene, car.source)} → ${buildingLabel(scene, car.destination)}:${car.port}`),
    node("p", verdictLine(car, scene), car.blocked ? "verdict blocked" : "verdict ok"),
  );
  const b = car.blocked;
  if (!b) {
    el.append(node("p", "Every check on the way allows it.", "lead"));
  } else {
    el.append(node("p", b.explanation, "lead"));
    const pointer = codePointer(car);
    if (pointer) el.append(node("p", pointer, "culprit"));
  }

  el.append(node("h3", "The checks, in order", "checks-heading"), checksList(scene, car));

  if (b?.fix) {
    const fix = dropdown("How to fix it", true);
    fix.append(node("p", b.fix));
    el.append(fix);
  }
  if (b?.analogy) {
    const think = dropdown("Think of it like…");
    think.append(node("p", b.analogy));
    el.append(think);
  }
}
