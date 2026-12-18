// One vocabulary for the whole site: the AWS term first, the analogy word
// (what the map draws) in brackets after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STALE_WORDS, TERMS, named } from "../dist/js/words.js";

test("named() puts the AWS term first and the analogy in brackets", () => {
  assert.equal(named("securityGroup"), "Security group (turnstile)");
  assert.equal(named("networkAcl"), "Network ACL (fence)");
  assert.equal(named("internetGateway"), "Internet gateway (town gate)");
  assert.equal(named("publicSubnet"), "Public subnet (neighbourhood with a road out)");
  assert.equal(named("privateSubnet"), "Private subnet (neighbourhood)");
  assert.equal(named("vpc"), "VPC (town)");
  assert.equal(named("instance"), "EC2 instance (building)");
  assert.equal(named("routeTable"), "Route table (road signs)");
  assert.equal(named("defaultRoute"), "0.0.0.0/0 route (road out of town)");
  assert.equal(named("natGateway"), "NAT gateway (exit booth)");
  assert.equal(named("connection"), "Connection (trip)");
  assert.equal(named("subnet"), "Subnet (neighbourhood)");
});

test("the internet has no analogy word", () => {
  assert.equal(named("internet"), "Internet");
});

test("every AWS term starts with a capital or a digit and holds no bracket", () => {
  for (const [term, { aws }] of Object.entries(TERMS)) {
    assert.match(aws, /^[A-Z0-9]/, term);
    assert.ok(!aws.includes("("), term);
  }
});

test("STALE_WORDS catches every leftover metro word", () => {
  for (const word of ["metro", "Metros", "ticket gate", "Zone barriers", "line map", "mainline interchange", "home station", "station zone", "guard post", "line out of town", "destination station"]) {
    assert.match(word, STALE_WORDS, word);
  }
});

test("STALE_WORDS leaves the new vocabulary alone", () => {
  for (const term of Object.keys(TERMS)) assert.doesNotMatch(named(term), STALE_WORDS, term);
  for (const words of ["road out of town", "exit booth", "low fence", "destination neighbourhood"]) assert.doesNotMatch(words, STALE_WORDS, words);
});
