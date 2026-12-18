// Test utility: a jsdom window installed on globalThis, for modules that touch the DOM.
import { JSDOM } from "jsdom";

function define(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

export function useDom() {
  const dom = new JSDOM("<!DOCTYPE html><body></body>", { pretendToBeVisual: true });
  const w = dom.window;
  for (const name of ["window", "document", "Node", "HTMLElement", "Element", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver"]) {
    define(name, name === "window" ? w : name === "document" ? w.document : w[name]);
  }
  define("getComputedStyle", w.getComputedStyle.bind(w));
  define("requestAnimationFrame", w.requestAnimationFrame.bind(w));
  define("cancelAnimationFrame", w.cancelAnimationFrame.bind(w));
  define("navigator", w.navigator);
  // jsdom has no layout; CodeMirror measures text ranges.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} };
  w.Range.prototype.getClientRects = () => [];
  w.Range.prototype.getBoundingClientRect = () => rect;
  return dom;
}
