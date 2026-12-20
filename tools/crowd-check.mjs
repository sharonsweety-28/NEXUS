// Ask the crowd headless: how fast do reports get confirmed (or cleared) when the city asks the
// 3 best-placed riders, compared with waiting for passing drivers to answer on their own?
import { readFile } from "node:fs/promises";
import { RoadGraph } from "../js/graph.js";
import { Simulation } from "../js/sim.js";
import { Reports } from "../js/reports.js";
const g = new RoadGraph(JSON.parse(await readFile(new URL("../data/roads.json", import.meta.url))));
const MAJOR = new Set(["trunk", "primary", "secondary"]);
const run = (ask, seed) => {
  const sim = new Simulation(g, [], { mode: "coordinated", demand: 80, seed });
  sim.reports = new Reports(sim, 31 + seed);
  sim.reports.askCrowd = ask;
  const out = [];
  for (let i = 0; i < 40 * 120; i++) {
    sim.step(0.5);
    // every 2 minutes, a driver's phone reports something on a busy main road: half real potholes, half false alarms
    if (i > 600 && i % 240 === 0) {
      const busy = g.edges.filter((e) => MAJOR.has(e.type) && e.len > 100 && sim.occ[e.id] > 3 && !sim.reports.byEdge.has(e.id));
      const e = busy[(i / 240) % busy.length | 0];
      if (!e) continue;
      const real = (i / 240) % 2 === 0;
      if (real) sim.reports.truePotholes.add(e.id); else sim.reports.truePotholes.delete(e.id);
      const r = sim.reports.add("pothole", e.id, e.len * 0.6, "tester");
      out.push({ r, real });
    }
  }
  return out.map(({ r, real }) => ({ real, status: r.status, secs: r.status === "confirmed" || r.status === "crew" ? r.confirmedT - r.t : r.closedT != null ? r.closedT - r.t : null, asked: (r.asked || []).length, nearby: r.nearby || 0 }));
};
const summary = (rows, label) => {
  const real = rows.filter((x) => x.real), fake = rows.filter((x) => !x.real);
  const conf = real.filter((x) => x.status === "confirmed");
  const cleared = fake.filter((x) => x.status === "cleared");
  const wrong = fake.filter((x) => x.status === "confirmed").length + real.filter((x) => x.status === "cleared").length;
  const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b.secs, 0) / xs.length) : null);
  const asked = rows.reduce((a, b) => a + b.asked, 0) / rows.length, nearby = rows.reduce((a, b) => a + b.nearby, 0) / rows.length;
  console.log(`${label}: real potholes confirmed ${conf.length}/${real.length} (avg ${avg(conf)} s); false alarms cleared ${cleared.length}/${fake.length} (avg ${avg(cleared)} s); wrong outcomes ${wrong}; riders asked per report ${asked.toFixed(1)} of ~${Math.round(nearby)} nearby`);
};
for (const ask of [false, true]) summary([1, 2, 3].flatMap((s) => run(ask, s)), ask ? "asking 3 riders" : "waiting for passers-by");
