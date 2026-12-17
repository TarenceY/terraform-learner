// Page wiring for both pages. "Your Terraform" (index.html) is live: the
// engine re-runs 300 ms after the last keystroke. "Examples"
// (examples.html) shows the built-in examples, read-only. On an error the
// last good map stays on screen with a banner saying what's wrong.

import { renderBoard } from "./board.js";
import { BUTTON_STEP, attachCamera, overlaps, type Box, type Camera } from "./camera.js";
import { portColours } from "./colours.js";
import { loadEngine, type Engine } from "./engine.js";
import { cityTrain, renderCity } from "./city.js";
import { layout, routeFor } from "./layout.js";
import { plainTrain, renderPlain } from "./plain.js";
import { gateDetails, renderPanel } from "./panel.js";
import type { Car, EngineError, Probe, Scene } from "./types.js";
import { runTrain, shouldAnimate, trainDuration } from "./train.js";
import { versioned } from "./version.js";
import {
  clickBuilding,
  clickStop,
  filterTrips,
  inspectGate,
  loadMapMode,
  reconcile,
  saveMapMode,
  selectTrip,
  type MapMode,
  type View,
} from "./view.js";

const EXAMPLES = ["three-tier", "guarded-db", "nacl-trap", "broken-net"];
const EXAMPLES_PAGE = document.body.dataset.mode === "examples";
const STARTER = "three-tier";
const DEBOUNCE_MS = 300;
// The live page keeps your Terraform for this browser tab only, so a look at
// the Examples page doesn't throw it away. It never leaves the browser.
const DRAFT_KEY = "tfsandbox-draft";

function $<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
}

const source = $<HTMLTextAreaElement>("source");
const examples = document.getElementById("examples") as HTMLSelectElement | null;
const svg = document.getElementById("map") as unknown as SVGSVGElement;
const panel = $<HTMLElement>("panel");
const banner = $<HTMLDivElement>("banner");
const notes = $<HTMLDivElement>("notes");
const toggleCode = $<HTMLButtonElement>("toggle-code");
const showCode = $<HTMLButtonElement>("show-code");
const mainEl = document.querySelector("main") as HTMLElement;
const board = $<HTMLDivElement>("board");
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
let sceneText = ""; // the text that scene was built from (for code lines)
let view: View = { selected: null, filter: null, inspect: null };
let hovered: string | null = null; // lane under the mouse or focus, previewed on the map
let extraProbes: Probe[] = [];
let timer: number | undefined;
let mapMode: MapMode = "city";
// The train: the selected trip it last ran for, whether Replay was pressed
// since the last draw, and how to stop a run that's under way.
let lastAnimated: string | null = null;
let replayPressed = false;
let stopTrain: (() => void) | null = null;
let drawnRoute: string | null = null; // the trip the map shows now
// The map's zoom and pan. It fits the whole drawing when a new scene
// appears (page load, another example, the first good scene after an
// error) and on the City | Plain switch; redraws from typing keep the view.
let camera: Camera | null = null;
let fitNext = true;
let afterParseError = false; // the last run couldn't parse: the next good scene fits

// The browser's storage, or null where it's blocked.
function local(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function setBanner(message: string | null): void {
  banner.textContent = message ?? "";
  banner.hidden = message === null;
}

function errorMessage(error: EngineError): string {
  switch (error.kind) {
    case "parse":
      return error.line
        ? `Can't read line ${error.line} yet, showing your last working map.`
        : "Can't read this Terraform yet, showing your last working map.";
    case "unsupported":
      // The engine's message already names the construct and says "not supported yet".
      return `${error.message}${error.line ? ` (line ${error.line})` : ""}`;
    case "empty":
      return error.message;
    default:
      return `The engine hit a problem: ${error.message}`;
  }
}

function selectedCar(): Car | null {
  return scene?.cars.find((c) => c.id === view.selected) ?? null;
}

function draw(): void {
  replay.hidden = view.selected === null;
  if (!scene) {
    svg.replaceChildren();
    board.replaceChildren();
    renderPanel(panel, null, sceneText);
    return;
  }
  const current = scene;
  drawMap();
  renderBoard(
    board,
    current,
    portColours(current),
    view.selected,
    view.filter ? filterTrips(view.filter, current) : null,
    (id) => {
      view = selectTrip(view, id);
      draw();
    },
    () => {
      view = { ...view, filter: null };
      draw();
    },
    (id) => {
      hovered = id;
      // Leaving the lane of the selected trip changes nothing on the map,
      // so a train that's running keeps going.
      if ((hovered ?? view.selected) !== drawnRoute) drawMap();
    },
  );
  renderPanel(panel, selectedCar(), sceneText, view.inspect ? gateDetails(current, view.inspect) : null);
}

function drawMap(): void {
  if (!scene) return;
  stopTrain?.();
  stopTrain = null;
  svg.classList.remove("train-running");
  const current = scene;
  const lay = layout(current);
  const routeId = hovered ?? view.selected;
  const routeCar = current.cars.find((c) => c.id === routeId);
  drawnRoute = routeCar?.id ?? null;
  const render = mapMode === "city" ? renderCity : renderPlain;
  const drawn = render(svg, current, lay, {
    highlight: view.filter?.kind === "building" ? view.filter.buildingId : null,
    route: routeCar ? { carId: routeCar.id, colour: portColours(current)[routeCar.port] ?? "#2563eb" } : null,
    onBuildingClick: (id) => {
      view = clickBuilding(view, id);
      draw();
    },
    onStopClick: (ids) => {
      view = clickStop(view, ids);
      draw();
    },
    onInspect: (target) => {
      view = inspectGate(view, target);
      hovered = null;
      draw();
    },
  });
  frame(drawn);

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
  const place =
    mapMode === "city" ? cityTrain(svg, lay, route.reached, route.stopped) : plainTrain(svg, route.reached, route.stopped);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const duration = trainDuration(route.reached, reduced);
  // Otherwise (a redraw, or reduced motion) the train is parked at its end
  // and the route is drawn complete, just as a finished run leaves it.
  if (!animate || duration === 0) {
    place(1);
    return;
  }
  svg.classList.add("train-running");
  stopTrain = runTrain(duration, (t) => {
    place(t);
    if (t >= 1) svg.classList.remove("train-running");
  });
}

// Points the camera at what was just drawn: fitted for a new scene, else
// the kept view, unless the drawing moved away from it entirely.
function frame(drawn: Box): void {
  if (!camera) {
    camera = attachCamera(svg, drawn, () => {});
    fitNext = false;
    return;
  }
  camera.setContent(drawn);
  if (fitNext || !overlaps(camera.get(), drawn)) camera.fit();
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
    if (withInternet) select.add(new Option("the internet", "internet"));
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
  if (current.ignored.length) {
    lines.push(`Not drawn (tfsandbox doesn't read these resource types): ${current.ignored.join(", ")}.`);
  }
  notes.textContent = lines.join(" ");
  notes.hidden = lines.length === 0;
}

function runNow(): void {
  if (!engine) return;
  const text = source.value;
  const result = engine.run(text, extraProbes);
  if (result.ok) {
    if (afterParseError) fitNext = true;
    afterParseError = false;
    scene = result.scene;
    sceneText = text;
    view = reconcile(view, scene);
    if (hovered && !scene.cars.some((c) => c.id === hovered)) hovered = null;
    setBanner(null);
    showNotes(scene);
    fillCustomForm(scene);
  } else {
    if (result.error.kind === "parse") afterParseError = true;
    setBanner(errorMessage(result.error));
  }
  draw();
}

function saveDraft(): void {
  if (EXAMPLES_PAGE) return;
  try {
    sessionStorage.setItem(DRAFT_KEY, source.value);
  } catch {
    // storage blocked: the draft just isn't kept
  }
}

function loadDraft(): string | null {
  try {
    return sessionStorage.getItem(DRAFT_KEY);
  } catch {
    return null;
  }
}

function schedule(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(runNow, DEBOUNCE_MS);
}

async function loadExample(name: string): Promise<void> {
  const response = await fetch(versioned(`examples/${name}.tf`));
  source.value = await response.text();
  extraProbes = [];
  view = { selected: null, filter: null, inspect: null };
  hovered = null;
  fitNext = true;
  runNow();
}

function init(): void {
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
  zoomIn.addEventListener("click", () => camera?.zoomBy(BUTTON_STEP));
  zoomOut.addEventListener("click", () => camera?.zoomBy(1 / BUTTON_STEP));
  zoomFit.addEventListener("click", () => camera?.fit());
  replay.addEventListener("click", () => {
    replayPressed = true;
    drawMap();
  });
  if (examples) {
    for (const name of EXAMPLES) examples.add(new Option(name, name));
    examples.addEventListener("change", () => void loadExample(examples.value));
  }
  source.addEventListener("input", () => {
    saveDraft();
    schedule();
  });
  // Escape lets go of the selected trip, so the map shows every stop again.
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && view.selected) {
      view = { ...view, selected: null };
      hovered = null;
      draw();
    }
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
    view = { ...view, selected: `${probe.source}>${probe.destination}:${probe.port}` };
    runNow();
  });
  draw();

  loadEngine((msg) => {
    status.textContent = msg;
  })
    .then(async (ready) => {
      engine = ready;
      status.hidden = true;
      source.disabled = false;
      source.readOnly = EXAMPLES_PAGE;
      const draft = EXAMPLES_PAGE ? null : loadDraft();
      if (draft !== null) {
        source.value = draft;
        runNow();
      } else {
        await loadExample(EXAMPLES_PAGE ? examples?.value || EXAMPLES[0] : STARTER);
      }
    })
    .catch((err: unknown) => {
      status.textContent = `Couldn't load the engine: ${err instanceof Error ? err.message : String(err)}`;
      status.classList.add("error");
    });
}

init();
