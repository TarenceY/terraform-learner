// What the Explore page shows: "Your Terraform" (the draft) or one of the
// examples, picked from the header or by the address's #example=<name>.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_EXAMPLE, DRAFT_KEY, EXAMPLES, copyNeedsConfirm, exampleFromHash, hashFor, legacyExampleRedirect, loadDraft, saveDraft, showStartCard } from "../dist/js/sources.js";

test("constants: the examples, three-tier by default, today's draft key", () => {
  assert.deepEqual([...EXAMPLES], ["three-tier", "guarded-db", "nacl-trap", "broken-net"]);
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
test("showStartCard is true only for empty or blank text", () => {
  assert.equal(showStartCard(""), true);
  assert.equal(showStartCard("  \n\t"), true);
  assert.equal(showStartCard("# a comment"), false);
});

test("drafts: no storage or a throwing one keeps nothing, and never throws", () => {
  assert.equal(loadDraft(null), null);
  const throwing = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(loadDraft(throwing), null);
  assert.doesNotThrow(() => saveDraft(throwing, "x"));
  assert.doesNotThrow(() => saveDraft(null, "x"));
});

test("drafts round trip through storage under the draft key", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(loadDraft(storage), null);
  saveDraft(storage, "resource {}");
  assert.equal(store.get(DRAFT_KEY), "resource {}");
  assert.equal(loadDraft(storage), "resource {}");
});

test("Copy to edit asks only before replacing a different draft", () => {
  assert.equal(copyNeedsConfirm(null, "x"), false);
  assert.equal(copyNeedsConfirm("  ", "x"), false);
  assert.equal(copyNeedsConfirm("x", "x"), false);
  assert.equal(copyNeedsConfirm("mine", "x"), true);
});
