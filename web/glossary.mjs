// Home's eight glossary cards, written at build time so Home runs no script.
// Names come from words.ts and chip colours from the map's own palette, so
// neither can drift from the map.
import { TERMS } from "./dist/js/words.js";
import { EC2_ROOF, GUARD_POST, NAT_BOOTH, PUBLIC_TOP, TOWN_GATE, VPC_FLOOR } from "./dist/js/palette.js";
import { LIGHT } from "./dist/js/look.js";

// The local road bed has no palette export; this equals the CSS
// `svg.iso .road.local .road-bed` stroke (the glossary test checks it).
const LOCAL_ROAD = "#7F8BA0";

const CARDS = [
  ["vpc", VPC_FLOOR.edge, "Your own private network. Everything else sits inside it."],
  ["subnet", PUBLIC_TOP.edge, "A block of addresses in the town. A public one has a route to the internet."],
  ["instance", EC2_ROOF.top, "A server. Trips start and end at one."],
  ["securityGroup", LIGHT.anything.colour, "At the building's door. Lets in only what its rules allow; replies always get back out."],
  ["networkAcl", GUARD_POST.top, "Around the neighbourhood. Checks every trip both ways, replies included."],
  ["routeTable", LOCAL_ROAD, "Where a subnet sends traffic. No road, no trip."],
  ["internetGateway", TOWN_GATE.top, "Where the road out meets the internet. Traffic can start from either side."],
  ["natGateway", NAT_BOOTH.top, "A one-way way out. Private servers can reach the internet; it can't start trips in."],
];

const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function glossaryHtml() {
  const items = CARDS.map(
    ([term, colour, line]) =>
      `<li><span class="chip" style="background:${colour}"></span><h3><span class="aws">${esc(TERMS[term].aws)}</span> <span class="analogy"><span class="sr-only">(</span>${esc(TERMS[term].analogy)}<span class="sr-only">)</span></span></h3><p>${esc(line)}</p></li>`,
  );
  return `<ul class="glossary">\n${items.join("\n")}\n</ul>`;
}
