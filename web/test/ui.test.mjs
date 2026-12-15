// Pure helpers behind the page: per-port colours, grouping stopped cars that
// halt at the same spot into one badge, and the connection list rows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { portColours } from "../dist/js/colours.js";
import { connectionRows } from "../dist/js/connections.js";
import { layout, stopClusters } from "../dist/js/layout.js";

const here = dirname(fileURLToPath(import.meta.url));
const scene = JSON.parse(readFileSync(join(here, "three-tier.scene.json"), "utf8"));
const withPorts = (ports) => ({ ...scene, cars: ports.map((port, i) => ({ ...scene.cars[0], id: `c${i}`, port })) });

test("every port in the scene gets its own colour", () => {
  const colours = portColours(scene);
  const ports = [...new Set(scene.cars.map((c) => c.port))];
  assert.deepEqual(Object.keys(colours).map(Number).sort((a, b) => a - b), ports.sort((a, b) => a - b));
  assert.equal(new Set(Object.values(colours)).size, ports.length);
  assert.notEqual(colours[5432], colours[8080]);
});

test("443, 80 and 22 keep their fixed colours", () => {
  const colours = portColours(scene);
  assert.equal(colours[443], "#2563eb");
  assert.equal(colours[80], "#16a34a");
  assert.equal(colours[22], "#ea580c");
});

test("up to eleven ports are all distinct, and colours are deterministic", () => {
  const ports = [22, 80, 443, 3000, 3306, 5432, 6379, 8080, 8443, 9000, 9200];
  const colours = portColours(withPorts(ports));
  assert.equal(new Set(Object.values(colours)).size, ports.length);
  assert.deepEqual(colours, portColours(withPorts([...ports].reverse())));
});

test("stopped cars at the same point share one cluster", () => {
  const lay = layout(scene);
  const clusters = stopClusters(scene, lay);
  const blocked = scene.cars.filter((c) => c.blocked).map((c) => c.id).sort();
  assert.deepEqual(clusters.flatMap((c) => c.carIds).sort(), blocked);
  for (const cluster of clusters) {
    for (const id of cluster.carIds) {
      const p = lay.paths[id];
      assert.deepEqual(p.points[p.stopAt], { x: cluster.x, y: cluster.y }, id);
    }
  }
  assert.ok(clusters.some((c) => c.carIds.length > 1), "three-tier has a shared stop point");
  const keys = clusters.map((c) => `${c.x},${c.y}`);
  assert.equal(new Set(keys).size, keys.length);
});

test("connection rows: one per car, labelled with building names, stopped gate named", () => {
  const rows = connectionRows(scene);
  assert.deepEqual(rows.map((r) => r.id), scene.cars.map((c) => c.id));
  const row = rows.find((r) => r.id === "aws_instance.web>aws_instance.db:5432");
  assert.deepEqual(row, {
    id: "aws_instance.web>aws_instance.db:5432", label: "web → db:5432", port: 5432,
    reachable: false, gate: "Security group (destination)",
  });
  assert.equal(rows.find((r) => r.id === "aws_instance.web>internet:443").label, "web → internet:443");
  assert.equal(rows.find((r) => r.id === "aws_instance.web>internet:443").gate, null);
});
