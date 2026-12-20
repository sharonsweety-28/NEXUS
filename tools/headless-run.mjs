// Runs the comparison without a browser, to check and tune the simulation.
import { readFile } from "node:fs/promises";
import { RoadGraph } from "../js/graph.js";
import { runScenario } from "../js/compare.js";
import { GANDHIPURAM } from "../js/sim.js";

const roads = JSON.parse(await readFile(new URL("../data/roads.json", import.meta.url)));
const allPlaces = JSON.parse(await readFile(new URL("../data/places.json", import.meta.url)));
const MAJOR = /K.? ?G.? Hospital|Kumaran Hospital|Kongunad Hospital|Ramakrishna Hospital|Medical College|Government Hospital|Ellen Multispeciality|Sathya Medical|Vijaya Hospitals/i;
const places = allPlaces.filter((p) => p.kind === "police" || (MAJOR.test(p.name) && !/blood bank/i.test(p.name)));
const graph = new RoadGraph(roads);
const demand = +(process.argv[2] || 70);

for (const mode of ["selfish", "coordinated"]) {
  const t0 = Date.now();
  const r = await runScenario(graph, places, { mode, demand, accidentLatLng: GANDHIPURAM });
  console.log(mode, `(${((Date.now() - t0) / 1000).toFixed(1)}s)`, JSON.stringify(r, (k, v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v)));
}
