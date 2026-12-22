// Loads Pyodide in the page, installs the pinned HCL parser, writes the
// tfsandbox Python package into Pyodide's filesystem and exposes the one
// call the page needs: Terraform text in, scene JSON out. The pasted text
// stays in the page; the only network fetches are Pyodide's CDN and PyPI.

import type { EngineResult, Goal, Probe, Project } from "./types.js";
import { versioned } from "./version.js";

export const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
export const PY_PACKAGES = ["python-hcl2==8.2.0", "lark==1.3.1"];

export interface Engine {
  run(project: Project, extraProbes?: Probe[], goals?: Goal[]): EngineResult;
}

// Minimal shape of the Pyodide API used here.
interface PyodideLike {
  loadPackage(name: string | string[]): Promise<unknown>;
  pyimport(name: string): any;
  runPython(code: string): unknown;
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, data: string): void;
  };
}

const WARM_UP = 'resource "aws_vpc" "warm" {\n  cidr_block = "10.0.0.0/16"\n}\n';

export async function loadEngine(onStatus: (msg: string) => void): Promise<Engine> {
  onStatus("Loading Python (Pyodide)…");
  const mod = await import(/* webpackIgnore: true */ PYODIDE_URL + "pyodide.mjs");
  const pyodide: PyodideLike = await mod.loadPyodide({ indexURL: PYODIDE_URL });

  onStatus("Installing the Terraform parser…");
  await pyodide.loadPackage("micropip");
  const micropip = pyodide.pyimport("micropip");
  await micropip.install(PY_PACKAGES);

  onStatus("Loading the reachability engine…");
  const manifest: string[] = await (await fetch(versioned("py/manifest.json"))).json();
  for (const rel of manifest) {
    const source = await (await fetch(versioned("py/" + rel))).text();
    const target = "/app/" + rel;
    pyodide.FS.mkdirTree(target.slice(0, target.lastIndexOf("/")));
    pyodide.FS.writeFile(target, source);
  }
  pyodide.runPython('import sys\nsys.path.insert(0, "/app")\nimport tfsandbox.web');
  const pyRun = pyodide.pyimport("tfsandbox.web").run;

  onStatus("Warming up the parser (the first run is slow)…");
  pyRun(JSON.stringify({ "main.tf": WARM_UP }), "[]");

  onStatus("Ready");
  return {
    run(project: Project, extraProbes: Probe[] = [], goals: Goal[] = []): EngineResult {
      return JSON.parse(pyRun(JSON.stringify(project), JSON.stringify(extraProbes), JSON.stringify(goals))) as EngineResult;
    },
  };
}
