// A Terraform project is a set of files ({path: text}). These helpers are pure:
// which folders are modules, which files each folder shows, what an import keeps.
import type { Project } from "./types.js";

export const MAX_FILES = 200;
export const MAX_BYTES = 1_000_000;
const TOO_BIG = "This folder has more than 200 Terraform files (or 1 MB of text). CloudVane reads small projects only.";

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

function baseOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** "" (the root) first, then every other folder holding a .tf file, sorted. */
export function moduleDirs(p: Project): string[] {
  const dirs = new Set<string>();
  for (const path of Object.keys(p)) if (path.endsWith(".tf")) dirs.add(dirOf(path));
  dirs.delete("");
  return ["", ...[...dirs].sort()];
}

/** The chip's name: "root", or the folder without a leading "modules/". */
export function chipLabel(dir: string): string {
  if (dir === "") return "root";
  return dir.startsWith("modules/") ? dir.slice("modules/".length) : dir;
}

/** A folder's file names: main.tf, other .tf files, then (root only) terraform.tfvars and *.auto.tfvars. */
export function filesIn(p: Project, dir: string): string[] {
  const names = Object.keys(p)
    .filter((path) => dirOf(path) === dir)
    .map(baseOf);
  const tf = names.filter((n) => n.endsWith(".tf")).sort();
  const out = tf.includes("main.tf") ? ["main.tf", ...tf.filter((n) => n !== "main.tf")] : tf;
  if (dir === "") {
    if (names.includes("terraform.tfvars")) out.push("terraform.tfvars");
    out.push(...names.filter((n) => n.endsWith(".auto.tfvars")).sort());
  }
  return out;
}

/** Import keeps .tf files, and root-level terraform.tfvars and *.auto.tfvars; never state, .terraform/ or .git/. */
export function isKept(path: string): boolean {
  const segments = path.split("/");
  if (segments.some((s) => s === ".terraform" || s === ".git")) return false;
  const name = segments[segments.length - 1];
  if (name.includes(".tfstate")) return false;
  if (name.endsWith(".tf")) return true;
  return segments.length === 1 && (name === "terraform.tfvars" || name.endsWith(".auto.tfvars"));
}

/** A picked folder's files as a project. A shared top folder is stripped; skipped counts files not kept. */
export function importFiles(files: { path: string; text: string }[]): { project: Project; skipped: number } | { tooBig: string } {
  const first = files.length > 0 ? files[0].path.split("/")[0] : "";
  const shared = files.length > 0 && files.every((f) => f.path.includes("/") && f.path.split("/")[0] === first);
  const project: Project = {};
  let skipped = 0;
  let bytes = 0;
  for (const f of files) {
    const path = shared ? f.path.slice(first.length + 1) : f.path;
    if (!isKept(path)) {
      skipped++;
      continue;
    }
    project[path] = f.text;
    bytes += f.text.length;
  }
  if (Object.keys(project).length > MAX_FILES || bytes > MAX_BYTES) return { tooBig: TOO_BIG };
  return { project, skipped };
}

/** A new empty file in a folder, or the reason it can't be added. */
export function addFile(p: Project, dir: string, name: string): Project | { error: string } {
  if (name.includes("/")) return { error: "A file name can't contain /." };
  const tfvars = name.endsWith(".tfvars");
  if (!name.endsWith(".tf") && !tfvars) return { error: "File names end in .tf." };
  if (tfvars && dir !== "") return { error: "Only the root folder can hold .tfvars files." };
  const path = dir === "" ? name : `${dir}/${name}`;
  if (path in p) return { error: `There's already a file called ${name}.` };
  return { ...p, [path]: "" };
}

export function deleteFile(p: Project, path: string): Project {
  const { [path]: _gone, ...rest } = p;
  return rest;
}
