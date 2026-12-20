// Runs the city agents headless: junction snapping, forecasts and their measured accuracy,
// incident detection and safety decisions. Usage: node tools/agents-check.mjs
import { readFile } from "node:fs/promises";
import { RoadGraph, haversine } from "../js/graph.js";
import { Simulation, GANDHIPURAM } from "../js/sim.js";
import { CityAgents, LEVELS } from "../js/agents.js";

const roads = JSON.parse(await readFile(new URL("../data/roads.json", import.meta.url)));
const allPlaces = JSON.parse(await readFile(new URL("../data/places.json", import.meta.url)));
const MAJOR = /K.? ?G.? Hospital|Kumaran Hospital|Kongunad Hospital|Ramakrishna Hospital|Medical College|Government Hospital|Ellen Multispeciality|Sathya Medical|Vijaya Hospitals/i;
const places = allPlaces.filter((p) => p.kind === "police" || (MAJOR.test(p.name) && !/blood bank/i.test(p.name)));
const g = new RoadGraph(roads);
const sim = new Simulation(g, places, { mode: "coordinated", demand: 80, seed: 3 });
sim.city = new CityAgents(sim);
const city = sim.city;
for (const j of city.junctions) console.log("junction", j.name, "->", j.roads, Math.round(haversine(j.at, j.want)) + "m", "inc", j.inc.length);

const run = (min) => { for (let i = 0; i < min * 120; i++) sim.step(0.5); };
run(10);
sim.setWeather("light");
run(4);
// block the busiest main road out of Gandhipuram
const gj = city.junctions[0];
const out = [...gj.out].sort((a, b) => sim.ratio[b] - sim.ratio[a])[0];
sim.setBlock(out, 0.3, "A broken-down bus");
city.pedestrianSurge(gj.id);
run(2);
sim.emergency.trigger(GANDHIPURAM, "Serious");
run(4);
for (const j of city.junctions) {
  const s = j.state, f = j.forecast;
  console.log(j.name.padEnd(24), `${Math.round(s.density * 100)}%`, LEVELS[s.level].padEnd(9), `q ${s.queue}m`, `ppl ${s.people}${s.crossing ? "*" : ""}`,
    "f:", f.horizons.map((h) => Math.round(h.density * 100)).join("/"), s.emergency ? "AMB" : "", s.obstructed ? "BLOCK" : "");
}
console.log("accuracy", city.accuracy());
console.log("incidents", city.incidents.map((i) => `${i.label} @ ${i.name} ${i.status} ${i.confidence}`));
console.log("agents", city.agents.map((a) => `${a.name}: ${a.last}`).join("\n  "));
for (const d of city.decisions.slice(0, 4)) console.log("decision", d.junction, "|", d.winner.title, "| conflicts:", d.conflicts.map((c) => c.id).join(","), "| rejected:", d.rejected.length, "|", d.why);
city.safetySilent = true;
run(1);
console.log("silent ->", city.decision.winner.title, city.decision.stale);

// community help: a flat tyre on a main road
const { Community } = await import("../js/community.js");
const services = JSON.parse(await readFile(new URL("../data/services.json", import.meta.url)));
sim.community = new Community(sim, services);
const car = sim.vehicles.find((v) => v.state === "driving" && v.type === "car" && g.edges[v.route[v.idx]].type === "trunk") || sim.vehicles.find((v) => v.state === "driving" && v.type === "car");
const req = sim.community.ask(car, "puncture");
for (let i = 0; i < 25 * 120 && req.status !== "done"; i++) sim.step(0.5);
console.log("help", req.status, req.shop && `${req.shop.name} ${Math.round(req.shop.dist)}m`);
for (const l of req.log) console.log("  ", Math.round(l.t), l.text);
