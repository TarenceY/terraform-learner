// What the page is looking at: the selected trip and the filter that narrows
// the line board. Pure, so it can be kept honest across edits: after every
// run, reconcile() drops anything that points at a trip or server that's gone.

import type { Car, Scene } from "./types.js";

export type Filter = { kind: "building"; buildingId: string } | { kind: "stop"; carIds: string[] };

// A turnstile (a server's security groups) or a fence (a subnet's network
// ACL) the person asked to look inside.
export type Inspect = { kind: "turnstile"; buildingId: string } | { kind: "fence"; districtId: string };

// room is the server whose room is open; leftRoomFor is the trip the person
// walked out of the room for, so typing doesn't pull them back in.
export type View = {
  selected: string | null;
  filter: Filter | null;
  inspect: Inspect | null;
  room: string | null;
  leftRoomFor: string | null;
};

// The trips a filter shows, and the board's title for them; null when the
// filter no longer matches anything in this scene. A server filter is worked
// out from the scene each time, so trips added to that server show up.
export function filterTrips(filter: Filter, scene: Scene): { title: string; ids: string[] } | null {
  if (filter.kind === "building") {
    const building = scene.buildings.find((b) => b.id === filter.buildingId);
    if (!building) return null;
    return {
      title: `Connections from ${building.label}`,
      ids: scene.cars.filter((c) => c.source === building.id).map((c) => c.id),
    };
  }
  const present = new Set(scene.cars.map((c) => c.id));
  const ids = filter.carIds.filter((id) => present.has(id));
  return ids.length ? { title: "Connections stopped here", ids } : null;
}

// What a map is "of": the example's name plus its VPCs. A build runs when
// this differs from the last drawn map, so typing or adding trips (which keep
// the VPCs) never rebuilds the city.
export function networkKey(scene: Scene, exampleName: string | null): string {
  return `${exampleName ?? ""}|${scene.cities.map((c) => c.id).sort().join(",")}`;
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
  const room = view.room && scene.buildings.some((b) => b.id === view.room) ? view.room : null;
  const leftRoomFor = view.leftRoomFor && scene.cars.some((c) => c.id === view.leftRoomFor) ? view.leftRoomFor : null;
  return { selected, filter, inspect, room, leftRoomFor };
}

// Clicking the selected trip again deselects it, which brings the map's stop
// badges back. Picking a trip closes any room; a different trip forgets that
// the person left a room.
export function selectTrip(view: View, carId: string): View {
  const changed = view.selected !== carId;
  return changed ? pickTrip(view, carId) : { ...view, selected: null, inspect: null, room: null };
}

// Selects the trip whatever was selected before (Try your own trip): any
// room closes, and a different trip forgets that the person left a room.
export function pickTrip(view: View, carId: string): View {
  const changed = view.selected !== carId;
  return { ...view, selected: carId, inspect: null, room: null, leftRoomFor: changed ? null : view.leftRoomFor };
}

// True when the building is where the trip starts or, between servers, ends.
export function onTripPath(car: Car, buildingId: string): boolean {
  return car.source === buildingId || car.destination === buildingId;
}

// Looking inside a gate and looking at a trip share the side panel, so the
// gate takes over from the trip; the filter stays. A turnstile on the
// selected trip's path keeps the trip and opens that server's room instead.
export function inspectGate(view: View, target: Inspect, scene: Scene): View {
  if (target.kind === "turnstile") {
    const car = scene.cars.find((c) => c.id === view.selected);
    if (car && onTripPath(car, target.buildingId)) return { ...view, inspect: null, room: target.buildingId };
    return { ...view, selected: null, inspect: target, room: target.buildingId };
  }
  return { ...view, selected: null, inspect: target };
}

export function openRoom(view: View, buildingId: string): View {
  return { ...view, room: buildingId };
}

export function leaveRoom(view: View): View {
  return { ...view, room: null, leftRoomFor: view.selected };
}

// Escape steps out one level: the room first, then the selected trip.
export function pressEscape(view: View): View {
  return view.room ? leaveRoom(view) : { ...view, selected: null };
}

// The server whose room should open by itself because the trip stopped at its
// security group, unless that room is already open or the person left it.
export function shouldAutoZoom(view: View, car: Car | null, _scene: Scene): string | null {
  if (!car || !car.blocked) return null;
  const id =
    car.blocked.gate === "Security group"
      ? car.source
      : car.blocked.gate === "Security group (destination)"
        ? car.destination
        : null;
  if (!id || view.room === id || view.leftRoomFor === car.id) return null;
  return id;
}

// The server a passed trip's "Look inside" opens.
export function lookInsideTarget(car: Car): string | null {
  if (!car.reachable) return null;
  return car.destination === "internet" ? car.source : car.destination;
}

export function clickBuilding(view: View, buildingId: string): View {
  const same = view.filter?.kind === "building" && view.filter.buildingId === buildingId;
  return { ...view, filter: same ? null : { kind: "building", buildingId } };
}

// Picks the stop's first trip, by the same room rules as selectTrip: any
// room closes, and a different trip forgets that the person left a room.
export function clickStop(view: View, carIds: string[]): View {
  const selected = carIds[0] ?? view.selected;
  const changed = selected !== view.selected;
  return {
    ...view,
    selected,
    filter: { kind: "stop", carIds },
    inspect: carIds.length ? null : view.inspect,
    room: null,
    leftRoomFor: changed ? null : view.leftRoomFor,
  };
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
