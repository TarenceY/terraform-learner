// After `tsc` has written dist/js, copy everything else the static page
// needs into dist/: the Python engine (plus a manifest the loader reads),
// the three example configs, and the page itself once it exists.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = dirname(fileURLToPath(import.meta.url));
const repo = join(web, "..");
const dist = join(web, "dist");

const PY_MODULES = ["__init__", "model", "gates", "rules", "reach", "hcl", "scene", "web"];
const EXAMPLES = ["broken-net", "nacl-trap", "three-tier"];

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

const manifest = PY_MODULES.map((m) => `tfsandbox/${m}.py`);
for (const rel of manifest) copy(join(repo, rel), join(dist, "py", rel));
writeFileSync(join(dist, "py", "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");

for (const ex of EXAMPLES) copy(join(repo, "examples", ex, "main.tf"), join(dist, "examples", `${ex}.tf`));

for (const page of ["index.html", "style.css"]) {
  if (existsSync(join(web, page))) copy(join(web, page), join(dist, page));
}

console.log(`built ${dist}`);
