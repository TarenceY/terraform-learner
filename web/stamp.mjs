// Cache-proofing for the built site. Every file the page loads is requested
// with "?v=<version>", where the version is a hash of the whole build, so after
// a rebuild the browser fetches fresh copies instead of reusing old ones.
import { createHash } from "node:crypto";

// A short hash of [path, content] pairs; the order they come in doesn't matter.
export function buildVersion(files) {
  const hash = createHash("sha256");
  for (const [path, content] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    hash.update(path).update("\0").update(content).update("\0");
  }
  return hash.digest("hex").slice(0, 10);
}

// Add the version to a module's relative imports ("./board.js"). Imports of
// outside URLs (the Pyodide CDN) are left alone.
export function stampImports(source, version) {
  return source.replace(/(\bfrom\s+|\bimport\s*\(\s*)"(\.\/[^"?]+\.js)"/g, `$1"$2?v=${version}"`);
}
