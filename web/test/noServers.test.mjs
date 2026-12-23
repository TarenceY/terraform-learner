// A network with no servers still draws, in both views: its VPC, its subnets
// and its internet gateway. So does a VPC with nothing in it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderCity } from "../dist/js/city.js";
import { layout } from "../dist/js/layout.js";
import { renderPlain } from "../dist/js/plain.js";
import { useDom } from "./dom.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const twoAz = JSON.parse(readFileSync(join(here, "two-az.scene.json"), "utf8"));
const vpcOnly = { ...twoAz, cities: [{ ...twoAz.cities[0], gate: null }], districts: [] };
const opts = { onBuildingClick() {}, onStopClick() {}, onInspect() {}, highlight: null, route: null };

function draw(render, scene) {
  useDom();
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const box = render(svg, scene, layout(scene), opts);
  return { svg, box };
}

for (const render of [renderCity, renderPlain]) {
  for (const [name, scene] of [["two-az", twoAz], ["a VPC on its own", vpcOnly]]) {
    test(`${render.name}: ${name} draws with real coordinates`, () => {
      const { svg, box } = draw(render, scene);
      assert.ok([box.x, box.y, box.w, box.h].every(Number.isFinite), JSON.stringify(box));
      assert.ok(box.w > 0 && box.h > 0);
      assert.doesNotMatch(svg.outerHTML, /NaN|undefined|Infinity/);
      assert.ok(svg.textContent.includes("main-vpc"));
      assert.equal(svg.querySelectorAll(".turnstile").length, 0);
    });
  }

  test(`${render.name}: two-az shows both public subnets and the internet gateway`, () => {
    const words = draw(render, twoAz).svg.textContent;
    for (const label of ["public-1", "public-2", "Internet gateway"]) assert.ok(words.includes(label), label);
    assert.ok(!words.includes("No internet gateway"));
  });

  test(`${render.name}: a VPC on its own says it has no internet gateway`, () => {
    assert.ok(draw(render, vpcOnly).svg.textContent.includes("No internet gateway"));
  });
}
