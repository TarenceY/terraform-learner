// What the Explore page shows: "Your Terraform" (the draft) or one of the
// examples, picked from the header or by the address's #example=<name>.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DRAFT_KEY, EXAMPLES, STARTER, copyNeedsConfirm, exampleFromHash, hashFor, loadDraft, saveDraft } from "../dist/js/sources.js";

test("the four examples, three-tier first as the starter, and today's draft key", () => {
  assert.deepEqual([...EXAMPLES], ["three-tier", "guarded-db", "nacl-trap", "broken-net"]);
  assert.equal(STARTER, "three-tier");
  assert.equal(DRAFT_KEY, "tfsandbox-draft");
});

test("exampleFromHash reads #example=<name> for a known example only", () => {
  assert.equal(exampleFromHash("#example=nacl-trap"), "nacl-trap");
  for (const hash of ["#example=nope", "#example=", "", "#foo", "#example=three-tier&x=1"]) {
    assert.equal(exampleFromHash(hash), null, JSON.stringify(hash));
  }
});

test("hashFor gives no hash for your Terraform and #example=<name> for an example", () => {
  assert.equal(hashFor("yours"), "");
  assert.equal(hashFor("guarded-db"), "#example=guarded-db");
  for (const name of EXAMPLES) assert.equal(exampleFromHash(hashFor(name)), name);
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

test("Copy to edit asks only before replacing a draft the person wrote", () => {
  const S = "starter text";
  const E = "example text";
  for (const draft of [null, "", "  \n", S, E]) assert.equal(copyNeedsConfirm(draft, S, E), false, JSON.stringify(draft));
  assert.equal(copyNeedsConfirm("my own", S, E), true);
});
