// Every file the page loads carries the build's version, so after a rebuild
// the browser can't keep using an old cached copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildVersion, stampImports } from "../stamp.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "..", "dist");

test("relative imports get the version; outside URLs are left alone", () => {
  const source = 'import { a } from "./board.js";\nexport { b } from "./view.js";\nconst m = await import("https://cdn.example/x.mjs");\n';
  assert.equal(
    stampImports(source, "v1"),
    'import { a } from "./board.js?v=v1";\nexport { b } from "./view.js?v=v1";\nconst m = await import("https://cdn.example/x.mjs");\n',
  );
});

test("the version changes when any file changes", () => {
  const a = buildVersion([["style.css", "a"], ["js/main.js", "b"]]);
  assert.match(a, /^[0-9a-f]{10}$/);
  assert.equal(a, buildVersion([["js/main.js", "b"], ["style.css", "a"]]));
  assert.notEqual(a, buildVersion([["style.css", "a2"], ["js/main.js", "b"]]));
});

test("the built page and every built module use one version", () => {
  const page = readFileSync(join(dist, "explore.html"), "utf8");
  const version = page.match(/style\.css\?v=([0-9a-f]{10})"/)?.[1];
  assert.ok(version, "explore.html links a versioned style.css");
  assert.ok(page.includes(`src="js/main.js?v=${version}"`));
  for (const file of readdirSync(join(dist, "js")).filter((f) => f.endsWith(".js"))) {
    const text = readFileSync(join(dist, "js", file), "utf8");
    for (const [, spec] of text.matchAll(/from "(\.\/[^"]+)"/g)) assert.ok(spec.endsWith(`?v=${version}`), `${file}: ${spec}`);
  }
});
