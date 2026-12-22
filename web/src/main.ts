// Page wiring for both explorer pages, told apart by <body data-page>.
// "yours" (Your Terraform): an editable editor holding a draft kept in this
// tab; the engine re-runs 300 ms after the last keystroke, and while the
// text is blank a starting card shows instead of a map. "examples": one of
// the built-in examples, read-only, picked from the header or the address's
// #<name>, with "Copy to edit" making it the draft on Your Terraform. On an
// error the last good map stays on screen with a banner saying what's wrong.

import { changeLine, nextFlips, type Flip } from "./changes.js";
import { renderConnections } from "./connections.js";
import { attachHoverCard } from "./card.js";
import { createEditor } from "./editor.js";
import { highlightFor, sameProject } from "./highlight.js";
import { errorMessage } from "./errors.js";
import { renderFileBar } from "./filebar.js";
import { fromEntries, fromFileList, importPicked, type EntryLike, type Imported } from "./importer.js";
import { addFile, deleteFile, filesIn, moduleDirs } from "./project.js";
import { BUTTON_STEP, attachCamera, refitAfterRedraw, type Box, type Camera } from "./camera.js";
import { FIXED_COLOURS, portColours } from "./colours.js";
import { loadEngine, type Engine } from "./engine.js";
import { TRAIN_HALT as CITY_HALT, cityBuildingBox, cityPoint, cityTrain, renderCity } from "./city.js";
import { layout, routeFor } from "./layout.js";
import { TRAIN_HALT as PLAIN_HALT, plainBuildingBox, plainTrain, renderPlain } from "./plain.js";
import { roomModel } from "./room.js";
import { copyNeedsConfirm, exampleFromHash, hashFor, legacyExampleRedirect, loadProject, saveProject, showStartCard, type Example, type Page } from "./sources.js";
import { clearRoom, renderRoom, zoomInto } from "./roomScene.js";
import { gateDetails, renderPanel } from "./panel.js";
import { tripEnd, type TripEnd } from "./look.js";
import type { Car, EngineError, Probe, Project, Scene } from "./types.js";
import { gateMoments, runTrain, shouldAnimate, trainDuration } from "./train.js";
import { versioned } from "./version.js";
import {
  clickBuilding,
  clickStop,
  filterTrips,
  inspectGate,
  leaveRoom,
  loadMapMode,
  networkKey,
  lookInsideTarget,
  openRoom,
  pickTrip,
  pressEscape,
  reconcile,
  saveMapMode,
  selectTrip,
  shouldAutoZoom,
  type MapMode,
  type View,
} from "./view.js";

const DEBOUNCE_MS = 300;

function $<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
}

const page = document.body.dataset.page as Page;
// An old explore.html#example=<name> link belongs on Examples; go before the
// page sets anything up, so Your Terraform doesn't flash.
const legacyTarget = page === "yours" ? legacyExampleRedirect(location.hash) : null;
const movedAway = legacyTarget !== null;
if (legacyTarget) location.replace(legacyTarget);
// Only Examples has the picker; only Your Terraform has the starting card.
const pick = document.getElementById("source-pick") as HTMLSelectElement | null;
const startCard = document.getElementById("start-card");
const filebar = $<HTMLElement>("filebar");
const importInput = document.getElementById("import-input") as HTMLInputElement | null;
const copyToEdit = $<HTMLButtonElement>("copy-to-edit");
const readOnlyNote = $<HTMLElement>("read-only-note");
const svg = document.getElementById("map") as unknown as SVGSVGElement;
// One floating card for whatever the pointer or keyboard is on (card.ts);
// it moves with the view, so the camera tells it.
const cardFollowsView = attachHoverCard(svg, svg.closest(".map-scroll") as HTMLElement);
const panel = $<HTMLElement>("panel");
const banner = $<HTMLDivElement>("banner");
const notes = $<HTMLDivElement>("notes");
const toggleCode = $<HTMLButtonElement>("toggle-code");
const showCode = $<HTMLButtonElement>("show-code");
const mainEl = document.querySelector("main") as HTMLElement;
// The connections table under the map ("Add a connection" follows it in the page).
const connectionsBody = ((): HTMLElement => {
  const found = document.querySelector<HTMLElement>("#connections .connections-body");
  if (!found) throw new Error("missing #connections .connections-body");
  return found;
})();
const changes = $<HTMLElement>("changes");
const status = $<HTMLDivElement>("status");
const form = $<HTMLFormElement>("custom");
const customSource = $<HTMLSelectElement>("custom-source");
const customDest = $<HTMLSelectElement>("custom-destination");
const customPort = $<HTMLInputElement>("custom-port");
const modeButtons: Record<MapMode, HTMLButtonElement> = { city: $("mode-city"), plain: $("mode-plain") };
const replay = $<HTMLButtonElement>("replay");
const zoomIn = $<HTMLButtonElement>("zoom-in");
const zoomOut = $<HTMLButtonElement>("zoom-out");
const zoomFit = $<HTMLButtonElement>("zoom-fit");

let engine: Engine | null = null;
let scene: Scene | null = null; // the last good scene
let sceneProject: Project = {}; // the files that scene was built from (for code lines)
let view: View = { selected: null, filter: null, inspect: null, room: null, leftRoomFor: null };
let hovered: string | null = null; // lane under the mouse or focus, previewed on the map
let extraProbes: Probe[] = [];
let flips: Flip[] = []; // what the "What changed" line says
let justFlipped: ReadonlySet<string> = new Set(); // rows the next draw highlights, once
let timer: number | undefined;
let exampleName: Example | null = null; // the example shown (null on Your Terraform)
// The project on show: the draft (Your Terraform) or the example, with the module
// folder and file the editor has open. A new object on every edit, so a scene's
// project can be compared with it (sameProject).
let project: Project = { "main.tf": "" };
let dir = "";
let openPath = "main.tf";
let revealPending = false; // a stop was just picked: open the file holding its rule once a current run is in
let importNote: string | null = null; // "Skipped N files..." after an import
// A pick waits for its text to arrive; a later pick wins over an earlier one.
let openToken = 0;
let textReady = false; // the editor holds the text to show, so the engine can run it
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

// The Terraform editor (editor.ts). On Your Terraform, typing keeps the draft
// and re-runs the engine after a pause. Examples are read-only.
const editor = createEditor($("editor"), {
  label: "Terraform",
  onChange: (path, text) => {
    editor.highlight(null); // the engine's lines belong to the old text
    project = { ...project, [path]: text };
    if (page === "yours") {
      saveProject(session(), project);
      if (startCard) startCard.hidden = !showStartCard(project);
    }
    schedule();
  },
});

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// The browser's storage, or null where it's blocked.
function local(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// The draft lives for this browser tab only. It never leaves the browser.
function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function setBanner(message: string | null): void {
  banner.textContent = message ?? "";
  banner.hidden = message === null;
}

function selectedCar(): Car | null {
  return scene?.cars.find((c) => c.id === view.selected) ?? null;
}

function draw(): void {
  drawAll();
  revealStop();
  renderBar();
  highlightNow();
}

function highlightNow(): void {
  editor.highlight(highlightFor(selectedCar(), sceneProject, project, openPath));
}

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

// The file to open first: the root's main.tf, else the first file of the first folder that has any.
function firstPath(p: Project): string {
  for (const d of moduleDirs(p)) {
    const name = filesIn(p, d)[0];
    if (name !== undefined) return d === "" ? name : `${d}/${name}`;
  }
  return Object.keys(p).sort()[0] ?? "main.tf";
}

// Opens a file in the editor (and its module's chip), or the first file if there is no such one.
function openFile(path: string): void {
  openPath = path in project ? path : firstPath(project);
  dir = dirOf(openPath);
  editor.showFile(openPath, project[openPath] ?? "");
  renderBar(); // the bar matches the editor even while the engine loads
}

// Picking a stopped connection (the stop on the map, or its row) opens the file
// holding its rule, in that file's module, every time. It waits (stays pending)
// while the run on screen is of older text.
function revealStop(): void {
  if (!revealPending) return;
  if (view.selected === null) {
    revealPending = false;
    return;
  }
  if (!sameProject(sceneProject, project)) return;
  revealPending = false;
  const file = selectedCar()?.blocked?.lines?.file;
  if (file && file in project) openFile(file);
}

function renderBar(): void {
  const marked = selectedCar()?.blocked?.lines?.file ?? null;
  renderFileBar(
    filebar,
    { project, dir, file: openPath, marked, readOnly: page === "examples", trailing: toggleCode },
    {
      pickDir(d) {
        const name = filesIn(project, d)[0];
        if (name !== undefined) openFile(d === "" ? name : `${d}/${name}`);
        renderBar();
        highlightNow();
      },
      pickFile(path) {
        openFile(path);
        renderBar();
        highlightNow();
      },
      deleteFile: removeFile,
    },
  );
}

// The inline "+ File" name input (built once, under the file bar).
const addRow = document.createElement("form");
addRow.className = "add-file-row";
addRow.hidden = true;
addRow.innerHTML = '<label>New file name <input type="text" class="add-file-name" size="22" spellcheck="false" autocomplete="off"></label> <button type="submit">Add</button> <button type="button" class="add-file-cancel">Cancel</button> <span class="add-file-error" role="alert"></span>';
const addName = addRow.querySelector<HTMLInputElement>(".add-file-name") as HTMLInputElement;
const addError = addRow.querySelector<HTMLElement>(".add-file-error") as HTMLElement;
if (page === "yours") document.getElementById("editor-tools")?.insertAdjacentElement("beforebegin", addRow);
document.getElementById("add-file-bar")?.addEventListener("click", () => showAddFile(true));

function showAddFile(show: boolean): void {
  addRow.hidden = !show;
  addError.textContent = "";
  addName.value = "";
  if (show) addName.focus();
}

addRow.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = addName.value.trim();
  const next = addFile(project, dir, name);
  if ("error" in next) {
    addError.textContent = next.error;
    return;
  }
  project = next;
  showAddFile(false);
  openFile(dir === "" ? name : `${dir}/${name}`);
  projectEdited();
});
addRow.querySelector(".add-file-cancel")?.addEventListener("click", () => showAddFile(false));
addName.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  event.stopPropagation();
  showAddFile(false);
});

function removeFile(path: string): void {
  if (!window.confirm(`Delete ${path}?`)) return;
  const wasOpen = path === openPath;
  project = deleteFile(project, path);
  editor.forget(path);
  if (Object.keys(project).length === 0) project = { "main.tf": "" };
  // The open file is gone: show another at once, or typing would go nowhere.
  if (wasOpen || !(openPath in project)) {
    const next = filesIn(project, dirOf(path))[0];
    openFile(next !== undefined && dirOf(path) !== "" ? `${dirOf(path)}/${next}` : firstPath(project));
  } else {
    openFile(openPath);
  }
  projectEdited();
}

// The project changed by a file added or deleted (not typed): keep it, redraw the bar, run again.
function projectEdited(): void {
  editor.highlight(null);
  saveProject(session(), project);
  if (startCard) startCard.hidden = !showStartCard(project);
  renderBar();
  schedule();
}

function drawAll(): void {
  replay.hidden = view.selected === null;
  if (!scene) {
    clearRoom(svg);
    roomShown = null;
    svg.replaceChildren();
    connectionsBody.replaceChildren();
    renderPanel(panel, null, null, sceneProject);
    return;
  }
  const current = scene;
  drawMap();
  renderConnections(
    connectionsBody,
    current,
    portColours(current),
    view.selected,
    view.filter ? filterTrips(view.filter, current) : null,
    (id) => {
      view = selectTrip(view, id);
      revealPending = true;
      draw();
    },
    () => {
      view = { ...view, filter: null };
      draw();
    },
    (id) => {
      hovered = id;
      if (view.room) return; // the room shows the selected trip only
      // While the selected trip's train runs, a lane under the mouse (on
      // the way up to the map) or the focus (Tab) previews nothing: the
      // train keeps going and its story follows.
      if (stopTrain) return;
      // Leaving the lane of the selected trip changes nothing on the map,
      // so a train that's running keeps going.
      if ((hovered ?? view.selected) !== drawnRoute) drawMap();
    },
    justFlipped,
  );
  justFlipped = new Set();
  renderPanel(panel, selectedCar(), current, sceneProject, view.inspect ? gateDetails(current, view.inspect) : null);
}

// Whether this draw builds the city: only when the network is new, in City,
// with motion allowed. The key is recorded whatever the mode, so switching
// to City later doesn't build a map already seen. The build is finished by
// a timer, a click or a key (class `built`); a redraw during it carries no
// build classes, so it lands finished.
function trackBuild(current: Scene): boolean {
  const key = networkKey(current, exampleName);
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
  const routeId = hovered ?? view.selected;
  const routeCar = current.cars.find((c) => c.id === routeId);
  drawnRoute = routeCar?.id ?? null;
  const render = mapMode === "city" ? renderCity : renderPlain;
  const drawn = render(svg, current, lay, {
    build,
    highlight: view.filter?.kind === "building" ? view.filter.buildingId : null,
    route: routeCar ? { carId: routeCar.id, colour: portColours(current)[routeCar.port] ?? FIXED_COLOURS[443] } : null,
    onBuildingClick: (id) => {
      view = clickBuilding(view, id);
      draw();
    },
    onStopClick: (ids) => {
      view = clickStop(view, ids);
      revealPending = true;
      draw();
    },
    onInspect: (target) => {
      view = inspectGate(view, target, current);
      hovered = null;
      draw();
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
  if (!scene) return;
  const car = selectedCar();
  const again = replayRoom && replayRoom.carId === view.selected ? replayRoom.room : null;
  replayRoom = null;
  const target = started ? (again ?? shouldAutoZoom(view, car, scene)) : null;
  if (target) {
    view = openRoom(view, target);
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
  if (!scene || !view.room || !camera) return;
  const opened = roomShown !== view.room;
  const model = roomModel(scene, view.room, selectedCar());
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
  if (!view.room) return;
  leaving = view.room;
  view = leaveRoom(view);
  hovered = null;
  draw();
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

function fillCustomForm(current: Scene): void {
  const keepSource = customSource.value;
  const keepDest = customDest.value;
  const options = (select: HTMLSelectElement, withInternet: boolean) => {
    select.replaceChildren();
    for (const b of current.buildings) select.add(new Option(`${b.label} (${b.id})`, b.id));
    if (withInternet) select.add(new Option("The internet", "internet"));
  };
  options(customSource, false);
  options(customDest, true);
  if ([...customSource.options].some((o) => o.value === keepSource)) customSource.value = keepSource;
  if ([...customDest.options].some((o) => o.value === keepDest)) customDest.value = keepDest;
  else if (current.buildings.length > 1) customDest.value = current.buildings[1].id;
}

function showNotes(current: Scene): void {
  const lines: string[] = [];
  if (current.truncated) {
    lines.push(`Showing ${current.truncated.shown} of ${current.truncated.total} trips.`);
  }
  if (importNote) lines.push(importNote);
  if (current.ignored.length) {
    lines.push(`Not drawn (CloudVane doesn't read these resource types): ${current.ignored.join(", ")}.`);
  }
  notes.textContent = lines.join(" ");
  notes.hidden = lines.length === 0;
}

// Says which connections flipped since the last good map. The line is written
// for new flips (even in the same words) or new words, never for a run that
// changed nothing, so a screen reader hears each change once.
function showFlips(next: Flip[]): void {
  const fresh = next.some((f) => !flips.includes(f)); // nextFlips keeps the old objects
  flips = next;
  if (fresh) justFlipped = new Set(flips.map((f) => f.id));
  const line = changeLine(flips);
  if (fresh || changes.textContent !== line) changes.textContent = line;
}

function runNow(): void {
  if (startCard) {
    startCard.hidden = !showStartCard(project);
    if (!startCard.hidden) {
      // Blank text: the card stands in for the map. No engine run, no banner, no notes.
      scene = null;
      sceneProject = {};
      view = { selected: null, filter: null, inspect: null, room: null, leftRoomFor: null };
      hovered = null;
      showFlips([]);
      setBanner(null);
      notes.hidden = true;
      draw();
      return;
    }
  }
  if (!engine) return;
  const result = engine.run(project, extraProbes);
  if (result.ok) {
    showFlips(nextFlips(flips, scene, result.scene));
    scene = result.scene;
    sceneProject = project;
    view = reconcile(view, scene);
    if (hovered && !scene.cars.some((c) => c.id === hovered)) hovered = null;
    setBanner(null);
    showNotes(scene);
    fillCustomForm(scene);
  } else {
    if (!scene) showFlips([]);
    setBanner(errorMessage(result.error, scene !== null));
    // An import's skipped count still belongs on screen when the folder has no servers yet.
    notes.textContent = importNote ?? "";
    notes.hidden = !importNote;
  }
  draw();
}

function schedule(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(runNow, DEBOUNCE_MS);
}

// Each example's files, fetched once: examples/<name>/files.json lists them.
const exampleProjects = new Map<string, Promise<Project>>();
function exampleProject(name: string): Promise<Project> {
  let loaded = exampleProjects.get(name);
  if (!loaded) {
    const get = (path: string): Promise<Response> =>
      fetch(versioned(`examples/${name}/${path}`)).then((response) => {
        if (!response.ok) throw new Error(`examples/${name}/${path}: ${response.status}`);
        return response;
      });
    loaded = get("files.json")
      .then((response) => response.json() as Promise<string[]>)
      .then((paths) => Promise.all(paths.map((path) => get(path).then((r) => r.text()))).then((texts) => Object.fromEntries(paths.map((path, i) => [path, texts[i]])) as Project));
    exampleProjects.set(name, loaded);
    loaded.catch(() => exampleProjects.delete(name));
  }
  return loaded;
}

// Shows an example, read-only with Copy to edit. Like a new network: the
// selection and added connections reset and the map fits.
async function openExample(name: Example): Promise<void> {
  const token = ++openToken;
  if (pick) pick.value = name;
  const files = await exampleProject(name);
  if (token !== openToken) return; // another pick came first
  window.clearTimeout(timer); // a run typing scheduled is for the old text
  exampleName = name;
  project = files;
  openFile(firstPath(project));
  extraProbes = [];
  scene = null;
  sceneProject = {};
  view = { selected: null, filter: null, inspect: null, room: null, leftRoomFor: null };
  hovered = null;
  fitNext = true;
  textReady = true;
  runNow();
}

function openExampleOrSay(name: Example): void {
  openExample(name).catch((err: unknown) => {
    setBanner(`Couldn't load the example: ${err instanceof Error ? err.message : String(err)}`);
  });
}

// Opens Your Terraform with the draft (nothing, if there is none), editable.
function openYours(): void {
  const draft = loadProject(session());
  project = draft && Object.keys(draft).length > 0 ? draft : { "main.tf": "" };
  openFile(firstPath(project));
  textReady = true;
  runNow();
}

// The shown example becomes your Terraform. It asks first before replacing
// a draft of your own, then Your Terraform opens with it.
async function copyExampleToEdit(): Promise<void> {
  // The address names the example; exampleName lags it while a fetch is out.
  const example = await exampleProject(exampleFromHash(location.hash));
  const storage = session();
  const draft = loadProject(storage);
  const count = draft ? Object.keys(draft).length : 0;
  if (copyNeedsConfirm(draft, example) && !window.confirm(`Replace your Terraform (${count} file${count === 1 ? "" : "s"}) with this example?`)) return;
  saveProject(storage, example);
  location.assign("explore.html");
}

// A new folder replaces the draft (after asking, if the draft is the person's own work).
async function importFrom(read: () => Promise<Imported>): Promise<void> {
  const result = await read();
  if ("tooBig" in result) {
    setBanner(result.tooBig);
    return;
  }
  if (Object.keys(result.project).length === 0) {
    setBanner("No Terraform files found in that folder.");
    return;
  }
  const count = Object.keys(project).length;
  if (!showStartCard(project) && !window.confirm(`Replace your Terraform (${count} file${count === 1 ? "" : "s"}) with this folder?`)) return;
  for (const path of Object.keys(project)) editor.forget(path);
  window.clearTimeout(timer);
  project = result.project;
  importNote = result.skipped > 0 ? `Skipped ${result.skipped} file${result.skipped === 1 ? "" : "s"} that aren't Terraform.` : null;
  saveProject(session(), project);
  openFile(firstPath(project));
  showAddFile(false);
  extraProbes = [];
  scene = null;
  sceneProject = {};
  view = { selected: null, filter: null, inspect: null, room: null, leftRoomFor: null };
  hovered = null;
  fitNext = true;
  setBanner(null);
  runNow();
}

function importSafely(read: () => Promise<Imported>): void {
  importFrom(read).catch((err: unknown) => {
    setBanner(`Couldn't read that folder: ${err instanceof Error ? err.message : String(err)}`);
  });
}

// Wires Import folder (the starting card's and the file bar's) and dropping a folder on the editor.
function initImport(): void {
  if (!importInput) return;
  const open = () => importInput.click();
  document.getElementById("import-folder")?.addEventListener("click", open);
  document.getElementById("import-folder-bar")?.addEventListener("click", open);
  importInput.addEventListener("change", () => {
    const files = Array.from(importInput.files ?? []);
    importInput.value = "";
    if (files.length > 0) importSafely(() => importPicked(fromFileList(files)));
  });
  const target = $("editor");
  target.addEventListener("dragover", (event) => event.preventDefault());
  target.addEventListener("drop", (event) => {
    event.preventDefault();
    // The entries must be taken now: the browser empties the drop once this handler returns.
    const items = Array.from(event.dataTransfer?.items ?? []);
    const entries = items.map((i) => i.webkitGetAsEntry?.() as EntryLike | null | undefined).filter((e): e is EntryLike => !!e);
    if (entries.length > 0) importSafely(async () => importPicked(await fromEntries(entries)));
  });
}

function init(): void {
  if (movedAway) return;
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
    if (view.room) {
      replayRoom = { carId: view.selected, room: view.room };
      view = { ...view, room: null };
    }
    drawMap();
  });
  if (page === "examples") {
    // The address says what's shown; the picker only changes the address.
    pick?.addEventListener("change", () => {
      location.hash = hashFor(pick.value as Example);
    });
    window.addEventListener("hashchange", () => openExampleOrSay(exampleFromHash(location.hash)));
    copyToEdit.addEventListener("click", () => {
      copyExampleToEdit().catch((err: unknown) => {
        setBanner(`Couldn't copy the example: ${err instanceof Error ? err.message : String(err)}`);
      });
    });
  }
  // Escape steps out one level: out of the room first, then it lets go of
  // the selected trip, so the map shows every stop again.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || (!view.room && !view.selected)) return;
    leaving = view.room;
    storyPending = null;
    view = pressEscape(view);
    hovered = null;
    draw();
  });
  const setCode = (visible: boolean) => {
    mainEl.classList.toggle("code-hidden", !visible);
    showCode.hidden = visible;
  };
  toggleCode.addEventListener("click", () => setCode(false));
  showCode.addEventListener("click", () => setCode(true));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const port = Number(customPort.value);
    if (!customSource.value || !customDest.value || !Number.isInteger(port) || port < 1 || port > 65535) {
      setBanner("Pick a source, a destination and a port from 1 to 65535.");
      return;
    }
    const probe = { source: customSource.value, destination: customDest.value, port };
    extraProbes = [
      probe,
      ...extraProbes.filter((p) => !(p.source === probe.source && p.destination === probe.destination && p.port === probe.port)),
    ];
    view = pickTrip(view, `${probe.source}>${probe.destination}:${probe.port}`);
    revealPending = true;
    runNow();
  });
  draw();
  // The text shows (and can be read, or typed) while the engine loads.
  if (page === "examples") {
    editor.setReadOnly(true);
    copyToEdit.hidden = readOnlyNote.hidden = false;
    const shown = exampleFromHash(location.hash);
    // An unknown hash shows the default example; make the address say so.
    if (location.hash !== hashFor(shown)) history.replaceState(null, "", hashFor(shown));
    openExampleOrSay(shown);
  } else {
    initImport();
    openYours();
  }

  loadEngine((msg) => {
    status.textContent = msg;
  })
    .then((ready) => {
      engine = ready;
      status.hidden = true;
      if (textReady) runNow();
    })
    .catch((err: unknown) => {
      status.textContent = `Couldn't load the engine: ${err instanceof Error ? err.message : String(err)}`;
      status.classList.add("error");
    });
}

init();
