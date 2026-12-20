// The project helpers: modules as folders, file order, import filtering, add and delete.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_BYTES, MAX_FILES, addFile, chipLabel, deleteFile, filesIn, importFiles, isKept, keptPaths, moduleDirs } from "../dist/js/project.js";

test("moduleDirs: root first, then folders sorted", () => {
  assert.deepEqual(moduleDirs({ "modules/web/main.tf": "", "main.tf": "", "infra/net/a.tf": "", "modules/web/x.tf": "", "docs/readme.md": "" }), ["", "infra/net", "modules/web"]);
  assert.deepEqual(moduleDirs({ "modules/db/main.tf": "" }), ["", "modules/db"]);
  assert.deepEqual(moduleDirs({}), [""]);
});

test("chipLabel: root, and folder names without modules/", () => {
  assert.equal(chipLabel(""), "root");
  assert.equal(chipLabel("modules/web"), "web");
  assert.equal(chipLabel("infra/net"), "infra/net");
});

test("filesIn orders main.tf, other .tf, then tfvars in root", () => {
  const p = { "z.tf": "", "main.tf": "", "a.tf": "", "terraform.tfvars": "", "b.auto.tfvars": "", "a.auto.tfvars": "", "modules/w/b.tf": "", "modules/w/main.tf": "", "modules/w/x.auto.tfvars": "" };
  assert.deepEqual(filesIn(p, ""), ["main.tf", "a.tf", "z.tf", "terraform.tfvars", "a.auto.tfvars", "b.auto.tfvars"]);
  assert.deepEqual(filesIn(p, "modules/w"), ["main.tf", "b.tf"]);
});

test("isKept keeps .tf and root tfvars only", () => {
  for (const k of ["main.tf", "modules/w/main.tf", "terraform.tfvars", "a.auto.tfvars"]) assert.equal(isKept(k), true, k);
  for (const k of ["terraform.tfstate", "terraform.tfstate.backup", ".terraform/x/main.tf", "a/.git/x.tf", "README.md", "modules/w/terraform.tfvars", "modules/w/a.auto.tfvars"]) assert.equal(isKept(k), false, k);
});

test("importFiles skips state, .terraform, .git and other files", () => {
  const r = importFiles([{ path: "net/main.tf", text: "a" }, { path: "net/terraform.tfstate", text: "{}" }, { path: "net/.terraform/modules/x/main.tf", text: "" }, { path: "net/README.md", text: "" }, { path: "net/modules/web/main.tf", text: "b" }]);
  assert.deepEqual(r.project, { "main.tf": "a", "modules/web/main.tf": "b" });
  assert.equal(r.skipped, 3);
});

test("importFiles leaves paths alone when files already sit at the top", () => {
  const r = importFiles([{ path: "main.tf", text: "a" }, { path: "modules/w/main.tf", text: "b" }]);
  assert.deepEqual(r.project, { "main.tf": "a", "modules/w/main.tf": "b" });
  assert.equal(r.skipped, 0);
});

test("importFiles refuses more than 200 files or 1 MB", () => {
  const many = Array.from({ length: MAX_FILES + 1 }, (_, i) => ({ path: `p/f${i}.tf`, text: "" }));
  assert.match(importFiles(many).tooBig, /more than 200 Terraform files/);
  assert.ok(importFiles(many.slice(0, MAX_FILES)).project);
  assert.ok(importFiles([{ path: "a.tf", text: "x".repeat(MAX_BYTES) }]).project);
  assert.ok(importFiles([{ path: "a.tf", text: "x".repeat(MAX_BYTES + 1) }]).tooBig);
  // skipped files don't count toward the limit
  assert.ok(importFiles([{ path: "a.tf", text: "" }, { path: "big.bin", text: "x".repeat(MAX_BYTES + 1) }]).project);
});

test("addFile and deleteFile", () => {
  const p = { "main.tf": "a" };
  assert.deepEqual(addFile(p, "", "net.tf"), { "main.tf": "a", "net.tf": "" });
  assert.deepEqual(addFile(p, "modules/w", "main.tf"), { "main.tf": "a", "modules/w/main.tf": "" });
  assert.deepEqual(addFile(p, "", "terraform.tfvars"), { "main.tf": "a", "terraform.tfvars": "" });
  assert.deepEqual(p, { "main.tf": "a" });
  assert.deepEqual(addFile(p, "", "x.txt"), { error: "File names end in .tf." });
  assert.deepEqual(addFile(p, "modules/w", "x.tfvars"), { error: "Only the root folder can hold .tfvars files." });
  assert.deepEqual(addFile(p, "", "main.tf"), { error: "There's already a file called main.tf." });
  assert.deepEqual(addFile(p, "", "a/b.tf"), { error: "A file name can't contain /." });
  assert.deepEqual(deleteFile({ "main.tf": "a", "b.tf": "" }, "b.tf"), { "main.tf": "a" });
});

test("addFile in root only takes terraform.tfvars or *.auto.tfvars", () => {
  const msg = { error: "Variable files are called terraform.tfvars or end in .auto.tfvars." };
  assert.deepEqual(addFile({}, "", "prod.tfvars"), msg);
  assert.deepEqual(addFile({}, "", "prod.auto.tfvars"), { "prod.auto.tfvars": "" });
});

test("keptPaths decides from names alone: net/terraform.tfvars kept as terraform.tfvars; net/terraform.tfstate, net/.terraform/x/main.tf, net/.git/config skipped", () => {
  const r = keptPaths(["net/main.tf", "net/terraform.tfvars", "net/terraform.tfstate", "net/.terraform/x/main.tf", "net/.git/config"]);
  assert.deepEqual(r.kept, [{ from: "net/main.tf", to: "main.tf" }, { from: "net/terraform.tfvars", to: "terraform.tfvars" }]);
  assert.equal(r.skipped, 3);
});

test("importFiles lands a root terraform.tfvars under a shared top folder as terraform.tfvars", () => {
  const r = importFiles([{ path: "net/main.tf", text: "a" }, { path: "net/terraform.tfvars", text: "v" }]);
  assert.deepEqual(r.project, { "main.tf": "a", "terraform.tfvars": "v" });
});
