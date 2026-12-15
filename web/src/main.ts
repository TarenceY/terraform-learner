// Page wiring: textarea in, city out. Re-runs the engine 300 ms after the
// last keystroke; on an error, the last good city stays on screen with a
// banner saying what's wrong.

import { renderCity, renderLegend } from "./city.js";
import { portColours } from "./colours.js";
import { connectionRows, renderConnections } from "./connections.js";
import { loadEngine, type Engine } from "./engine.js";
import { layout } from "./layout.js";
import { renderPanel } from "./panel.js";
import type { Car, EngineError, Probe, Scene } from "./types.js";

const EXAMPLES = ["three-tier", "nacl-trap", "broken-net"];
const DEBOUNCE_MS = 300;

function $<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
}

const source = $<HTMLTextAreaElement>("source");
const examples = $<HTMLSelectElement>("examples");
const svg = document.getElementById("city") as unknown as SVGSVGElement;
const panel = $<HTMLDivElement>("panel");
const banner = $<HTMLDivElement>("banner");
const notes = $<HTMLDivElement>("notes");
const legend = $<HTMLDivElement>("legend");
const connections = $<HTMLDivElement>("connections");
const status = $<HTMLDivElement>("status");
const form = $<HTMLFormElement>("custom");
const customSource = $<HTMLSelectElement>("custom-source");
const customDest = $<HTMLSelectElement>("custom-destination");
const customPort = $<HTMLInputElement>("custom-port");

let engine: Engine | null = null;
let scene: Scene | null = null; // the last good city
let sceneText = ""; // the text that city was built from (for code lines)
let selected: string | null = null;
let focus: string[] | null = null; // the cars of a clicked stop badge
let extraProbes: Probe[] = [];
let timer: number | undefined;

function setBanner(message: string | null): void {
  banner.textContent = message ?? "";
  banner.hidden = message === null;
}

function errorMessage(error: EngineError): string {
  switch (error.kind) {
    case "parse":
      return error.line
        ? `Can't read line ${error.line} yet, showing your last working city.`
        : "Can't read this Terraform yet, showing your last working city.";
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
  return scene?.cars.find((c) => c.id === selected) ?? null;
}

function draw(): void {
  if (!scene) {
    svg.replaceChildren();
    renderPanel(panel, null, sceneText);
    return;
  }
  const select = (id: string) => {
    selected = id;
    draw();
  };
  renderCity(svg, scene, layout(scene), select, selected, (ids) => {
    focus = ids;
    selected = ids[0];
    draw();
  });
  renderLegend(legend, scene);
  renderConnections(connections, connectionRows(scene), portColours(scene), selected, focus, select, () => {
    focus = null;
    draw();
  });
  renderPanel(panel, selectedCar(), sceneText);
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
    lines.push(`Showing ${current.truncated.shown} of ${current.truncated.total} connections.`);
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
    scene = result.scene;
    sceneText = text;
    if (selected && !scene.cars.some((c) => c.id === selected)) selected = null;
    const ids = new Set(scene.cars.map((c) => c.id));
    focus = focus?.filter((id) => ids.has(id)) ?? null;
    if (focus?.length === 0) focus = null;
    setBanner(null);
    showNotes(scene);
    fillCustomForm(scene);
  } else {
    setBanner(errorMessage(result.error));
  }
  draw();
}

function schedule(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(runNow, DEBOUNCE_MS);
}

async function loadExample(name: string): Promise<void> {
  const response = await fetch(`examples/${name}.tf`);
  source.value = await response.text();
  extraProbes = [];
  selected = null;
  focus = null;
  runNow();
}

function init(): void {
  for (const name of EXAMPLES) examples.add(new Option(name, name));
  examples.addEventListener("change", () => void loadExample(examples.value));
  source.addEventListener("input", schedule);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const port = Number(customPort.value);
    if (!customSource.value || !customDest.value || !Number.isInteger(port) || port < 1 || port > 65535) {
      setBanner("Pick a source, a destination and a port from 1 to 65535.");
      return;
    }
    const probe = { source: customSource.value, destination: customDest.value, port };
    extraProbes = [probe, ...extraProbes.filter((p) => !(p.source === probe.source && p.destination === probe.destination && p.port === probe.port))];
    selected = `${probe.source}>${probe.destination}:${probe.port}`;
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
      await loadExample(examples.value || EXAMPLES[0]);
    })
    .catch((err: unknown) => {
      status.textContent = `Couldn't load the engine: ${err instanceof Error ? err.message : String(err)}`;
      status.classList.add("error");
    });
}

init();
