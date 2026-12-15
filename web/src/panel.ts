// The right-hand panel: what happened to the selected car, why, how to fix
// it, and the Terraform lines behind the piece that stopped it.

import type { Car } from "./types.js";

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  textContent?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (textContent !== undefined) n.textContent = textContent;
  if (className) n.className = className;
  return n;
}

function short(address: string): string {
  return address === "internet" ? "the internet" : address;
}

export function renderPanel(el: HTMLElement, car: Car | null, sourceText: string): void {
  el.replaceChildren();
  if (!car) {
    el.append(
      node("h2", "Pick a car"),
      node("p", "Each car is one connection attempt. Click a car (or its red ✕) to see whether it gets through and, if not, exactly what stops it.", "muted"),
    );
    return;
  }

  el.append(node("h2", `${short(car.source)} → ${short(car.destination)}:${car.port}`));
  el.append(
    node(
      "p",
      car.reachable ? "Gets through: every check allows it." : `Stopped at: ${car.blocked?.gate}`,
      car.reachable ? "outcome ok" : "outcome blocked",
    ),
  );

  const b = car.blocked;
  if (b) {
    el.append(node("h3", "Why"), node("p", b.explanation), node("p", b.detail, "detail"));
    if (b.fix) el.append(node("h3", "Fix"), node("p", b.fix));

    if (b.subject) {
      el.append(node("h3", `The code: ${b.subject}`));
      if (b.lines) {
        const [first, last] = b.lines;
        const lines = sourceText.split("\n").slice(first - 1, last);
        const pre = node("pre", undefined, "code");
        lines.forEach((line, i) => {
          const row = node("div");
          row.append(node("span", String(first + i).padStart(4, " ") + "  ", "line-no"), document.createTextNode(line));
          pre.appendChild(row);
        });
        el.append(pre);
      } else {
        el.append(node("p", "This resource's lines couldn't be found in the text.", "muted"));
      }
    }
  }

  el.append(node("h3", "Checks, in order"));
  const list = node("ul", undefined, "checks");
  for (const check of car.checks) {
    const item = node("li", undefined, check.passed ? "pass" : "fail");
    item.append(node("span", check.passed ? "✓ " : "✗ ", "mark"), node("strong", check.gate), document.createTextNode(` — ${check.detail}`));
    list.appendChild(item);
  }
  el.append(list);
}
