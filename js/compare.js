// Runs the same rush hour + accident twice (without and with coordination) and returns the numbers.
import { Simulation } from "./sim.js";

export const COMPARE_MINUTES = 20;
export const ACCIDENT_AT_S = 6 * 60;

export async function runScenario(graph, places, { mode, demand, accidentLatLng, seed = 7, onProgress, minutes = COMPARE_MINUTES }) {
  const sim = new Simulation(graph, places, { mode, demand, seed, autoApprove: true });
  const total = minutes * 60;
  const dt = 1;
  let jamSum = 0, jamN = 0;
  while (sim.t < total) {
    for (let k = 0; k < 60 && sim.t < total; k++) {
      sim.step(dt);
      if (accidentLatLng && !sim.emergency.incident && sim.t >= ACCIDENT_AT_S) sim.emergency.trigger(accidentLatLng);
    }
    const m = sim.metrics();
    jamSum += m.jammed; jamN++;
    if (onProgress) onProgress(sim.t / total);
    await new Promise((r) => setTimeout(r, 0));
  }
  // Trips requested between minute 2 and 12; unfinished ones count with their time so far.
  const trips = sim.completed.filter((c) => c.requestT > 120 && c.requestT < 720);
  for (const v of sim.vehicles) {
    if (v.state !== "done" && v.requestT > 120 && v.requestT < 720) trips.push({ tripTime: sim.t - v.requestT, freeTime: v.freeTime || 0 });
  }
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const inc = sim.emergency.incident;
  const since = (x) => (inc && x != null ? x - inc.t0 : null);
  return {
    mode,
    avgTrip: avg(trips.map((c) => c.tripTime)),
    avgDelay: avg(trips.map((c) => Math.max(0, c.tripTime - c.freeTime))),
    trips: trips.length,
    jammedAvg: jamSum / jamN,
    ambulanceOnScene: since(inc && inc.ambulanceArrive),
    patientAtHospital: since(inc && inc.hospitalArrive),
    firstAid: since(inc && (inc.firstAid ?? inc.ambulanceArrive)),
    driversAlerted: inc && inc.alerted ? inc.alerted.size : 0,
    alertedByType: (inc && inc.alertedByType) || {},
    followRate: sim.metrics().followRate,
    modelError: sim.metrics().modelError,
  };
}
