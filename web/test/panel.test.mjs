// The panel's one-sentence "why" for every station, in metro or AWS words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { INTERNET_STATIONS, PAIR_STATIONS } from "../dist/js/board.js";
import { SHORT_WHY } from "../dist/js/panel.js";

const CITY_WORDS = /\b(doors?|guards?|roads?|cars?|districts?|city|cities|buildings?|streets?|bridges?)\b/i;
const gates = [...new Set([...INTERNET_STATIONS, ...PAIR_STATIONS].map(([gate]) => gate))];

test("every station has a one-sentence why", () => {
  for (const gate of gates) {
    assert.equal(typeof SHORT_WHY[gate], "string", gate);
    assert.ok(SHORT_WHY[gate].endsWith("."), gate);
  }
});

test("short whys use metro or AWS words only", () => {
  for (const [gate, text] of Object.entries(SHORT_WHY)) assert.doesNotMatch(text, CITY_WORDS, gate);
});

test("the NAT gates have their sentences", () => {
  assert.equal(SHORT_WHY["NAT subnet route"],
    "The NAT gateway's own subnet has no route to an internet gateway, so the exit leads nowhere.");
  assert.equal(SHORT_WHY["NAT subnet NACL"],
    "The network ACL on the NAT gateway's subnet blocked it, on the way through or on the way back.");
});
