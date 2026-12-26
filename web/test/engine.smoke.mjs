// Smoke test: the real Python engine, built into dist/py, running inside
// Pyodide (the npm build, under Node) exactly as the page's loadEngine()
// runs it. Needs network for micropip's package downloads.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPyodide } from "pyodide";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "..", "dist");
const PY_PACKAGES = ["python-hcl2==8.2.0", "lark==1.3.1"];

const threeTier = readFileSync(join(dist, "examples", "three-tier", "main.tf"), "utf8");
const nacl = readFileSync(join(dist, "examples", "nacl-trap", "main.tf"), "utf8");

let pyRun;

function run(text, probes = "[]") {
  return pyRun(JSON.stringify({ "main.tf": text }), probes);
}

function cars(text) {
  const r = JSON.parse(run(text));
  assert.equal(r.ok, true, JSON.stringify(r.error));
  return Object.fromEntries(r.scene.cars.map((c) => [c.id, c]));
}

before(async () => {
  const pyodide = await loadPyodide();
  await pyodide.loadPackage("micropip");
  const micropip = pyodide.pyimport("micropip");
  await micropip.install(PY_PACKAGES);

  const manifest = JSON.parse(readFileSync(join(dist, "py", "manifest.json"), "utf8"));
  for (const rel of manifest) {
    const target = `/app/${rel}`;
    pyodide.FS.mkdirTree(target.slice(0, target.lastIndexOf("/")));
    pyodide.FS.writeFile(target, readFileSync(join(dist, "py", rel), "utf8"));
  }
  pyodide.runPython('import sys\nsys.path.insert(0, "/app")\nimport tfsandbox.web');
  pyRun = pyodide.pyimport("tfsandbox.web").run;
  run('resource "aws_vpc" "warm" {\n  cidr_block = "10.0.0.0/16"\n}\n'); // warm-up parse
}, { timeout: 300_000 });

test("three-tier renders", () => {
  const r = JSON.parse(run(threeTier));
  assert.equal(r.ok, true);
  assert.equal(r.scene.buildings.length, 3);
});

test("trapped stops at NACL", () => {
  const car = cars(nacl)["aws_instance.trapped>internet:443"];
  assert.equal(car.blocked.gate, "NACL");
});

test("a conditional decides how many copies there are", () => {
  const r = JSON.parse(run(`variable "env" {
  type    = string
  default = "prod"
}
resource "aws_vpc" "v" {
  cidr_block = var.env == "prod" ? "10.0.0.0/16" : "10.1.0.0/16"
}
resource "aws_subnet" "s" {
  count      = var.env == "prod" ? 2 : 1
  vpc_id     = aws_vpc.v.id
  cidr_block = "10.0.\${count.index}.0/24"
}
`));
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.scene.districts.length, 2);
});

test("warm run is fast", () => {
  const t = performance.now();
  run(threeTier);
  assert.ok(performance.now() - t < 2000);
});
