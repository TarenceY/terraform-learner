import { test } from "node:test";
import assert from "node:assert/strict";
import { errorMessage, errorPlace, keepsMap } from "../dist/js/errors.js";

const err = (kind, file, line) => ({ kind, message: "boom isn't supported yet.", line, address: null, file });

test("place: file and line, file alone, line alone, neither", () => {
  assert.equal(errorPlace(err("unsupported", "m/main.tf", 4)), "m/main.tf, line 4: ");
  assert.equal(errorPlace(err("unsupported", "m/main.tf", null)), "m/main.tf: ");
  assert.equal(errorPlace(err("unsupported", null, 4)), "Line 4: ");
  assert.equal(errorPlace(err("unsupported", null, null)), "");
});

test("unsupported message carries the place", () => {
  assert.equal(errorMessage(err("unsupported", "a.tf", null), false), "a.tf: boom isn't supported yet.");
  assert.equal(errorMessage(err("unsupported", null, null), false), "boom isn't supported yet.");
});

test("parse message: four shapes, plus the last-map note", () => {
  assert.equal(errorMessage(err("parse", "a.tf", 3), false), "Can't read a.tf, line 3 yet.");
  assert.equal(errorMessage(err("parse", "a.tf", null), false), "Can't read a.tf yet.");
  assert.equal(errorMessage(err("parse", null, 3), false), "Can't read line 3 yet.");
  assert.equal(errorMessage(err("parse", null, null), true), "Can't read this Terraform yet. Showing your last working map.");
});

test("the last map stays for text the engine can't use, not for text with nothing to draw", () => {
  for (const kind of ["parse", "unsupported", "internal"]) assert.equal(keepsMap(err(kind, null, null)), true, kind);
  assert.equal(keepsMap(err("empty", null, null)), false);
});
