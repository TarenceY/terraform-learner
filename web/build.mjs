// After `tsc` has written dist/js, copy everything else the static page
// needs into dist/: the Python engine (plus a manifest the loader reads),
// the example configs, the Explore page filled in from page.html, and the
// old addresses as redirects to it.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { redirectPage, renderPage } from "./pages.mjs";
import { glossaryHtml } from "./glossary.mjs";
import { cityMapSvg } from "./snapshot.mjs";
import { buildVersion, stampImports } from "./stamp.mjs";

const web = dirname(fileURLToPath(import.meta.url));
const repo = join(web, "..");
const dist = join(web, "dist");

const PY_MODULES = ["__init__", "model", "gates", "rules", "reach", "hcl", "scene", "describe", "web"];
const EXAMPLES = ["broken-net", "guarded-db", "nacl-trap", "three-tier"];

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

const manifest = PY_MODULES.map((m) => `tfsandbox/${m}.py`);
for (const rel of manifest) copy(join(repo, rel), join(dist, "py", rel));
writeFileSync(join(dist, "py", "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");

for (const ex of EXAMPLES) copy(join(repo, "examples", ex, "main.tf"), join(dist, "examples", `${ex}.tf`));

copy(join(web, "style.css"), join(dist, "style.css"));

// Fonts (Outfit, JetBrains Mono: OFL) and the owner's logo files, copied unchanged.
const FONTS = [
  ["@fontsource-variable/outfit", "outfit-latin-wght-normal.woff2"],
  ["@fontsource/jetbrains-mono", "jetbrains-mono-latin-400-normal.woff2"],
  ["@fontsource/jetbrains-mono", "jetbrains-mono-latin-500-normal.woff2"],
];
for (const [pkg, file] of FONTS) copy(join(web, "node_modules", pkg, "files", file), join(dist, "fonts", file));
for (const f of ["cloudvane-logo.svg", "cloudvane-symbol.svg"]) copy(join(repo, "docs", "brand", f), join(dist, "brand", f));
copy(join(repo, "docs", "brand", "favicon.svg"), join(dist, "favicon.svg"));

// The editor is the one bundled module: esbuild overwrites tsc's unbundled
// dist/js/editor.js with a single self-contained file (before hashing/stamping).
await build({
  entryPoints: [join(web, "src/editor.ts")],
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  outfile: join(dist, "js/editor.js"),
  allowOverwrite: true,
  legalComments: "none",
});

// One version for the whole build: a hash of every file the page loads.
function filesUnder(dir, prefix = "") {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path, `${prefix}${name}/`) : [[`${prefix}${name}`, readFileSync(path)]];
  });
}
const version = buildVersion(filesUnder(dist));

// Stamp the modules' imports of each other, then the pages: Home (with the
// three-tier map drawn as its picture), Explore, and the old examples address.
const jsDir = join(dist, "js");
for (const file of readdirSync(jsDir).filter((f) => f.endsWith(".js"))) {
  const path = join(jsDir, file);
  writeFileSync(path, stampImports(readFileSync(path, "utf8"), version));
}
const template = readFileSync(join(web, "page.html"), "utf8");
const TITLE = "CloudVane: see where your traffic stops";
writeFileSync(join(dist, "explore.html"), renderPage(template, version));
const threeTier = JSON.parse(readFileSync(join(web, "test", "three-tier.scene.json"), "utf8"));
const MAP_LABEL = "A three-tier VPC drawn as a small town: three subnets, three EC2 instances, and an internet gateway (town gate) to the internet";
const home = readFileSync(join(web, "home.html"), "utf8");
writeFileSync(join(dist, "index.html"), renderPage(home, version, { MAP: cityMapSvg(threeTier, MAP_LABEL), GLOSSARY: glossaryHtml() }));
writeFileSync(join(dist, "examples.html"), redirectPage("explore.html#example=three-tier", TITLE));

console.log(`built ${dist} (version ${version})`);
