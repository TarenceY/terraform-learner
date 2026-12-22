// Draws the map and everything that moves on it: the camera, the city's
// build-up, the train, the gates it passes and the server room. The page
// (main.ts) owns what is being looked at; the stage reads it through `host`
// and hands clicks back the same way.

import { BUTTON_STEP, attachCamera, refitAfterRedraw, type Box, type Camera } from "./camera.js";
import { attachHoverCard } from "./card.js";
import { TRAIN_HALT as CITY_HALT, cityBuildingBox, cityPoint, cityTrain, renderCity } from "./city.js";
import { FIXED_COLOURS, portColours } from "./colours.js";
import { byId } from "./dom.js";
import { layout, routeFor } from "./layout.js";
import { tripEnd, type TripEnd } from "./look.js";
import { TRAIN_HALT as PLAIN_HALT, plainBuildingBox, plainTrain, renderPlain } from "./plain.js";
import { roomModel } from "./room.js";
import { clearRoom, renderRoom, zoomInto } from "./roomScene.js";
import { gateMoments, runTrain, shouldAnimate, trainDuration } from "./train.js";
import type { Car, Scene } from "./types.js";
import {
  clickBuilding,
  clickStop,
  inspectGate,
  leaveRoom,
  loadMapMode,
  lookInsideTarget,
  networkKey,
  openRoom,
  saveMapMode,
  shouldAutoZoom,
  type MapMode,
  type View,
} from "./view.js";

export interface StageHost {
  scene(): Scene | null;
  view(): View;
  setView(view: View): void;
  hovered(): string | null;
  setHovered(id: string | null): void;
  selectedCar(): Car | null;
  networkName(): string | null; // the example's name, if one is shown
  stopPicked(): void; // a stop on the map was clicked
  redraw(): void; // draw the whole page again
}

export interface Stage {
  drawMap(): void;
  clear(): void; // nothing to draw: an empty map
  showReplay(show: boolean): void;
  busy(): boolean; // a train is running
  drawnRoute(): string | null; // the trip the map shows now
  fitNext(): void; // the next draw fits the whole map
  escape(): void; // Escape was pressed; call before changing the view
}

export function createStage(host: StageHost): Stage {
  const svg = document.getElementById("map") as unknown as SVGSVGElement;
  // One floating card for whatever the pointer or keyboard is on (card.ts);
  // it moves with the view, so the camera tells it.
  const cardFollowsView = attachHoverCard(svg, svg.closest(".map-scroll") as HTMLElement);
  const modeButtons: Record<MapMode, HTMLButtonElement> = { city: byId("mode-city"), plain: byId("mode-plain") };
  const replay = byId<HTMLButtonElement>("replay");
  const zoomIn = byId<HTMLButtonElement>("zoom-in");
  const zoomOut = byId<HTMLButtonElement>("zoom-out");
  const zoomFit = byId<HTMLButtonElement>("zoom-fit");

  let drawnKey: string | null = null; // networkKey of the last drawn map
  let buildTimer: number | undefined;
  let mapMode: MapMode = "city";
  // The train: the selected trip it last ran for, whether Replay was pressed
  // since the last draw, and how to stop a run that's under way.
  let lastAnimated: string | null = null;
  let replayPressed = false;
  let stopTrain: (() => void) | null = null;
  let gateTimers: number[] = []; // the turnstile spins and barrier drops of a run
  let drawnRoute: string | null = null; // the trip the map shows now
  // A run the person started (a pick or Replay) whose story hasn't been told
  // yet: the trip's id from the run's start until it ends in its own time,
  // another trip is picked, or Escape. A redraw that cuts the run short
  // (typing) still opens the room when it draws that trip again.
  let storyPending: string | null = null;
  // The map's zoom and pan. It fits the whole drawing on page load, on
  // picking an example and on the 3D | 2D switch (and on Fit); every
  // other redraw, typing included, keeps the view.
  let camera: Camera | null = null;
  let fitNext = true;
  // The server room (roomScene.ts) is drawn in the same svg as the map. The
  // room the svg shows now; the map view it was zoomed in from, which
  // leaving goes back to; a zoom under way; a room just left by Back or
  // Escape (it zooms back out and gives focus back to that turnstile); and
  // a room Replay closed, to open again once the replayed run ends.
  let roomShown: string | null = null;
  let zoomedFrom: { box: Box; mode: MapMode } | null = null;
  let stopZoom: (() => void) | null = null;
  let leaving: string | null = null;
  let replayRoom: { carId: string | null; room: string } | null = null;
  const ZOOM_MS = 600;
  const BUILD_MS = 1600; // the city's build-up (style.css) plus a margin
  const SVG_NS = "http://www.w3.org/2000/svg";

  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // The browser's storage, or null where it's blocked.
  function local(): Storage | null {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  // Whether this draw builds the city: only when the network is new, in City,
  // with motion allowed. The key is recorded whatever the mode, so switching
  // to City later doesn't build a map already seen. The build is finished by
  // a timer, a click or a key (class `built`); a redraw during it carries no
  // build classes, so it lands finished.
  function trackBuild(current: Scene): boolean {
    const key = networkKey(current, host.networkName());
    const build = key !== drawnKey && mapMode === "city" && !reducedMotion();
    drawnKey = key;
    window.clearTimeout(buildTimer);
    svg.classList.toggle("built", !build);
    if (build) buildTimer = window.setTimeout(finishBuild, BUILD_MS);
    return build;
  }

  function finishBuild(): void {
    window.clearTimeout(buildTimer);
    svg.classList.add("built");
  }

  function drawMap(): void {
    const scene = host.scene();
    const view = host.view();
    if (!scene) return;
    stopTrain?.();
    stopTrain = null;
    gateTimers.forEach(clearTimeout);
    gateTimers = [];
    const wasZooming = stopZoom !== null;
    stopZoom?.();
    stopZoom = null;
    svg.classList.remove("train-running", "zooming");
    if (view.selected === null) lastAnimated = null;
    if (view.room) replayRoom = null;
    if (view.room || storyPending !== view.selected) storyPending = null;
    // A redraw (typing, the 3D | 2D switch) keeps the room open, in its
    // finished state, with the camera where it was.
    if (view.room && roomShown === view.room) {
      drawRoom(false);
      return;
    }
    if (roomShown) clearRoom(svg);
    roomShown = null;
    const current = scene;
    const lay = layout(current);
    const build = trackBuild(current);
    const routeId = host.hovered() ?? view.selected;
    const routeCar = current.cars.find((c) => c.id === routeId);
    drawnRoute = routeCar?.id ?? null;
    const render = mapMode === "city" ? renderCity : renderPlain;
    const drawn = render(svg, current, lay, {
      build,
      highlight: view.filter?.kind === "building" ? view.filter.buildingId : null,
      route: routeCar ? { carId: routeCar.id, colour: portColours(current)[routeCar.port] ?? FIXED_COLOURS[443] } : null,
      onBuildingClick: (id) => {
        host.setView(clickBuilding(host.view(), id));
        host.redraw();
      },
      onStopClick: (ids) => {
        host.setView(clickStop(host.view(), ids));
        host.stopPicked();
        host.redraw();
      },
      onInspect: (target) => {
        host.setView(inspectGate(host.view(), target, current));
        host.setHovered(null);
        host.redraw();
      },
    });
    frame(drawn);
    if (leaving) backOut(lay, leaving);

    // A room to open: a turnstile was clicked, or a redraw cut a zoom short.
    if (view.room) {
      lastAnimated = view.selected;
      enterRoom(lay, view.room, !wasZooming && !reducedMotion(), true);
      return;
    }

    // The train is on the selected trip only (not one previewed by hovering a
    // lane). It runs only when the trip is newly picked or Replay was pressed:
    // a redraw from typing shows the finished route with the train parked.
    if (view.selected === null) lastAnimated = null;
    const hovered = host.hovered();
    if (hovered !== null && hovered !== view.selected) return;
    const replayNow = replayPressed;
    replayPressed = false;
    const animate = shouldAnimate(lastAnimated, view.selected, replayNow);
    lastAnimated = view.selected;
    const route = routeCar ? routeFor(lay, routeCar.id) : null;
    if (!route) return;
    if (animate) storyPending = view.selected;
    const place =
      mapMode === "city" ? cityTrain(svg, lay, route.reached, route.stopped) : plainTrain(svg, route.reached, route.stopped);
    const duration = trainDuration(route.reached, reducedMotion());
    // Otherwise (a redraw, or reduced motion) the train is parked at its end
    // and the route is drawn complete, just as a finished run leaves it.
    // A newly picked trip with reduced motion has run its course (started),
    // and so has a run a redraw cut short (storyPending); a redraw of a run
    // that already told its story hasn't.
    if (!animate || duration === 0) {
      place(1);
      // The finished state: the barrier already down, nothing spinning.
      if (routeCar && route.stopped) dropBarrier(lay, tripEnd(routeCar, current), false);
      afterRun(lay, animate || storyPending === view.selected);
      return;
    }
    svg.classList.add("train-running");
    if (routeCar) scheduleGates(lay, routeCar, duration);
    stopTrain = runTrain(duration, (t) => {
      place(t);
      if (t >= 1) {
        svg.classList.remove("train-running");
        stopTrain = null;
        afterRun(lay, true);
      }
    });
  }

  // Turnstiles spin as the train reaches them, and the stopping gate's barrier
  // drops just before the ✕ shows, on timers from the run's start. drawMap
  // cancels them with the run (the redraw it begins is its own clean slate).
  const SPIN_MS = 400;
  const DROP_MS = 250;
  function scheduleGates(lay: ReturnType<typeof layout>, car: Car, duration: number): void {
    const scene = host.scene();
    if (!scene) return;
    const end = tripEnd(car, scene);
    const halt = mapMode === "city" ? CITY_HALT : PLAIN_HALT;
    const spinning = new Map<string, string>([
      ["door", car.source],
      ["destDoor", car.destination],
    ]);
    for (const m of gateMoments(lay.paths[car.id], end, halt)) {
      const at = Math.max(0, m.t * duration - (m.kind === "drop" ? DROP_MS : 0));
      const apply = (): void => {
        if (m.kind === "spin") {
          const id = spinning.get(m.role);
          if (id) svg.querySelector(`.turnstile[data-building="${CSS.escape(id)}"]`)?.classList.add("spin");
        } else {
          dropBarrier(lay, end);
        }
      };
      gateTimers.push(window.setTimeout(apply, at));
    }
  }

  // The barrier at the gate the trip stopped at: a red bar that falls across
  // the turnstile's box, or across the fence's gap. Both views, one class.
  // `animated` false draws it already down (a finished or reduced-motion map).
  function dropBarrier(lay: ReturnType<typeof layout>, end: TripEnd, animated = true): void {
    const bar = (parent: Element, x1: number, y1: number, x2: number, y2: number): void => {
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", x1.toFixed(1));
      line.setAttribute("y1", y1.toFixed(1));
      line.setAttribute("x2", x2.toFixed(1));
      line.setAttribute("y2", y2.toFixed(1));
      line.setAttribute("class", "gate-bar");
      parent.appendChild(line);
      if (animated) parent.classList.add("drop");
    };
    if (end.kind === "turnstile") {
      const g = svg.querySelector(`.turnstile[data-building="${CSS.escape(end.buildingId)}"]`);
      const box = g?.querySelector<SVGGraphicsElement>(".turnstile-box");
      if (!g || !box) return;
      const r = box.getBBox();
      bar(g, r.x - 4, r.y + r.height / 2, r.x + r.width + 4, r.y + r.height / 2);
    } else if (end.kind === "fence") {
      const gap = lay.guards[end.districtId];
      const groups = svg.querySelectorAll(`.fence[data-district="${CSS.escape(end.districtId)}"]`);
      const g = groups[groups.length - 1]; // the front half in the city view
      if (!gap || !g) return;
      const half = 12;
      if (mapMode === "city") {
        const a = cityPoint({ x: gap.x - half, y: gap.y }, 26);
        const b = cityPoint({ x: gap.x + half, y: gap.y }, 26);
        bar(g, a.x, a.y, b.x, b.y);
      } else {
        bar(g, gap.x - half, gap.y, gap.x + half, gap.y);
      }
    }
  }

  // The map run is over, or a redraw parked the train. Only a run the
  // person started (a pick or Replay) opens a room, whether it ended in its
  // own time or a redraw cut it short: a trip stopped at a security group
  // zooms into that server. A redraw of a run whose story was already told
  // never opens one. A trip that arrives gets the "Look inside" hint,
  // pulsing only after a run.
  function afterRun(lay: ReturnType<typeof layout>, started: boolean): void {
    storyPending = null;
    const scene = host.scene();
    const view = host.view();
    if (!scene) return;
    const car = host.selectedCar();
    const again = replayRoom && replayRoom.carId === view.selected ? replayRoom.room : null;
    replayRoom = null;
    const target = started ? (again ?? shouldAutoZoom(view, car, scene)) : null;
    if (target) {
      host.setView(openRoom(view, target));
      enterRoom(lay, target, !reducedMotion(), true);
      return;
    }
    if (car) showHint(car, started);
  }

  // Focus never leaves the editor (or any form field) by itself.
  function typing(): boolean {
    const a = document.activeElement;
    return (
      a instanceof HTMLTextAreaElement ||
      a instanceof HTMLInputElement ||
      a instanceof HTMLSelectElement ||
      (a instanceof Element && a.closest(".cm-editor") !== null)
    );
  }

  // The pulsing turnstile and its "Look inside" label. Only the run that
  // just ended pulses; a redraw shows the label, settled.
  function showHint(car: Car, pulse: boolean): void {
    const id = lookInsideTarget(car);
    const g = id ? svg.querySelector<SVGGElement>(`.turnstile[data-building="${CSS.escape(id)}"]`) : null;
    if (!g) return;
    g.classList.add("look-inside");
    if (!pulse) g.classList.add("settled");
    const box = (g.querySelector(".turnstile-box") as SVGGraphicsElement | null)?.getBBox();
    if (!box) return;
    const label = document.createElementNS(SVG_NS, "text");
    label.setAttribute("x", (box.x + box.width + 5).toFixed(1));
    label.setAttribute("y", (box.y + box.height / 2 + 4).toFixed(1));
    label.setAttribute("class", "look-inside-label");
    // A hint that faded out when fitted would hint at nothing, so it stays
    // drawn at any zoom, like the ✕ marks.
    label.setAttribute("data-keep", "");
    label.textContent = "Look inside";
    // The words open the room too: a click on them is a click on the
    // turnstile. The label stays on top of the map (the svg's last child).
    label.addEventListener("click", (event) => {
      event.stopPropagation();
      g.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    svg.appendChild(label);
  }

  // Flies the map's camera into the server's building, lifting its roof (City),
  // then draws its room. Without animation, the room is drawn at once.
  // `focus`: the room opens from a person's action, so Back takes the focus.
  function enterRoom(lay: ReturnType<typeof layout>, id: string, animate: boolean, focus: boolean): void {
    if (!camera) return;
    zoomedFrom = { box: camera.get(), mode: mapMode };
    if (!animate) {
      drawRoom(false, focus);
      return;
    }
    const to = mapMode === "city" ? cityBuildingBox(lay, id) : plainBuildingBox(lay, id);
    svg.querySelector(`.building[data-building="${CSS.escape(id)}"]`)?.classList.add("lifting");
    svg.classList.add("zooming");
    stopZoom = zoomInto(svg, camera.get(), to, ZOOM_MS, () => {
      stopZoom = null;
      svg.classList.remove("zooming");
      drawRoom(true, focus);
    });
  }

  // Draws the open room. A room that just opened fits, plays its story if
  // `play`, and takes the focus if `focus` (unless the person is typing); a
  // redraw lands finished and keeps the view.
  function drawRoom(play: boolean, focus = false): void {
    const scene = host.scene();
    const view = host.view();
    if (!scene || !view.room || !camera) return;
    const opened = roomShown !== view.room;
    const model = roomModel(scene, view.room, host.selectedCar());
    const bounds = renderRoom(svg, model, { reduced: !play || reducedMotion(), onBack: leave });
    roomShown = view.room;
    camera.setContent(bounds);
    if (opened) {
      camera.fit();
      if (focus && !typing()) svg.querySelector<SVGGElement>(".room-back")?.focus();
    } else {
      camera.set(camera.get());
    }
  }

  // Back to the city (the button, or the first Escape).
  function leave(): void {
    const view = host.view();
    if (!view.room) return;
    leaving = view.room;
    host.setView(leaveRoom(view));
    host.setHovered(null);
    host.redraw();
  }

  // After leaving: the map zooms back out from the building to the view it
  // was zoomed in from (a cut with reduced motion), and the server's
  // turnstile gets the focus back.
  function backOut(lay: ReturnType<typeof layout>, id: string): void {
    leaving = null;
    if (camera && !reducedMotion() && lay.buildings.some((b) => b.id === id)) {
      const to = camera.get();
      const from = mapMode === "city" ? cityBuildingBox(lay, id) : plainBuildingBox(lay, id);
      stopZoom = zoomInto(svg, from, to, ZOOM_MS, () => {
        stopZoom = null;
        camera?.set(to);
      });
    }
    if (!typing()) svg.querySelector<SVGGElement>(`.turnstile[data-building="${CSS.escape(id)}"]`)?.focus();
  }

  // Points the camera at what was just drawn: fitted for a new scene, else
  // the kept view, unless the drawing moved away from it entirely.
  function frame(drawn: Box): void {
    if (!camera) {
      camera = attachCamera(svg, drawn, () => cardFollowsView());
      fitNext = false;
      return;
    }
    const old = camera.content();
    camera.setContent(drawn);
    // Back from a room (or a zoom into one cut short): the view from before.
    const back = zoomedFrom;
    zoomedFrom = null;
    if (back && !fitNext && back.mode === mapMode) camera.set(back.box);
    else if (refitAfterRedraw(camera.get(), old, drawn, camera.viewport(), fitNext)) camera.fit();
    else camera.set(camera.get());
    fitNext = false;
  }

  function setMapMode(mode: MapMode): void {
    mapMode = mode;
    for (const [m, button] of Object.entries(modeButtons)) button.setAttribute("aria-pressed", String(m === mode));
  }

  // The map toolbar.
  const storage = local();
  setMapMode(storage ? loadMapMode(storage) : "city");
  for (const [m, button] of Object.entries(modeButtons) as [MapMode, HTMLButtonElement][]) {
    button.addEventListener("click", () => {
      if (m === mapMode) return;
      setMapMode(m);
      fitNext = true;
      try {
        if (storage) saveMapMode(storage, m);
      } catch {
        // storage full or blocked: the pick lasts for this page only
      }
      drawMap();
    });
  }
  svg.addEventListener("pointerdown", finishBuild, true);
  window.addEventListener("keydown", finishBuild);
  zoomIn.addEventListener("click", () => camera?.zoomBy(BUTTON_STEP));
  zoomOut.addEventListener("click", () => camera?.zoomBy(1 / BUTTON_STEP));
  zoomFit.addEventListener("click", () => camera?.fit());
  // With a room open, Replay plays it all again: the map run, the zoom,
  // then the room's story.
  replay.addEventListener("click", () => {
    replayPressed = true;
    const view = host.view();
    if (view.room) {
      replayRoom = { carId: view.selected, room: view.room };
      host.setView({ ...view, room: null });
    }
    drawMap();
  });

  return {
    drawMap,
    clear() {
      clearRoom(svg);
      roomShown = null;
      svg.replaceChildren();
    },
    showReplay(show) {
      replay.hidden = !show;
    },
    busy: () => stopTrain !== null,
    drawnRoute: () => drawnRoute,
    fitNext() {
      fitNext = true;
    },
    escape() {
      leaving = host.view().room;
      storyPending = null;
    },
  };
}
