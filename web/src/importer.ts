// Reading a picked or dropped folder into a project. The listing comes first
// (paths only); then only the files import keeps are read, so state files,
// .terraform/ and .git/ are never opened. Apart from the browser's file types,
// DOM-free, so the parts that decide things are tested with plain objects.
import { importFiles, keptPaths } from "./project.js";
import type { Project } from "./types.js";

export interface Picked {
  path: string; // relative to where the pick started, "/"-separated
  read(): Promise<string>;
}

export type Imported = { project: Project; skipped: number } | { tooBig: string };

/** Reads only the files import keeps, then builds the project with importFiles (same rule, same limits). */
export async function importPicked(picked: Picked[]): Promise<Imported> {
  const keep = new Set(keptPaths(picked.map((p) => p.path)).kept.map((k) => k.from));
  const files = await Promise.all(picked.map(async (p) => ({ path: p.path, text: keep.has(p.path) ? await p.read() : "" })));
  return importFiles(files);
}

/** A folder chosen with the picker: webkitRelativePath gives each file's path. */
export function fromFileList(files: File[]): Picked[] {
  return files.map((f) => ({ path: f.webkitRelativePath || f.name, read: () => f.text() }));
}

// The parts of the File System Entry API the walk uses.
export interface EntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?(ok: (f: File) => void, fail: (e: unknown) => void): void;
  createReader?(): { readEntries(ok: (entries: EntryLike[]) => void, fail: (e: unknown) => void): void };
}

async function children(dir: EntryLike): Promise<EntryLike[]> {
  const reader = dir.createReader?.();
  if (!reader) return [];
  const all: EntryLike[] = [];
  // readEntries gives a batch at a time; an empty batch is the end.
  for (;;) {
    const batch = await new Promise<EntryLike[]>((ok, fail) => reader.readEntries(ok, fail));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

/** Folders and files dropped on the page: the listing is walked first, nothing is read yet. */
export async function fromEntries(entries: EntryLike[]): Promise<Picked[]> {
  const out: Picked[] = [];
  const walk = async (entry: EntryLike): Promise<void> => {
    if (entry.isDirectory) {
      for (const child of await children(entry)) await walk(child);
    } else if (entry.isFile && entry.file) {
      const file = entry.file.bind(entry);
      out.push({
        path: entry.fullPath.replace(/^\/+/, ""),
        read: () => new Promise<File>((ok, fail) => file(ok, fail)).then((f) => f.text()),
      });
    }
  };
  for (const entry of entries) await walk(entry);
  return out;
}
