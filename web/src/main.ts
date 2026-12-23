// Page wiring for the three pages with a map, told apart by <body data-page>.
// "yours" (Your Terraform): an editable editor holding a draft kept in this
// tab; the engine re-runs 300 ms after the last keystroke, and while the
// text is blank a starting card shows instead of a map. "examples": one of
// the built-in examples, read-only, picked from the header or the address's
// #<name>, with "Copy to edit" making it the draft on Your Terraform. "learn": a lesson above
// the code (lesson.ts), with its own saved progress, never the draft. On an
// error the last good map stays on screen with a banner saying what's wrong,
// unless the text has nothing to draw: then the map clears.

import { changeLine, nextFlips, type Flip } from "./changes.js";
import { renderConnections } from "./connections.js";
import { byId, local } from "./dom.js";
import { createEditor } from "./editor.js";
import { highlightFor, sameProject } from "./highlight.js";
import { errorMessage, keepsMap } from "./errors.js";
import { renderFileBar } from "./filebar.js";
import { fromEntries, fromFileList, importPicked, type EntryLike, type Imported } from "./importer.js";
import { addFile, deleteFile, filesIn, moduleDirs } from "./project.js";
import { portColours } from "./colours.js";
import { loadEngine, type Engine } from "./engine.js";
import { copyNeedsConfirm, exampleFromHash, hashFor, legacyExampleRedirect, loadProject, saveProject, showStartCard, type Example, type Page } from "./sources.js";
import { codeOf, edit, go, loadLesson, loadProgress, record, saveProgress, showMe, startAgain, wouldLoseEdits, type Lesson, type Progress } from "./lesson.js";
import { renderGoals, renderStep } from "./lessonPane.js";
import { gateDetails, renderPanel } from "./panel.js";
import { createStage } from "./stage.js";
import type { Car, Probe, Project, Scene } from "./types.js";
import { versioned } from "./version.js";
import { filterTrips, pickTrip, pressEscape, reconcile, selectTrip, type View } from "./view.js";

const DEBOUNCE_MS = 300;

const page = document.body.dataset.page as Page;
// An old explore.html#example=<name> link belongs on Examples; go before the
// page sets anything up, so Your Terraform doesn't flash.
const legacyTarget = page === "yours" ? legacyExampleRedirect(location.hash) : null;
const movedAway = legacyTarget !== null;
if (legacyTarget) location.replace(legacyTarget);
// Only Examples has the picker; only Your Terraform has the starting card.
const pick = document.getElementById("source-pick") as HTMLSelectElement | null;
const startCard = document.getElementById("start-card");
const filebar = byId<HTMLElement>("filebar");
const importInput = document.getElementById("import-input") as HTMLInputElement | null;
const copyToEdit = byId<HTMLButtonElement>("copy-to-edit");
const readOnlyNote = byId<HTMLElement>("read-only-note");
const panel = byId<HTMLElement>("panel");
const banner = byId<HTMLDivElement>("banner");
const notes = byId<HTMLDivElement>("notes");
const toggleCode = byId<HTMLButtonElement>("toggle-code");
const showCode = byId<HTMLButtonElement>("show-code");
const mainEl = document.querySelector("main") as HTMLElement;
// The connections table under the map ("Add a connection" follows it in the page).
const connectionsBody = ((): HTMLElement => {
  const found = document.querySelector<HTMLElement>("#connections .connections-body");
  if (!found) throw new Error("missing #connections .connections-body");
  return found;
})();
const changes = byId<HTMLElement>("changes");
const status = byId<HTMLDivElement>("status");
const form = byId<HTMLFormElement>("custom");
const addConnection = form.closest("details") as HTMLElement; // "Add a connection", which the form sits in
const customSource = byId<HTMLSelectElement>("custom-source");
const customDest = byId<HTMLSelectElement>("custom-destination");
const customPort = byId<HTMLInputElement>("custom-port");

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
// Learn: the lesson and how far this visitor has got (null on other pages, and until it loads).
let learning: { lesson: Lesson; progress: Progress } | null = null;
// The Terraform editor (editor.ts). On Your Terraform, typing keeps the draft
// and re-runs the engine after a pause. Examples are read-only.
const editor = createEditor(byId("editor"), {
  label: "Terraform",
  onChange: (path, text) => {
    editor.highlight(null); // the engine's lines belong to the old text
    project = { ...project, [path]: text };
    if (page === "yours") {
      saveProject(session(), project);
      if (startCard) startCard.hidden = !showStartCard(project);
    }
    if (learning) keepProgress(edit(learning.lesson, learning.progress, text));
    schedule();
  },
});

// The draft lives for this browser tab only. It never leaves the browser.
function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const stage = createStage({
  scene: () => scene,
  view: () => view,
  setView: (next) => {
    view = next;
  },
  hovered: () => hovered,
  setHovered: (id) => {
    hovered = id;
  },
  selectedCar,
  networkName: () => exampleName,
  stopPicked: () => {
    revealPending = true;
  },
  redraw: draw,
});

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
    { project, dir, file: openPath, marked, readOnly: page !== "yours", trailing: toggleCode },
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
  stage.showReplay(view.selected !== null);
  addConnection.hidden = scene !== null && scene.buildings.length === 0; // no server to start from
  if (!scene) {
    stage.clear();
    connectionsBody.replaceChildren();
    renderPanel(panel, null, null, sceneProject);
    return;
  }
  const current = scene;
  stage.drawMap();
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
      if (stage.busy()) return;
      // Leaving the lane of the selected trip changes nothing on the map,
      // so a train that's running keeps going.
      if ((hovered ?? view.selected) !== stage.drawnRoute()) stage.drawMap();
    },
    justFlipped,
  );
  justFlipped = new Set();
  renderPanel(panel, selectedCar(), current, sceneProject, view.inspect ? gateDetails(current, view.inspect) : null);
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

// Lets go of the last good map and all that hangs on it: the text has no
// network any more.
function dropScene(): void {
  scene = null;
  sceneProject = {};
  view = { selected: null, filter: null, inspect: null, room: null, leftRoomFor: null };
  hovered = null;
  customSource.replaceChildren(); // its servers are gone
  customDest.replaceChildren();
}

function runNow(): void {
  if (startCard) {
    startCard.hidden = !showStartCard(project);
    if (!startCard.hidden) {
      // Blank text: the card stands in for the map. No engine run, no banner, no notes.
      dropScene();
      showFlips([]);
      setBanner(null);
      notes.hidden = true;
      draw();
      return;
    }
  }
  if (!engine) return;
  const result = engine.run(project, extraProbes, learning ? learning.lesson.steps[learning.progress.step].goals : []);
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
    if (!keepsMap(result.error)) dropScene();
    if (!scene) showFlips([]);
    setBanner(errorMessage(result.error, scene !== null));
    // An import's skipped count still belongs on screen when the folder has nothing to draw yet.
    notes.textContent = importNote ?? "";
    notes.hidden = !importNote;
  }
  if (learning) {
    const results = (result.ok && result.goals) || null;
    const before = learning.progress;
    keepProgress(record(learning.lesson, before, results));
    renderGoals(byId("lesson"), learning.lesson, learning.progress, results);
    if (learning.progress !== before) showLessonEnd();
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
  stage.fitNext();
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

// Learn: loads the lesson and opens it where this visitor left off.
async function openLesson(): Promise<void> {
  const lesson = await loadLesson(async (path) => {
    const response = await fetch(versioned(`lessons/first-lesson/${path}`));
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.text();
  });
  learning = { lesson, progress: loadProgress(local(), lesson) };
  textReady = true;
  openStep(false);
}

function keepProgress(progress: Progress): void {
  if (!learning || progress === learning.progress) return;
  learning.progress = progress;
  saveProgress(local(), progress);
}

// A step was just solved: brings what it says into view, if the lesson is too long to show it all.
function showLessonEnd(): void {
  const pane = byId("lesson");
  pane.scrollTop = pane.scrollHeight;
}

// Puts the lesson's code in the editor and runs it at once.
function runLessonCode(): void {
  if (!learning) return;
  window.clearTimeout(timer); // a run typing scheduled is for the old text
  project = { "main.tf": codeOf(learning.lesson, learning.progress) };
  openFile("main.tf");
  extraProbes = [];
  renderGoals(byId("lesson"), learning.lesson, learning.progress, null); // until the run below, if the engine is in
  runNow();
}

// Shows the step the progress is on. Different code (the challenge's, or
// Start again) is a different town: nothing is selected and the map fits.
function openStep(moveFocus: boolean): void {
  if (!learning) return;
  const { lesson, progress } = learning;
  const pane = byId("lesson");
  const step = lesson.steps[progress.step];
  renderStep(pane, lesson, progress, {
    next: () => moveTo(go(lesson, learning?.progress ?? progress, 1)),
    back: () => moveTo(go(lesson, learning?.progress ?? progress, -1)),
    startAgain: () => {
      if (!window.confirm("Start again? Your code here goes back to the beginning.")) return;
      moveTo(startAgain(lesson, learning?.progress ?? progress));
    },
    showMe: () => {
      const now = learning?.progress ?? progress;
      if (wouldLoseEdits(lesson, now) && !window.confirm("Replace your code with the answer?")) return;
      keepProgress(showMe(lesson, now));
      runLessonCode();
      showLessonEnd();
    },
  });
  if (moveFocus) pane.querySelector("h2")?.focus();
  editor.setReadOnly(step.goals.length === 0);
  if (codeOf(lesson, progress) !== project["main.tf"]) {
    scene = null;
    sceneProject = {};
    view = { selected: null, filter: null, inspect: null, room: null, leftRoomFor: null };
    hovered = null;
    stage.fitNext();
  }
  if (step.select) view = pickTrip(view, step.select);
  runLessonCode();
}

function moveTo(progress: Progress): void {
  keepProgress(progress);
  openStep(true);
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
  stage.fitNext();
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
  const target = byId("editor");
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
    stage.escape();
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
  } else if (page === "learn") {
    editor.setReadOnly(true); // until the lesson is in
    openLesson().catch((err: unknown) => {
      setBanner(`Couldn't load the lesson: ${err instanceof Error ? err.message : String(err)}`);
    });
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
