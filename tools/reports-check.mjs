// Citizen reports headless: simulated drivers report potholes and jams, others confirm or clear them.
import { readFile } from "node:fs/promises";
import { RoadGraph } from "../js/graph.js";
import { Simulation } from "../js/sim.js";
import { Reports } from "../js/reports.js";
const g = new RoadGraph(JSON.parse(await readFile(new URL("../data/roads.json", import.meta.url))));
const sim = new Simulation(g, [], { mode: "coordinated", demand: 80, seed: 4 });
sim.reports = new Reports(sim);
// a false report: heavy traffic on an empty road
const quiet = g.edges.find((e) => e.type === "primary" && e.len > 100);
for (let i = 0; i < 20 * 120; i++) {
  sim.step(0.5);
  if (i === 600) sim.reports.add("traffic", quiet.id, 50, "phone");
}
for (const r of sim.reports.list) console.log(r.kind.padEnd(8), r.status.padEnd(9), `yes ${r.yes} no ${r.no}`, r.road);
const v = sim.vehicles.find((x) => x.state === "driving" && sim.reports.ahead(x, 300));
if (v) console.log("advice:", JSON.stringify(sim.advise(v)));
