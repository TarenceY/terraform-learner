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
      ["Subnet", d ? `${d.label}${d.cidr ? ` · ${d.cidr}` : ""}` : "none"],
      ["Private IP", b.private_ip ?? "not set"],
      ["Security groups (turnstile)", b.gate.groups.map((g) => g.label).join(", ") || "none"],
      ["Reached by", aimed.length === 0
        ? "no connections aimed at it"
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
      ...(groups.length ? groups : [["Groups", "none: nothing in or out"] as [string, string]]),
    ],
    hint: "Click to look inside",
  };
}

export function fenceCard(d: District, guards: GuardRules[]): CardContent {
  if (d.guard === null) {
    return {
      title: "Network ACL (low fence) · default",
      rows: [["Subnet", d.label], ["Rules", "lets everything through both ways"]],
      hint: "Click to see its rules",
    };
  }
  const rules = guards.find((g) => g.id === d.guard);
  const analogy = fenceStyle(d, guards) === "metal" ? "fence" : "low fence";
  return {
    title: `Network ACL (${analogy}) · ${d.guard}`,
    rows: [
      ["Subnet", d.label],
      ["Rules", rules ? `${rules.rules_in.length} in, ${rules.rules_out.length} out` : "unknown"],
      ...(rules?.allows_all ? [["Lets through", "everything, both ways"] as [string, string]] : []),
    ],
    hint: "Click to see its rules",
  };
}

const ROAD_OUT: Record<string, string> = {
  "two-way": "two-way, through the internet gateway",
  "outbound-only": "one-way, through a NAT gateway",
};

export function subnetCard(d: District): CardContent {
  return {
    title: `${named(d.public ? "publicSubnet" : "privateSubnet")} · ${d.label}`,
    rows: [
      ["CIDR", d.cidr ?? "not set"],
      [named("routeTable"), d.exit.route_table ?? "the VPC's main route table"],
      ["Road out", (d.exit.kind && ROAD_OUT[d.exit.kind]) || "none"],
    ],
    hint: null,
  };
}

export function vpcCard(c: City): CardContent {
  return {
    title: `${named("vpc")} · ${c.label}`,
    rows: [
      ["CIDR", c.cidr ?? "not set"],
      [named("internetGateway"), c.gate ?? "none"],
    ],
    hint: null,
  };
}

export function internetGatewayCard(c: City): CardContent {
  if (c.gate === null) {
    return {
      title: `No internet gateway (${TERMS.internetGateway.analogy})`,
      rows: [["VPC", c.label], ["Means", "no road out of this VPC to the internet"]],
      hint: null,
    };
  }
  return {
    title: `${named("internetGateway")} · ${c.gate}`,
    rows: [["VPC", c.label], ["Lets through", "trips both ways, for subnets that route 0.0.0.0/0 here"]],
    hint: null,
  };
}

export function natGatewayCard(g: Gateway): CardContent {
  return {
    title: `${named("natGateway")} · ${g.id}`,
    rows: [
      ["Subnet", g.district ?? "none"],
      ["Lets through", "one way: servers routed here can start trips out; nobody outside can start one in"],
    ],
    hint: null,
  };
}

export function internetCard(): CardContent {
  return {
    title: named("internet"),
    rows: [["Reached through", "an internet gateway (town gate), or a NAT gateway (exit booth) for trips out only"]],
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

// ---- DOM ----

const CARDS = new WeakMap<Element, CardContent>();
const SHOW_DELAY_MS = 150;

export function setCard(el: Element, content: CardContent): void {
  CARDS.set(el, content);
  el.setAttribute("data-card", "");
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
export function attachHoverCard(svg: SVGSVGElement, host: HTMLElement): void {
  const card = document.createElement("div");
  card.className = "hover-card";
  card.setAttribute("role", "tooltip");
  card.id = "map-hover-card";
  card.hidden = true;
  host.append(card);

  let current: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const hide = () => {
    clearTimeout(timer);
    timer = undefined;
    if (current) current.removeAttribute("aria-describedby");
    current = null;
    card.hidden = true;
  };

  const show = (target: Element) => {
    const content = CARDS.get(target);
    if (!content || !target.isConnected) return hide();
    fill(card, content);
    card.hidden = false;
    const h = host.getBoundingClientRect();
    const t = target.getBoundingClientRect();
    const at = placeCard(
      { x: t.left - h.left + host.scrollLeft, y: t.top - h.top + host.scrollTop, w: t.width, h: t.height },
      { w: card.offsetWidth, h: card.offsetHeight },
      { w: host.scrollWidth, h: host.scrollHeight },
    );
    card.style.left = `${at.x}px`;
    card.style.top = `${at.y}px`;
    card.classList.toggle("below", at.below);
    target.setAttribute("aria-describedby", card.id);
  };

  const enter = (target: Element | null) => {
    if (target === current) return;
    hide();
    if (!target) return;
    current = target;
    timer = setTimeout(() => show(target), SHOW_DELAY_MS);
  };

  const owner = (e: Event) => (e.target instanceof Element ? e.target.closest("[data-card]") : null);
  svg.addEventListener("pointerover", (e) => enter(owner(e)));
  svg.addEventListener("pointerout", (e) => {
    const to = e.relatedTarget instanceof Element ? e.relatedTarget.closest("[data-card]") : null;
    if (to !== current) enter(to);
  });
  svg.addEventListener("focusin", (e) => enter(owner(e)));
  svg.addEventListener("focusout", hide);
  svg.addEventListener("pointerdown", hide);
  svg.addEventListener("wheel", hide, { passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide();
  });
}
