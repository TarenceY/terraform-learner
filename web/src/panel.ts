// The right-hand panel, short by default. The headline says where the trip
// stopped and what stopped it; everything else (the fix, the Terraform, the
// longer explanation, every check) sits in dropdowns.

import { stationFor } from "./board.js";
import type { Car } from "./types.js";

// One plain sentence per stop, in the metro picture.
export const SHORT_WHY: Record<string, string> = {
  Subnet: "This server isn't in any subnet, so it has no station to leave from.",
  "Destination subnet": "The destination server isn't in any subnet, so there's no station to arrive at.",
  "Route table": "This subnet has no route table of its own, so there's no line out to the internet.",
  "Default route": "The route table has no 0.0.0.0/0 route: no line leaves town.",
  Gateway: "The 0.0.0.0/0 route doesn't lead to a working internet gateway.",
  "NAT subnet route": "The NAT gateway's own subnet has no route to an internet gateway, so the exit leads nowhere.",
  "NAT subnet NACL": "The network ACL on the NAT gateway's subnet blocked it, on the way through or on the way back.",
  "Same VPC": "The servers are in different VPCs: two separate metros with no link between them.",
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

export function renderPanel(el: HTMLElement, car: Car | null, sourceText: string): void {
  el.replaceChildren();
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
    verdict.append(`✕ Stopped at the ${station.aws}`, node("small", station.name));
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
      const [first, last] = b.lines;
      const pre = node("pre", undefined, "code");
      sourceText.split("\n").slice(first - 1, last).forEach((line, i) => {
        const row = node("div");
        row.append(node("span", String(first + i).padStart(4, " ") + "  ", "line-no"), document.createTextNode(line));
        pre.appendChild(row);
      });
      code.append(pre);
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
      document.createTextNode(` (${station.name}): ${check.detail}`),
    );
    list.appendChild(item);
  }
  checks.append(list);
  el.append(checks);
}
