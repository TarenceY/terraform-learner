// The hover card: a small floating box over the map that says what an
// element is, AWS term first and its analogy in brackets. The builders are
// pure (tested in card.test.mjs); setCard and attachHoverCard are the only
// DOM code, and replace the SVG <title> tooltips.

import { LIGHT, fenceStyle } from "./look.js";
import type { Building, City, District, Gateway, GuardRules, Scene } from "./types.js";
import { TERMS, named } from "./words.js";

export type CardContent = { title: string; rows: [label: string, value: string][]; hint: string | null };

const RULES_SHOWN = 3; // rules a direction, per group, before "+N more"

export function serverCard(scene: Scene, b: Building): CardContent {
  const d = scene.districts.find((x) => x.id === b.district);
  const aimed = scene.cars.filter((c) => c.destination === b.id);
  const reached = aimed.filter((c) => c.reachable).length;
  return {
    title: `${named("instance")} · ${b.label}`,
    rows: [
      ["Subnet", d ? `${d.label}${d.cidr ? ` · ${d.cidr}` : ""}` : "None"],
      ["Private IP", b.private_ip ?? "Not set"],
      ["Security groups (turnstile)", b.gate.groups.map((g) => g.label).join(", ") || "None"],
      ["Reached by", aimed.length === 0
        ? "No connections aimed at it"
        : `${reached} of ${aimed.length} connection${aimed.length === 1 ? "" : "s"}`],
    ],
    hint: "Click its turnstile to look inside",
  };
}

function ruleRows(label: string, rules: string[]): [string, string][] {
  if (rules.length === 0) return [[label, "nothing"]];
  const rows: [string, string][] = rules.slice(0, RULES_SHOWN).map((r) => [label, r]);
  if (rules.length > RULES_SHOWN) rows.push([label, `+${rules.length - RULES_SHOWN} more`]);
  return rows;
}

export function turnstileCard(b: Building): CardContent {
  const inn = LIGHT[b.gate.inbound];
  const out = LIGHT[b.gate.outbound];
  const groups = b.gate.groups.flatMap((g) => [...ruleRows(`${g.label} in`, g.rules_in), ...ruleRows(`${g.label} out`, g.rules_out)]);
  return {
    title: `${named("securityGroup")} · ${b.label}`,
    rows: [
      ["In", `${inn.symbol} ${inn.words}`],
      ["Out", `${out.symbol} ${out.words}`],
      ...(groups.length ? groups : [["Groups", "None, so nothing gets in or out"] as [string, string]]),
    ],
    hint: "Click to look inside",
  };
}

export function fenceCard(d: District, guards: GuardRules[]): CardContent {
  if (d.guard === null) {
    return {
      title: "Default network ACL (low fence)",
      rows: [["Subnet", d.label], ["Rules", "Lets everything through, both ways"]],
      hint: "Click to see its rules",
    };
  }
  const rules = guards.find((g) => g.id === d.guard);
  const analogy = fenceStyle(d, guards) === "metal" ? "fence" : "low fence";
  return {
    title: `Network ACL (${analogy}) · ${d.guard}`,
    rows: [
      ["Subnet", d.label],
      ["Rules", rules ? `${rules.rules_in.length} in, ${rules.rules_out.length} out` : "Unknown"],
      ...(rules?.allows_all ? [["Lets through", "Everything, both ways"] as [string, string]] : []),
    ],
    hint: "Click to see its rules",
  };
}

const ROAD_OUT: Record<string, string> = {
  "two-way": "Two-way, through the internet gateway",
  "outbound-only": "One-way, through a NAT gateway",
};

export function subnetCard(d: District): CardContent {
  return {
    title: `${named(d.public ? "publicSubnet" : "privateSubnet")} · ${d.label}`,
    rows: [
      ["CIDR", d.cidr ?? "Not set"],
      [named("routeTable"), d.exit.route_table ?? "The VPC's main route table"],
      ["Road out", (d.exit.kind && ROAD_OUT[d.exit.kind]) || "None"],
    ],
    hint: null,
  };
}

export function vpcCard(c: City): CardContent {
  return {
    title: `${named("vpc")} · ${c.label}`,
    rows: [
      ["CIDR", c.cidr ?? "Not set"],
      [named("internetGateway"), c.gate ?? "None"],
    ],
    hint: null,
  };
}

export function internetGatewayCard(c: City): CardContent {
  if (c.gate === null) {
    return {
      title: `No internet gateway (${TERMS.internetGateway.analogy})`,
      rows: [["VPC", c.label], ["Means", "No road out of this VPC to the internet"]],
      hint: null,
    };
  }
  return {
    title: `${named("internetGateway")} · ${c.gate}`,
    rows: [["VPC", c.label], ["Lets through", "Trips both ways, for subnets that route 0.0.0.0/0 here"]],
    hint: null,
  };
}

export function natGatewayCard(g: Gateway): CardContent {
  return {
    title: `${named("natGateway")} · ${g.id}`,
    rows: [
      ["Subnet", g.district ?? "None"],
      ["Lets through", "One way only: servers routed here can start trips out, but nobody outside can start one in"],
    ],
    hint: null,
  };
}

export function internetCard(): CardContent {
  return {
    title: named("internet"),
    rows: [["Reached through", "An internet gateway (town gate), or a NAT gateway (exit booth) for trips out only"]],
    hint: null,
  };
}

// A card with just a title (a road's kind, a room's door), and optional
// rows and hint (a stop mark's trips).
export function noteCard(title: string, rows: [string, string][] = [], hint: string | null = null): CardContent {
  return { title, rows, hint };
}

// Centred above the target, `gap` px away; below it when there's no room
// above; then held inside the box. All in the box's own pixels.
export function placeCard(
  target: { x: number; y: number; w: number; h: number },
  card: { w: number; h: number },
  box: { w: number; h: number },
  gap = 10,
): { x: number; y: number; below: boolean } {
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, Math.max(0, max)));
  const above = target.y - gap - card.h;
  const below = above < 0;
  const y = below ? target.y + target.h + gap : above;
  return { x: clamp(target.x + target.w / 2 - card.w / 2, box.w - card.w), y: clamp(y, box.h - card.h), below };
}

// ---- when the card shows ----

// The card's timing rules, apart from the DOM so they can be tested on a
// fake clock. A target is whatever element carries a card. The card shows
// SHOW_DELAY_MS after the pointer rests on a target, or keyboard focus
// lands on it. A press (a click, or the start of a drag-pan) closes it, and
// so does Escape; either way that target can't bring it back until the
// pointer leaves it. The focus a press brings is ignored: only keyboard
// focus shows the card. During a press nothing counts as leaving: a drag
// captures the pointer, which seems to leave and come back. And a redraw
// can put a new element under the pointer for the same thing, so targets
// are compared with ui.same. When the view moves (zoom, pan), a showing card
// moves with its target, and closes once the target is out of view.
export type HoverUi<T> = {
  show(target: T): boolean; // fills and places the card; false if it can't be shown
  hide(): void;
  later(fn: () => void, ms: number): () => void; // returns a cancel
  same?(a: T, b: T): boolean; // the same thing on the map (default: ===)
};

export type HoverController<T> = {
  over(target: T | null): void;
  out(to: T | null): void;
  focusIn(target: T | null): void;
  focusOut(): void;
  down(): void;
  up(): void;
  escape(): void;
  viewChanged(): void;
};

const SHOW_DELAY_MS = 150;

export function hoverController<T>(ui: HoverUi<T>): HoverController<T> {
  let current: T | null = null; // pending or showing
  let showing = false;
  let pressed = false;
  let dismissed: T | null = null;
  let cancel: (() => void) | null = null;
  const same = (a: T | null, b: T | null) => a === b || (a !== null && b !== null && (ui.same?.(a, b) ?? false));

  const close = () => {
    cancel?.();
    cancel = null;
    current = null;
    showing = false;
    ui.hide();
  };
  const open = (target: T) => {
    if (same(target, current)) return;
    close();
    current = target;
    cancel = ui.later(() => {
      cancel = null;
      showing = ui.show(target);
      if (!showing) close();
    }, SHOW_DELAY_MS);
  };
  const dismiss = () => {
    if (current !== null) dismissed = current;
    close();
  };

  return {
    over(target) {
      if (pressed || target === null || same(target, dismissed)) return;
      open(target);
    },
    out(to) {
      if (pressed) return;
      if (!same(to, dismissed)) dismissed = null;
      if (current !== null && !same(to, current)) close();
    },
    focusIn(target) {
      if (pressed || target === null) return;
      dismissed = null;
      open(target);
    },
    focusOut: close,
    down() {
      dismiss();
      pressed = true;
    },
    up() {
      pressed = false;
    },
    escape: dismiss,
    viewChanged() {
      if (!showing || current === null) return;
      showing = ui.show(current);
      if (!showing) close();
    },
  };
}

// ---- where the card goes ----

// The map box as the browser measures it: its border-box corner on the page
// (left, top), its border (clientLeft, clientTop), its visible inner size
// (width, height: clientWidth and clientHeight) and how far it is scrolled.
export type HostMeasure = {
  left: number; top: number; clientLeft: number; clientTop: number;
  width: number; height: number; scrollLeft: number; scrollTop: number;
};

// The card's spot inside the map box, from page measurements: placed in
// the visible area only (never the scroll size, which grows with the card
// itself), then shifted by the scroll. Null when the target is out of view.
export function cardSpot(
  host: HostMeasure,
  target: { left: number; top: number; width: number; height: number },
  card: { w: number; h: number },
): { x: number; y: number; below: boolean } | null {
  const x = target.left - host.left - host.clientLeft;
  const y = target.top - host.top - host.clientTop;
  if (x + target.width <= 0 || x >= host.width || y + target.height <= 0 || y >= host.height) return null;
  const at = placeCard({ x, y, w: target.width, h: target.height }, card, { w: host.width, h: host.height });
  return { x: at.x + host.scrollLeft, y: at.y + host.scrollTop, below: at.below };
}

// ---- DOM ----

const CARDS = new WeakMap<Element, CardContent>();

export function setCard(el: Element, content: CardContent): void {
  CARDS.set(el, content);
  el.setAttribute("data-card", "");
}

/** The card an element carries, if any (tests read it without a hover). */
export function cardOf(el: Element): CardContent | undefined {
  return CARDS.get(el);
}

function fill(card: HTMLElement, content: CardContent): void {
  const title = document.createElement("strong");
  title.className = "hover-card-title";
  title.textContent = content.title;
  const parts: Node[] = [title];
  if (content.rows.length) {
    const dl = document.createElement("dl");
    for (const [label, value] of content.rows) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      dl.append(dt, dd);
    }
    parts.push(dl);
  }
  if (content.hint) {
    const hint = document.createElement("p");
    hint.className = "hover-card-hint";
    hint.textContent = content.hint;
    parts.push(hint);
  }
  card.replaceChildren(...parts);
}

// One card for the whole map, in `host` (the positioned box round the svg).
// Returns what to call when the view moves (the camera's onChange).
export function attachHoverCard(svg: SVGSVGElement, host: HTMLElement): () => void {
  const card = document.createElement("div");
  card.className = "hover-card";
  card.setAttribute("role", "tooltip");
  card.id = "map-hover-card";
  card.hidden = true;
  host.append(card);

  let described: Element | null = null;
  const undescribe = () => {
    described?.removeAttribute("aria-describedby");
    described = null;
  };

  const control = hoverController<Element>({
    show(target) {
      const content = CARDS.get(target);
      if (!content || !target.isConnected) return false;
      fill(card, content);
      // Measured at the box's corner, so its width never depends on where
      // the last card stood.
      card.style.left = "0px";
      card.style.top = "0px";
      card.hidden = false;
      const h = host.getBoundingClientRect();
      const spot = cardSpot(
        {
          left: h.left, top: h.top, clientLeft: host.clientLeft, clientTop: host.clientTop,
          width: host.clientWidth, height: host.clientHeight, scrollLeft: host.scrollLeft, scrollTop: host.scrollTop,
        },
        target.getBoundingClientRect(),
        { w: card.offsetWidth, h: card.offsetHeight },
      );
      if (!spot) return false;
      card.style.left = `${spot.x}px`;
      card.style.top = `${spot.y}px`;
      card.classList.toggle("below", spot.below);
      undescribe();
      target.setAttribute("aria-describedby", card.id);
      described = target;
      return true;
    },
    hide() {
      card.hidden = true;
      undescribe();
    },
    later(fn, ms) {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
    // A redraw makes new elements for the same things: same card, same thing.
    same: (a, b) => {
      const x = CARDS.get(a);
      const y = CARDS.get(b);
      return x !== undefined && y !== undefined && x.title === y.title;
    },
  });

  const owner = (node: EventTarget | null) => (node instanceof Element ? node.closest("[data-card]") : null);
  svg.addEventListener("pointerover", (e) => control.over(owner(e.target)));
  svg.addEventListener("pointerout", (e) => control.out(owner(e.relatedTarget)));
  svg.addEventListener("focusin", (e) => control.focusIn(owner(e.target)));
  svg.addEventListener("focusout", () => control.focusOut());
  svg.addEventListener("pointerdown", () => control.down());
  // A drag can end anywhere on the page.
  window.addEventListener("pointerup", () => control.up());
  window.addEventListener("pointercancel", () => control.up());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") control.escape();
  });
  return () => control.viewChanged();
}
