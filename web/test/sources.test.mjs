// What the two explorer pages show: Your Terraform (the draft) and Examples
// (one of the built-in examples, picked by the address's #<name>).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_EXAMPLE, DRAFT_KEY, EXAMPLES, PROJECT_KEY, copyNeedsConfirm, exampleFromHash, hashFor, legacyExampleRedirect, loadProject, saveProject, showStartCard } from "../dist/js/sources.js";

test("constants: the examples, three-tier by default, today's draft key", () => {
  assert.deepEqual([...EXAMPLES], ["three-tier", "guarded-db", "nacl-trap", "broken-net", "three-tier-modules"]);
  assert.equal(DEFAULT_EXAMPLE, "three-tier");
  assert.equal(DRAFT_KEY, "tfsandbox-draft");
});
test("exampleFromHash reads #<name>; unknown, empty or extra text opens three-tier", () => {
  assert.equal(exampleFromHash("#nacl-trap"), "nacl-trap");
  for (const h of ["", "#", "#nope", "#nacl-trap?x", "#example=nacl-trap"]) assert.equal(exampleFromHash(h), "three-tier");
});
test("hashFor gives #<name>", () => assert.equal(hashFor("broken-net"), "#broken-net"));
test("legacyExampleRedirect sends old #example=<name> links to the examples page", () => {
  assert.equal(legacyExampleRedirect("#example=guarded-db"), "examples.html#guarded-db");
  for (const h of ["", "#example=nope", "#guarded-db"]) assert.equal(legacyExampleRedirect(h), null);
});
test("showStartCard is true for no project or only blank files", () => {
  assert.equal(showStartCard(null), true);
  assert.equal(showStartCard({}), true);
  assert.equal(showStartCard({ "main.tf": "  \n\t", "a.tf": "" }), true);
  assert.equal(showStartCard({ "main.tf": "", "a.tf": "# c" }), false);
});

const throwing = {
  getItem() {
    throw new Error("blocked");
  },
  setItem() {
    throw new Error("blocked");
  },
};
const memory = () => {
  const store = new Map();
  return { store, getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
};

test("projects: no storage or a throwing one keeps nothing, and never throws", () => {
  assert.equal(loadProject(null), null);
  assert.equal(loadProject(throwing), null);
  assert.doesNotThrow(() => saveProject(throwing, { "main.tf": "x" }));
  assert.doesNotThrow(() => saveProject(null, { "main.tf": "x" }));
});

test("projects round trip through storage under the project key", () => {
  const s = memory();
  assert.equal(loadProject(s), null);
  const p = { "main.tf": "a", "modules/web/main.tf": "b" };
  saveProject(s, p);
  assert.deepEqual(JSON.parse(s.store.get(PROJECT_KEY)), p);
  assert.deepEqual(loadProject(s), p);
});

test("an old single-text draft opens as main.tf", () => {
  const s = memory();
  s.store.set(DRAFT_KEY, "resource {}");
  assert.deepEqual(loadProject(s), { "main.tf": "resource {}" });
  s.store.set(PROJECT_KEY, "{not json");
  assert.equal(loadProject(s), null);
});

test("Copy to edit asks only before replacing a different, non-blank project", () => {
  const x = { "main.tf": "x" };
  assert.equal(copyNeedsConfirm(null, x), false);
  assert.equal(copyNeedsConfirm({ "main.tf": "  " }, x), false);
  assert.equal(copyNeedsConfirm({ "main.tf": "x" }, x), false);
  assert.equal(copyNeedsConfirm({ "b.tf": "1", "main.tf": "x" }, { "main.tf": "x", "b.tf": "1" }), false);
  assert.equal(copyNeedsConfirm({ "main.tf": "mine" }, x), true);
  assert.equal(copyNeedsConfirm({ "main.tf": "x", "b.tf": "y" }, x), true);
});
