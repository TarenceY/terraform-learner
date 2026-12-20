// Import reads only the files it keeps, from a picker's list or a dropped folder's walk.
import { test } from "node:test";
import assert from "node:assert/strict";

const { importPicked, fromFileList, fromEntries } = await import("../dist/js/importer.js");

function spy(files) {
  const read = [];
  const picked = Object.entries(files).map(([path, text]) => ({ path, read: async () => (read.push(path), text) }));
  return { picked, read };
}

test("importPicked reads only the files import keeps", async () => {
  const { picked, read } = spy({
    "proj/main.tf": "a",
    "proj/modules/web/main.tf": "b",
    "proj/terraform.tfstate": "SECRET",
    "proj/.terraform/modules/x/main.tf": "SECRET",
    "proj/.git/config": "SECRET",
    "proj/README.md": "r",
  });
  const out = await importPicked(picked);
  assert.deepEqual(out.project, { "main.tf": "a", "modules/web/main.tf": "b" });
  assert.equal(out.skipped, 4);
  assert.deepEqual(read.sort(), ["proj/main.tf", "proj/modules/web/main.tf"]);
});

test("importPicked reports a folder that is too big", async () => {
  const files = {};
  for (let i = 0; i < 201; i++) files[`p/f${i}.tf`] = "";
  const out = await importPicked(spy(files).picked);
  assert.ok("tooBig" in out);
});

test("fromFileList uses webkitRelativePath", async () => {
  const file = { webkitRelativePath: "p/main.tf", name: "main.tf", text: async () => "x" };
  const [p] = fromFileList([file]);
  assert.equal(p.path, "p/main.tf");
  assert.equal(await p.read(), "x");
});

test("fromEntries walks folders (in batches) and lists paths before reading anything", async () => {
  let reads = 0;
  const file = (name, path) => ({ isFile: true, isDirectory: false, name, fullPath: path, file: (ok) => ok({ text: async () => (reads++, name) }) });
  const dir = (name, path, kids) => {
    let given = false;
    return { isFile: false, isDirectory: true, name, fullPath: path, createReader: () => ({ readEntries: (ok) => { ok(given ? [] : ((given = true), kids)); } }) };
  };
  const tree = dir("p", "/p", [file("main.tf", "/p/main.tf"), dir("modules", "/p/modules", [file("main.tf", "/p/modules/main.tf")]), file("terraform.tfstate", "/p/terraform.tfstate")]);
  const picked = await fromEntries([tree]);
  assert.deepEqual(picked.map((p) => p.path).sort(), ["p/main.tf", "p/modules/main.tf", "p/terraform.tfstate"]);
  assert.equal(reads, 0);
  const out = await importPicked(picked);
  assert.equal(reads, 2);
  assert.deepEqual(Object.keys(out.project).sort(), ["main.tf", "modules/main.tf"]);
});
