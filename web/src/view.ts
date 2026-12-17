// What the page is looking at: the selected trip and the filter that narrows
// the line board. Pure, so it can be kept honest across edits: after every
// run, reconcile() drops anything that points at a trip or server that's gone.

import type { Scene } from "./types.js";

export type Filter = { kind: "building"; buildingId: string } | { kind: "stop"; carIds: string[] };

// A turnstile (a server's security groups) or a fence (a subnet's network
// ACL) the person asked to look inside.
export type Inspect = { kind: "turnstile"; buildingId: string } | { kind: "fence"; districtId: string };

export type View = { selected: string | null; filter: Filter | null; inspect: Inspect | null };

// The trips a filter shows, and the board's title for them; null when the
// filter no longer matches anything in this scene. A server filter is worked
// out from the scene each time, so trips added to that server show up.
export function filterTrips(filter: Filter, scene: Scene): { title: string; ids: string[] } | null {
  if (filter.kind === "building") {
    const building = scene.buildings.find((b) => b.id === filter.buildingId);
    if (!building) return null;
    return {
      title: `Trips from ${building.label}`,
      ids: scene.cars.filter((c) => c.source === building.id).map((c) => c.id),
    };
  }
  const present = new Set(scene.cars.map((c) => c.id));
  const ids = filter.carIds.filter((id) => present.has(id));
  return ids.length ? { title: "Trips stopped here", ids } : null;
}

export function reconcile(view: View, scene: Scene): View {
  const selected = view.selected && scene.cars.some((c) => c.id === view.selected) ? view.selected : null;
  let filter = view.filter;
  if (filter) {
    const trips = filterTrips(filter, scene);
    if (!trips) filter = null;
    else if (filter.kind === "stop") filter = { kind: "stop", carIds: trips.ids };
  }
  const target = view.inspect;
  const inspect =
    target &&
    (target.kind === "turnstile"
      ? scene.buildings.some((b) => b.id === target.buildingId)
      : scene.districts.some((d) => d.id === target.districtId))
      ? target
      : null;
  return { selected, filter, inspect };
}

// Clicking the selected trip again deselects it, which brings the map's stop
// badges back.
export function selectTrip(view: View, carId: string): View {
  return { ...view, selected: view.selected === carId ? null : carId, inspect: null };
}

// Looking inside a gate and looking at a trip share the side panel, so the
// gate takes over from the trip; the filter stays.
export function inspectGate(view: View, target: Inspect): View {
  return { ...view, selected: null, inspect: target };
}

export function clickBuilding(view: View, buildingId: string): View {
  const same = view.filter?.kind === "building" && view.filter.buildingId === buildingId;
  return { ...view, filter: same ? null : { kind: "building", buildingId } };
}

export function clickStop(view: View, carIds: string[]): View {
  return { selected: carIds[0] ?? view.selected, filter: { kind: "stop", carIds }, inspect: carIds.length ? null : view.inspect };
}

// Which view draws the map. City is the default; the person's pick is
// remembered in the browser, and anything but a stored "plain" means City.
export type MapMode = "city" | "plain";

export const MAP_MODE_KEY = "tfsandbox-map-mode";

export function loadMapMode(storage: Pick<Storage, "getItem">): MapMode {
  return storage.getItem(MAP_MODE_KEY) === "plain" ? "plain" : "city";
}

export function saveMapMode(storage: Pick<Storage, "setItem">, mode: MapMode): void {
  storage.setItem(MAP_MODE_KEY, mode);
}
