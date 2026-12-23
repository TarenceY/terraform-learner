// The right-hand panel: the selected connection, where it stopped and why,
// the trip check by check with a card where it stopped, then the analogy.

import { boardLanes, stationName } from "./board.js";
import { LIGHT, fenceStyle } from "./look.js";
import type { Car, CodeSpan, Project, Scene } from "./types.js";
import type { Inspect } from "./view.js";

export type GateDetails = {
  title: string;
  subtitle: string;
  sections: { heading: string; lines: string[]; codeLines?: CodeSpan | null }[];
  codeLines: CodeSpan | null;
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
    case "Public IP address": return `✕ Blocked: ${src} has no public IP address (return address)`;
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
  if (b.lines) return `Highlighted in the editor (${b.lines.file}): ${b.subject}, lines ${b.lines.first}–${b.lines.last}.`;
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

function codeBlock(sources: Project, span: CodeSpan): HTMLPreElement {
  const { file, first, last } = span;
  const pre = node("pre", undefined, "code");
  pre.append(node("div", `${file}, lines ${first}–${last}`, "code-heading"));
  (sources[file] ?? "").split("\n").slice(first - 1, last).forEach((line, i) => {
    const row = node("div");
    row.append(node("span", String(first + i).padStart(4, " ") + "  ", "line-no"), document.createTextNode(line));
    pre.appendChild(row);
  });
  return pre;
}

function renderGate(el: HTMLElement, d: GateDetails, sources: Project): void {
  el.append(node("h2", d.title), node("p", d.subtitle, "lead"));
  for (const section of d.sections) {
    el.append(node("h3", section.heading, "gate-heading"));
    const list = node("ul", undefined, "gate-rules");
    for (const line of section.lines) list.append(node("li", line, line.endsWith(":") ? "gate-label" : undefined));
    el.append(list);
    if (section.codeLines) {
      const code = dropdown("Show the Terraform");
      code.append(codeBlock(sources, section.codeLines));
      el.append(code);
    }
  }
  if (d.codeLines && !d.sections.some((s) => s.codeLines)) {
    const code = dropdown("Show the Terraform");
    code.append(codeBlock(sources, d.codeLines));
    el.append(code);
  }
}

const DOT = { passed: "✓", stopped: "✕", unreached: "" } as const;

// The red card on the step where the trip stopped: where (check N of M),
// why, how to fix it, and which Terraform lines to look at.
// `at` is [n, m] when the stop is one of the steps shown; null when the
// engine stopped at a check the panel has no step for.
function stopCard(car: Car, name: string, detail: string | null, at: [number, number] | null): HTMLDivElement {
  const b = car.blocked!;
  const card = node("div", undefined, "stop-card");
  card.append(node("p", at ? `Stopped here · check ${at[0]} of ${at[1]}` : "Stopped here", "stop-label"), node("p", name, "stop-name"), node("p", b.explanation, "stop-why"));
  if (detail) card.append(node("small", detail, "stop-detail"));
  if (b.fix) {
    const fix = node("details", undefined, "stop-fix");
    fix.open = true;
    fix.append(node("summary", "How to fix it"), node("p", b.fix));
    card.append(fix);
  }
  const pointer = codePointer(car);
  if (pointer) card.append(node("p", pointer, "culprit"));
  return card;
}

// The trip as a line of steps, in the order the engine checks them.
function stepsList(scene: Scene, car: Car): HTMLOListElement {
  const lane = boardLanes(scene).find((l) => l.id === car.id);
  // The two NAT-only gates show only for a trip that went through a NAT gateway.
  const viaNat = car.checks.some((c) => c.gate.startsWith("NAT subnet"));
  const shown = (lane?.stations ?? []).filter((st) => st.state !== "skipped" && (viaNat || !st.gate.startsWith("NAT subnet")));
  const list = node("ol", undefined, "steps");
  list.setAttribute("role", "list"); // list-style: none would drop it in Safari
  shown.forEach((st, i) => {
    const state = st.state as keyof typeof DOT;
    const item = node("li", undefined, `step ${state}`);
    const dot = node("span", DOT[state], "step-dot");
    dot.setAttribute("aria-hidden", "true");
    const name = stationName(st.gate, lane!.kind);
    item.append(dot);
    // The state in words, said once: "Passed" is hidden text; a stop says
    // "Stopped here" on its card and an unreached step "Not reached" below it.
    if (state === "passed") item.append(node("span", "Passed", "sr-only"));
    if (state === "stopped" && car.blocked) {
      item.append(stopCard(car, name, st.detail, [i + 1, shown.length]));
    } else {
      item.append(node("span", name, "step-name"));
      const small = state === "unreached" ? "Not reached" : st.detail;
      if (small) item.append(node("small", small));
    }
    list.append(item);
  });
  return list;
}

export function renderPanel(el: HTMLElement, car: Car | null, scene: Scene | null, sources: Project, gate: GateDetails | null = null): void {
  el.replaceChildren();
  if (gate && !car) {
    renderGate(el, gate, sources);
    return;
  }
  if (scene && scene.buildings.length === 0) {
    el.append(node("h2", "No connections yet"), node("p", "They show up here once your network has a server. Until then, hover over the map to see what each part is.", "muted"));
    return;
  }
  if (!car || !scene) {
    el.append(node("h2", "Pick a connection"), node("p", "Click a row in the table, or a red ✕ on the map.", "muted"));
    return;
  }

  const b = car.blocked;
  const verdict = node("p", undefined, b ? "verdict blocked" : "verdict ok");
  const seen = node("span", b ? "✕ Blocked" : "✓ Arrives");
  seen.setAttribute("aria-hidden", "true");
  verdict.append(seen, node("span", verdictLine(car, scene), "sr-only"));
  el.append(
    node("p", "Selected connection", "eyebrow"),
    node("h2", `${buildingLabel(scene, car.source)} → ${buildingLabel(scene, car.destination)}:${car.port}`),
    verdict,
    node("h3", "The trip, check by check", "checks-heading"),
    stepsList(scene, car),
  );
  // A stop at a check the panel has no step for still gets its card.
  if (b && !el.querySelector(".stop-card")) {
    const failed = car.checks.find((c) => !c.passed);
    el.append(stopCard(car, failed?.gate ?? "A check", failed?.detail ?? null, null));
  }
  if (!b) {
    const mark = node("div", undefined, "arrived-mark");
    mark.append(node("strong", "✓ Arrived"), node("p", "Every check on the way allows it."));
    el.append(mark);
  }
  if (b?.analogy) {
    const think = dropdown("Think of it like…");
    think.append(node("p", b.analogy));
    el.append(think);
  }
}
