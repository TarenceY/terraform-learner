// The home page's picture: the real 3D map (city.ts), drawn once at build
// time in jsdom and saved as plain SVG. The home page runs no script, so the
// picture carries nothing to click, focus or hover: it is one image with one
// label. Run after `tsc`, which writes dist/js.
import { JSDOM } from "jsdom";
import { layout } from "./dist/js/layout.js";
import { renderCity } from "./dist/js/city.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const GLOBALS = ["window", "document", "Node", "Element", "HTMLElement", "SVGElement"];
// What makes a part of the map a control, or a thing a screen reader names.
const INTERACTIVE = ["tabindex", "focusable", "data-card", "role", "aria-label"];

// The markup of one <svg> showing `scene` in 3D, labelled `label`.
export function cityMapSvg(scene, label) {
  const { window } = new JSDOM("<!DOCTYPE html><body></body>");
  const saved = GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const name of GLOBALS) {
    Object.defineProperty(globalThis, name, { value: name === "window" ? window : window[name], configurable: true, writable: true });
  }
  try {
    const svg = window.document.createElementNS(SVG_NS, "svg");
    window.document.body.append(svg);
    renderCity(svg, scene, layout(scene), {
      onBuildingClick() {},
      onStopClick() {},
      onInspect() {},
      highlight: null,
      route: null,
    });
    for (const el of [svg, ...svg.querySelectorAll("*")]) {
      for (const name of INTERACTIVE) el.removeAttribute(name);
    }
    svg.querySelector("#train")?.remove(); // the train layer: empty, and nothing moves here
    // The words in the town are drawn, not read out: the root's label says it all.
    for (const layer of svg.children) layer.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "iso home-map");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label); // outerHTML escapes it
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    return svg.outerHTML;
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    window.close();
  }
}
