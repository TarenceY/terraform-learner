// The map's camera: it opens fitted, zooms from fitted up to 4x the 100%
// size, and pans, all by changing the SVG's viewBox. The drawing itself
// never changes, so the renderers (and their 100%-scale overlap tests) know
// nothing about zoom. Everything here is pure apart from fadeLabels() and
// attachCamera(), which wire it to an <svg> on the page; City, Plain and
// the server room all share it.

import { MIN_FONT_PX } from "./look.js";

export type Box = { x: number; y: number; w: number; h: number };
export type Size = { w: number; h: number };
type Limits = { minW: number; maxW: number };

export const MAX_ZOOM = 4; // the closest view, as a multiple of the 100% size
export const DRAG_PX = 4; // a pointer that moves less than this is a click
export const BUTTON_STEP = 1.5; // one press of + or −

// A viewBox with the viewport's shape that holds `content` plus `margin`
// all round, centred on it.
export function fit(content: Box, viewport: Size, margin = 16): Box {
  const needW = content.w + 2 * margin;
  const needH = content.h + 2 * margin;
  const aspect = viewport.w / viewport.h;
  const w = Math.max(needW, needH * aspect);
  const h = w / aspect;
  const cx = content.x + content.w / 2;
  const cy = content.y + content.h / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

// Zooms by `factor` (above 1 zooms in) so that `focus` stays at the same
// spot on screen. The width is clamped to the limits; the shape is kept.
export function zoomAt(view: Box, factor: number, focus: { x: number; y: number }, limits: Limits): Box {
  const w = Math.min(limits.maxW, Math.max(limits.minW, view.w / factor));
  const s = w / view.w;
  const h = view.h * s;
  return { x: focus.x - (focus.x - view.x) * s, y: focus.y - (focus.y - view.y) * s, w, h };
}

// Moves the view so the drawing follows a pointer that moved by (dx, dy)
// screen pixels, on a viewport viewportW pixels wide.
export function panBy(view: Box, dxScreen: number, dyScreen: number, viewportW: number): Box {
  const k = view.w / viewportW;
  return { ...view, x: view.x - dxScreen * k, y: view.y - dyScreen * k };
}

// Fitted is the furthest out; 4x the 100% size the closest. A drawing so
// small that fitting it is already closer than 4x can't zoom at all.
export function limitsFor(content: Box, viewport: Size): Limits {
  const maxW = fit(content, viewport).w;
  return { minW: Math.min(viewport.w / MAX_ZOOM, maxW), maxW };
}

// Screen pixels per drawing unit: 1 at 100%.
export function pxPerUnit(view: Box, viewportW: number): number {
  return viewportW / view.w;
}

// Whether two boxes share some area (touching edges don't count).
export function overlaps(a: Box, b: Box): boolean {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0;
}

// After a redraw drew `next` where `old` was: fit again, or keep the view?
// Fit when asked to (fitNext), when the view no longer shows any of the
// drawing, or when it was the fitted view of the old drawing and the
// drawing changed (a VPC added by typing), the same rule as a resize. A
// view the person zoomed into is kept.
export function refitAfterRedraw(view: Box, old: Box, next: Box, viewport: Size, fitNext: boolean): boolean {
  if (fitNext || !overlaps(view, next)) return true;
  const same = old.x === next.x && old.y === next.y && old.w === next.w && old.h === next.h;
  const sized = viewport.w > 0 && viewport.h > 0;
  return !same && sized && view.w >= limitsFor(old, viewport).maxW * (1 - 1e-6);
}

// Keeps the view's centre over the content, so a drag can't lose the map.
export function keepInside(view: Box, content: Box): Box {
  const cx = Math.min(content.x + content.w, Math.max(content.x, view.x + view.w / 2));
  const cy = Math.min(content.y + content.h, Math.max(content.y, view.y + view.h / 2));
  return { ...view, x: cx - view.w / 2, y: cy - view.h / 2 };
}

// Text of this font size fades out at this zoom: it would draw under 11px.
export function fades(fontPx: number, px: number): boolean {
  return fontPx * px < MIN_FONT_PX - 1e-9;
}

// Fades every label that would draw under 11px on screen, and brings it
// back once it wouldn't. Text marked data-keep (and everything inside it)
// always stays. Each text's font size is read once per drawing. Zooming
// fades smoothly (CSS); a fresh drawing lands already faded: reading its
// font sizes forces a style pass at full opacity, so its transitions are
// held off (.no-anim) until its faded style has been applied.
export function fadeLabels(svg: SVGSVGElement, px: number): void {
  let fresh = false;
  for (const node of svg.querySelectorAll<SVGTextElement | SVGTSpanElement>("text, tspan")) {
    if (node.closest("[data-keep]")) continue;
    let fs = Number(node.dataset.fs);
    if (!fs) {
      if (!fresh) svg.classList.add("no-anim");
      fresh = true;
      fs = parseFloat(getComputedStyle(node).fontSize) || MIN_FONT_PX;
      node.dataset.fs = String(fs);
    }
    node.classList.toggle("faded", fades(fs, px));
  }
  if (fresh) {
    svg.getBoundingClientRect(); // apply the faded style with transitions off
    svg.classList.remove("no-anim");
  }
}

export type Camera = {
  fit(): void;
  zoomBy(f: number): void;
  get(): Box;
  set(v: Box): void;
  // The drawing the limits follow now, and the map's size on screen.
  content(): Box;
  viewport(): Size;
  // A redraw drew new content: the limits follow it, the view stays.
  setContent(content: Box): void;
};

// Wires zoom and pan to an <svg> that fills its box: Ctrl + wheel (also a
// trackpad pinch) zooms around the pointer, a plain wheel scrolls the page,
// a drag pans, two fingers pinch. A drag of DRAG_PX or more swallows the
// click that ends it, so it never opens a turnstile or a ✕ badge; a smaller
// one is a click. Every change sets the viewBox, the --px variable and the
// label fades, then tells onChange.
export function attachCamera(svg: SVGSVGElement, content: Box, onChange: (view: Box) => void): Camera {
  let box = content;
  let view: Box | null = null;
  let pendingFit = false; // asked to fit while the map had no size yet

  const viewport = (): Size => {
    const r = svg.getBoundingClientRect();
    return { w: r.width, h: r.height };
  };
  const sized = (vp: Size) => vp.w > 0 && vp.h > 0;

  const apply = (v: Box) => {
    const vp = viewport();
    view = v;
    svg.setAttribute("viewBox", `${v.x.toFixed(2)} ${v.y.toFixed(2)} ${v.w.toFixed(2)} ${v.h.toFixed(2)}`);
    if (sized(vp)) {
      const px = pxPerUnit(v, vp.w);
      svg.style.setProperty("--px", px.toFixed(4));
      fadeLabels(svg, px);
    }
    onChange(v);
  };

  // The view with the viewport's current shape, inside the limits and over
  // the content.
  const settle = (v: Box): Box => {
    const vp = viewport();
    const limits = limitsFor(box, vp);
    const w = Math.min(limits.maxW, Math.max(limits.minW, v.w));
    const h = (w * vp.h) / vp.w;
    const cx = v.x + v.w / 2;
    const cy = v.y + v.h / 2;
    return keepInside({ x: cx - w / 2, y: cy - h / 2, w, h }, box);
  };

  const doFit = () => {
    const vp = viewport();
    pendingFit = !sized(vp);
    apply(pendingFit ? { ...box } : fit(box, vp));
  };

  const set = (v: Box) => {
    if (!sized(viewport())) {
      apply(v);
      return;
    }
    apply(settle(v));
  };

  // Drawing coordinates under a point on screen.
  const toView = (clientX: number, clientY: number) => {
    const r = svg.getBoundingClientRect();
    const v = view ?? box;
    return { x: v.x + ((clientX - r.left) / r.width) * v.w, y: v.y + ((clientY - r.top) / r.height) * v.h };
  };

  const zoomAround = (factor: number, clientX: number, clientY: number) => {
    if (!view || !sized(viewport())) return;
    set(zoomAt(view, factor, toView(clientX, clientY), limitsFor(box, viewport())));
  };

  svg.addEventListener(
    "wheel",
    (event) => {
      if (!event.ctrlKey) return; // a plain wheel scrolls the page
      event.preventDefault();
      const dy = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
      zoomAround(Math.pow(2, -Math.max(-200, Math.min(200, dy)) / 200), event.clientX, event.clientY);
    },
    { passive: false },
  );

  // Pointers down on the map: one drags, two pinch.
  const pointers = new Map<number, { x: number; y: number }>();
  let start: { x: number; y: number } | null = null;
  let dragging = false;
  let swallowClick = false;
  let pinch: { dist: number; mid: { x: number; y: number } } | null = null;

  const pinchState = () => {
    const [a, b] = [...pointers.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };

  svg.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      start = { x: event.clientX, y: event.clientY };
      dragging = false;
      swallowClick = false;
    } else if (pointers.size === 2) {
      pinch = pinchState();
      dragging = true; // a pinch never ends in a click
    }
  });

  svg.addEventListener("pointermove", (event) => {
    const last = pointers.get(event.pointerId);
    if (!last || !view) return;
    const now = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, now);
    if (pointers.size >= 2 && pinch) {
      const next = pinchState();
      const vp = viewport();
      let v = panBy(view, next.mid.x - pinch.mid.x, next.mid.y - pinch.mid.y, vp.w);
      if (pinch.dist > 0) {
        const r = svg.getBoundingClientRect();
        const focus = { x: v.x + ((next.mid.x - r.left) / r.width) * v.w, y: v.y + ((next.mid.y - r.top) / r.height) * v.h };
        v = zoomAt(v, next.dist / pinch.dist, focus, limitsFor(box, vp));
      }
      pinch = next;
      set(v);
      return;
    }
    if (!start) return;
    if (!dragging && Math.hypot(now.x - start.x, now.y - start.y) >= DRAG_PX) {
      dragging = true;
      svg.setPointerCapture?.(event.pointerId);
      svg.classList.add("panning");
    }
    if (dragging) set(panBy(view, now.x - last.x, now.y - last.y, viewport().w));
  });

  const release = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      swallowClick = dragging;
      dragging = false;
      start = null;
      svg.classList.remove("panning");
    }
  };
  svg.addEventListener("pointerup", release);
  svg.addEventListener("pointercancel", release);

  // Runs before the turnstile's, fence's or badge's own click handler (it
  // is on their ancestor, in the capture phase), so a drag never opens one.
  svg.addEventListener(
    "click",
    (event) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.stopPropagation();
      event.preventDefault();
    },
    true,
  );

  // A new size (the code pane hidden, the window resized): a view zoomed
  // all the way out fits again; any other keeps its centre and width, in
  // the new shape.
  if (typeof ResizeObserver !== "undefined") {
    let lastVp = viewport();
    new ResizeObserver(() => {
      const vp = viewport();
      if (!sized(vp)) return;
      const wasOut = sized(lastVp) && !!view && view.w >= limitsFor(box, lastVp).maxW * (1 - 1e-6);
      lastVp = vp;
      if (pendingFit || !view || wasOut) doFit();
      else set(view);
    }).observe(svg);
  }

  doFit();
  return {
    fit: doFit,
    zoomBy(f: number) {
      if (!view) return;
      const r = svg.getBoundingClientRect();
      zoomAround(f, r.left + r.width / 2, r.top + r.height / 2);
    },
    get: () => ({ ...(view ?? box) }),
    set,
    content: () => ({ ...box }),
    viewport,
    setContent(next: Box) {
      box = next;
    },
  };
}
