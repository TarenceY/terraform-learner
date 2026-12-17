// The build stamps every module URL with "?v=<version>" (see stamp.mjs). Files
// the page fetches at run time (the Python engine, the examples) get the same
// stamp, so a rebuild never mixes fresh code with old cached files.
const VERSION_QUERY = new URL(import.meta.url).search;

export function versioned(path: string): string {
  return path + VERSION_QUERY;
}
