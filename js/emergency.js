// Emergency layer: accident -> automatic dispatch (hospital, police) -> ambulance with
// lane-clearing alerts to nearby drivers -> matching nearby first-aid volunteers.

import { haversine } from "./graph.js";
import { mulberry32, fmtDuration, fmtMinutes } from "./sim.js";

const VOLUNTEER_NAMES = [
  "Priya", "Karthik", "Divya", "Arun", "Meena", "Suresh", "Lakshmi", "Vignesh", "Anitha", "Ravi",
  "Kavya", "Senthil", "Nandhini", "Bala", "Revathi", "Gokul", "Sangeetha", "Hari", "Deepa", "Manoj",
  "Swathi", "Prakash", "Janani", "Dinesh", "Keerthana", "Muthu", "Pooja", "Ashok",
];
const FALLBACK_PLACES = [
  { kind: "hospital", name: "Government Hospital", lat: 11.0006, lon: 76.9706 },
  { kind: "hospital", name: "City Hospital, Gandhipuram", lat: 11.0215, lon: 76.9634 },
  { kind: "police", name: "Gandhipuram Police Station", lat: 11.0168, lon: 76.9628 },
  { kind: "police", name: "Race Course Police Station", lat: 11.0031, lon: 76.9771 },
];
const CLEAR_AHEAD_M = 350, BEHIND_M = 150, HOLD_AHEAD_M = 450;

export class Emergency {
  constructor(sim, seed) {
    this.sim = sim;
    this.g = sim.g;
    this.rng = mulberry32(seed);
    this.incident = null;
    this.views = {}; // the message each role sees right now
    const places = sim.places && sim.places.length ? sim.places : FALLBACK_PLACES;
    const g = this.g;
    const usable = (i) => g.out[i].length > 0 && g.inc[i].length > 0;
    this.hospitals = places.filter((p) => p.kind === "hospital").map((p) => ({ ...p, node: g.nearestNode([p.lat, p.lon], usable) }));
    this.police = places.filter((p) => p.kind === "police").map((p) => ({ ...p, node: g.nearestNode([p.lat, p.lon], usable) }));
    if (!this.hospitals.length || !this.police.length) {
      const fb = FALLBACK_PLACES.map((p) => ({ ...p, node: g.nearestNode([p.lat, p.lon], usable) }));
      if (!this.hospitals.length) this.hospitals = fb.filter((p) => p.kind === "hospital");
      if (!this.police.length) this.police = fb.filter((p) => p.kind === "police");
    }
    this.createVolunteers();
  }

  createVolunteers() {
    const g = this.g, r = this.rng;
    const center = [11.0176, 76.9662];
    const candidates = [];
    for (let i = 0; i < g.nodes.length; i++) {
      if (g.out[i].length && haversine(g.nodes[i], center) < 1400) candidates.push(i);
    }
    this.volunteers = [];
    for (let k = 0; k < 28 && candidates.length; k++) {
      const node = candidates[Math.floor(r() * candidates.length)];
      this.volunteers.push({
        id: k + 1,
        name: VOLUNTEER_NAMES[k % VOLUNTEER_NAMES.length],
        trained: r() < 0.45,
        available: r() < 0.8,
        node,
        home: g.nodes[node].slice(),
        state: "idle",
      });
    }
  }

  get platform() {
    return this.sim.mode === "coordinated";
  }

  // With the platform, drivers ahead clear a lane, so the ambulance plans on near free-flow speeds.
  ambulanceCost = (e) => e.len / (e.freeSpeed * 1.15 * (1 - 0.3 * Math.min(1, this.sim.ratio[e.id])) * this.sim.edgeFactor[e.id]);

  // ---------------- trigger ----------------
  // opts.edgeId/opts.d place the crash exactly; opts.ambulancePlan = { path, pos } scripts the
  // ambulance's approach (used by the user app to send an ambulance up behind the user's car).
  trigger(latlng, severity = "Serious", opts = {}) {
    if (this.incident && !this.incident.closed) return null;
    const g = this.g, sim = this.sim;
    const hit = opts.edgeId != null
      ? { edge: g.edges[opts.edgeId], d: opts.d }
      : g.nearestEdgePoint(latlng, (e) => !e.residential) || g.nearestEdgePoint(latlng);
    const edge = hit.edge;
    const reverse = g.out[edge.to].map((id) => g.edges[id]).find((e) => e.to === edge.from && e.name === edge.name);
    const blocked = [edge.id, reverse && reverse.id].filter((x) => x != null);
    for (const id of blocked) sim.edgeFactor[id] = 0.35;
    const at = g.pointAt(edge, hit.d);
    this.incident = {
      t0: sim.t,
      severity,
      edge, d: hit.d, at, blocked,
      road: edge.name,
      detectAt: sim.t + (this.platform ? 5 : 120), // automatic detection vs a bystander calling
      detected: false,
      timeline: [],
      closed: false,
      ambPlan: opts.ambulancePlan || null,
    };
    for (const v of this.volunteers) v.state = "idle";
    this.views = {};
    sim.log("accident", `Accident on ${edge.name}`);
    return this.incident;
  }

  note(text) {
    const inc = this.incident;
    inc.timeline.push({ t: this.sim.t, text });
    this.sim.log("emergency", text);
  }

  // ---------------- update ----------------
  update(dt) {
    const inc = this.incident;
    if (!inc || inc.closed) return;
    const sim = this.sim, t = sim.t;

    if (!inc.detected && t >= inc.detectAt) this.dispatch();
    if (!inc.detected) return;

    // Hospital / police acknowledgements
    for (const unit of [inc.hospitalUnit, inc.policeUnit]) {
      if (unit.status === "notified" && t >= unit.ackAt) {
        unit.status = "acknowledged";
        this.note(`${unit.place.name} acknowledged`);
      }
    }

    // Ambulance
    const amb = inc.ambulance;
    if (amb.state === "preparing" && t >= amb.departAt) this.startLeg(amb, "toScene");
    if (amb.state === "toScene" || amb.state === "toHospital") this.moveAmbulance(amb, dt);
    if (amb.state === "onScene" && t >= amb.leaveAt) this.startLeg(amb, "toHospital");

    // Police unit (moves with traffic)
    const pol = inc.police;
    if (pol.state === "preparing" && t >= pol.departAt) {
      pol.state = "toScene";
      pol.path = this.routeTo(pol.node, this.platform ? sim.predCost : sim.navCost);
      pol.idx = 0; pol.pos = 0;
    }
    if (pol.state === "toScene") {
      if (this.moveAlong(pol, (e) => Math.max(sim.speed[e.id], 3), dt)) {
        pol.state = "onScene";
        inc.policeArrive = t;
        for (const id of inc.blocked) sim.edgeFactor[id] = 0.6;
        this.note("Police on scene, managing traffic around the crash");
      }
    }

    this.updateVolunteers(dt);
    this.updateDriverAlerts();
    this.updateViews();
  }

  dispatch() {
    const inc = this.incident, sim = this.sim, g = this.g;
    inc.detected = true;
    inc.detectedT = sim.t;
    this.note(this.platform
      ? "Crash detected automatically; hospital and police notified"
      : "A bystander calls the emergency line and reports the crash");
    const cost = this.platform ? this.ambulanceCost : sim.navCost;
    const target = inc.edge.from;
    const nearest = (list) => {
      let best = null;
      for (const p of list) {
        const path = g.route(p.node, target, cost);
        if (!path) continue;
        const c = sim.pathCost(path, cost);
        if (!best || c < best.c) best = { p, c };
      }
      return best ? best.p : list[0];
    };
    const hosp = nearest(this.hospitals);
    const pol = nearest(this.police);
    const delay = this.platform ? 0 : 60; // manual dispatch takes longer to relay
    inc.hospitalUnit = { place: hosp, status: "notified", ackAt: sim.t + delay + 12 };
    inc.policeUnit = { place: pol, status: "notified", ackAt: sim.t + delay + 18 };
    inc.ambulance = { node: hosp.node, hospital: hosp, state: "preparing", departAt: sim.t + (inc.ambPlan ? 0 : delay + 40), path: [], idx: 0, pos: 0 };
    inc.police = { node: pol.node, state: "preparing", departAt: sim.t + delay + 50, path: [], idx: 0, pos: 0 };
    if (this.platform) this.matchVolunteers();
  }

  // Route from a node to the crash point (ends part-way along the crash edge).
  routeTo(node, cost) {
    const inc = this.incident;
    const p = this.g.route(node, inc.edge.from, cost) || [];
    return [...p, inc.edge.id];
  }

  startLeg(amb, leg) {
    const sim = this.sim, inc = this.incident;
    // With the platform the ambulance gets a lane-cleared, congestion-aware route; without, the usual app route.
    const cost = this.platform ? this.ambulanceCost : sim.navCost;
    if (leg === "toScene" && inc.ambPlan) {
      amb.path = inc.ambPlan.path.slice();
      amb.idx = 0; amb.pos = inc.ambPlan.pos;
      amb.endPos = inc.d;
      this.note("Ambulance on an emergency run");
    } else if (leg === "toScene") {
      amb.path = this.routeTo(amb.node, cost);
      amb.idx = 0; amb.pos = 0;
      amb.endPos = inc.d;
      this.note(`Ambulance leaves ${amb.hospital.name}`);
    } else {
      const from = inc.edge.to;
      amb.path = this.g.route(from, amb.hospital.node, cost) || [];
      amb.path.unshift(inc.edge.id);
      amb.idx = 0; amb.pos = inc.d;
      amb.endPos = null;
      this.note(`Ambulance heads back to ${amb.hospital.name} with the patient`);
    }
    amb.state = leg;
    this.setAvoid(amb);
  }

  // New suggestions steer other drivers away from the ambulance's path.
  setAvoid(amb) {
    const sim = this.sim;
    sim.avoid.fill(1);
    if (!this.platform) return;
    for (let k = amb.idx; k < amb.path.length; k++) sim.avoid[amb.path[k]] = 3;
  }

  moveAmbulance(amb, dt) {
    const sim = this.sim, inc = this.incident;
    const speedFn = (e) => {
      const free = e.freeSpeed * 1.15;
      if (this.platform) return free * (1 - 0.3 * Math.min(1, sim.ratio[e.id])); // lane cleared ahead
      return Math.max(sim.speed[e.id] * 1.3, 2); // siren only: stuck in the queue
    };
    const arrived = this.moveAlong(amb, speedFn, dt);
    if (!arrived) return;
    if (amb.state === "toScene") {
      amb.state = "onScene";
      inc.ambulanceArrive = sim.t;
      amb.leaveAt = sim.t + 300; // about 5 min treating the patient at the scene
      this.note(`Ambulance on scene ${fmtDuration(sim.t - inc.t0)} after the crash`);
    } else {
      amb.state = "atHospital";
      inc.hospitalArrive = sim.t;
      inc.closed = true;
      for (const id of inc.blocked) sim.edgeFactor[id] = 1;
      sim.avoid.fill(1);
      for (const v of sim.vehicles) { v.alert = null; v.sideTarget = 0; }
      this.note(`Patient at ${amb.hospital.name}, ${fmtDuration(sim.t - inc.t0)} after the crash`);
    }
  }

  // Generic mover along a path of edge ids; returns true when the end is reached.
  moveAlong(u, speedFn, dt) {
    const g = this.g;
    let remaining;
    while (true) {
      const e = g.edges[u.path[u.idx]];
      if (!e) return true;
      if (remaining === undefined) remaining = speedFn(e) * dt;
      const end = u.idx === u.path.length - 1 && u.endPos != null ? u.endPos : e.len;
      if (u.pos + remaining < end) { u.pos += remaining; return false; }
      remaining -= end - u.pos;
      if (u.idx === u.path.length - 1) { u.pos = end; return true; }
      u.idx++;
      u.pos = 0;
      if (u === this.incident.ambulance) this.setAvoid(u);
    }
  }

  position(u) {
    if (!u || !u.path || !u.path.length) return this.g.nodes[u.node];
    const e = this.g.edges[u.path[Math.min(u.idx, u.path.length - 1)]];
    return this.g.pointAt(e, u.pos);
  }

  // ---------------- lane clearing ----------------
  updateDriverAlerts() {
    const sim = this.sim, g = this.g, inc = this.incident;
    const amb = inc.ambulance;
    for (const v of sim.vehicles) {
      if (v.alert) { v.alert = null; v.sideTarget = 0; }
    }
    if (!this.platform || !(amb.state === "toScene" || amb.state === "toHospital")) return;

    // distance from the ambulance to the start of each upcoming edge
    const aheadStart = new Map();
    const aheadNodes = new Map();
    let acc = -amb.pos;
    for (let k = amb.idx; k < amb.path.length && acc < HOLD_AHEAD_M; k++) {
      const e = g.edges[amb.path[k]];
      aheadStart.set(e.id, acc);
      acc += e.len;
      aheadNodes.set(e.to, acc);
    }
    inc.alerted = inc.alerted || new Set();
    const ambEdge = amb.path[amb.idx];
    for (const v of sim.vehicles) {
      if (v.state !== "driving") continue;
      const eid = v.route[v.idx];
      let alert = null;
      if (aheadStart.has(eid)) {
        const gap = aheadStart.get(eid) + v.pos;
        if (gap > 0 && gap <= CLEAR_AHEAD_M) {
          const clearText = v.type === "two" || v.type === "cycle" ? "Move to the left edge and slow down"
            : v.type === "bus" || v.type === "truck" ? "Pull to the left and stop"
            : "Move to the left and slow down";
          alert = { kind: "clear", gap, text: clearText,
            why: `An ambulance is ${Math.round(gap)} m behind you on ${g.edges[eid].name}.` };
        } else if (gap <= 0 && gap > -BEHIND_M && eid === ambEdge) {
          alert = { kind: "behind", gap, text: "Ambulance ahead. Don't overtake",
            why: `You are ${Math.round(-gap)} m behind an ambulance on an emergency run.` };
        }
      }
      if (!alert) {
        const e = g.edges[eid];
        const next = v.route[v.idx + 1];
        if (aheadNodes.has(e.to) && next != null && !aheadStart.has(next) && !aheadStart.has(eid)) {
          const eta = (aheadNodes.get(e.to)) / (e.freeSpeed * 1.1);
          if (e.len - v.pos < 120) {
            alert = { kind: "hold", text: "Hold at the junction",
              why: `An ambulance crosses this junction in about ${fmtDuration(eta)}.` };
          }
        }
      }
      if (alert) {
        v.alert = alert;
        if (alert.kind === "clear") v.sideTarget = 4;
        if (!inc.alerted.has(v.id)) {
          inc.alerted.add(v.id);
          inc.alertedByType = inc.alertedByType || {};
          inc.alertedByType[v.type || "car"] = (inc.alertedByType[v.type || "car"] || 0) + 1;
        }
      }
    }
  }

  // ---------------- volunteers ----------------
  matchVolunteers() {
    const inc = this.incident, g = this.g;
    const walkCost = (e) => e.len / 5.5; // two-wheeler through traffic
    const scored = [];
    for (const v of this.volunteers) {
      const straight = haversine(v.home, inc.at);
      if (straight > 1600) continue;
      if (!v.available) { v.state = "unavailable"; continue; }
      const path = g.route(v.node, inc.edge.from, walkCost);
      if (!path) continue;
      const eta = path.reduce((s, id) => s + walkCost(g.edges[id]), 0) + inc.d / 5.5;
      // Training matters more than raw distance: a trained responder 2 minutes further away wins.
      const score = eta - (v.trained ? 120 : 0);
      scored.push({ v, path, eta, score });
    }
    scored.sort((a, b) => a.score - b.score);
    const ask = scored.slice(0, 4);
    for (const s of ask) {
      s.v.state = "asked";
      s.v.eta = s.eta;
      s.v.path = [...s.path, inc.edge.id];
      s.v.idx = 0; s.v.pos = 0; s.v.endPos = inc.d;
      s.v.replyAt = this.sim.t + 8 + this.rng() * 25;
      s.v.willAccept = this.rng() < (s.v.trained ? 0.8 : 0.6);
    }
    inc.volunteersAsked = ask.length;
    this.note(`Asked ${ask.length} nearby volunteers for help (${ask.filter((s) => s.v.trained).length} trained in first aid)`);
  }

  updateVolunteers(dt) {
    const inc = this.incident, sim = this.sim;
    for (const v of this.volunteers) {
      if (v.state === "asked" && sim.t >= v.replyAt) {
        const going = this.volunteers.filter((x) => x.state === "enroute" || x.state === "onScene").length;
        if (!v.willAccept) { v.state = "declined"; continue; }
        if (going >= 2) { v.state = "standby"; continue; }
        v.state = "enroute";
        this.note(`${v.name} accepted and is on the way (${fmtMinutes(v.eta)})`);
      }
      if (v.state === "enroute") {
        if (this.moveAlong(v, () => 5.5, dt)) {
          v.state = "onScene";
          if (!inc.firstAid) {
            inc.firstAid = sim.t;
            this.note(`${v.name} reached the scene${v.trained ? " and started first aid" : " and is helping"}`);
          }
        }
        v.posLL = this.position(v);
      }
    }
  }

  volunteerPosition(v) {
    return v.state === "enroute" || v.state === "onScene" ? v.posLL || v.home : v.home;
  }

  // ---------------- what each person sees ----------------
  updateViews() {
    const inc = this.incident, sim = this.sim;
    const amb = inc.ambulance;
    const ambEta = this.ambulanceEta();
    const views = {};
    const hospStatus = inc.hospitalUnit.status === "acknowledged" ? "Acknowledged" : "Notified";
    views.hospital = {
      who: inc.hospitalUnit.place.name, role: "Hospital",
      text: amb.state === "toHospital"
        ? `Patient arriving in ${fmtMinutes(ambEta)}. Prepare the trauma bay.`
        : `${inc.severity} crash on ${inc.road}. Ambulance dispatched.`,
      why: `You are the nearest hospital by travel time right now. Status: ${hospStatus}.`,
    };
    views.police = {
      who: inc.policeUnit.place.name, role: "Police",
      text: inc.police.state === "onScene" ? "On scene. Keep one lane open for the ambulance." : `Crash on ${inc.road}. Clear the junction for the ambulance.`,
      why: "Nearest station by travel time.",
    };
    views.ambulance = {
      who: "Ambulance crew", role: "Ambulance",
      text: amb.state === "preparing" ? "Get ready. Route loaded."
        : amb.state === "onScene" ? "On scene. Stabilise the patient."
        : amb.state === "atHospital" ? "Patient handed over."
        : `${amb.state === "toScene" ? "To the crash" : "To hospital"}: about ${fmtMinutes(ambEta)}`,
      why: this.platform ? "Route avoids the roads that are filling up, and drivers ahead are told to clear a lane."
        : "Fastest route from the usual navigation app. Nobody ahead is warned.",
    };
    const sample = (kind) => sim.vehicles.find((v) => v.alert && v.alert.kind === kind);
    for (const kind of ["clear", "hold", "behind"]) {
      const v = sample(kind);
      if (v) views["driver_" + kind] = { who: `Driver #${v.driver.id}`, role: "Driver", text: v.alert.text, why: v.alert.why, vid: v.id };
      else if (this.views["driver_" + kind]) views["driver_" + kind] = { ...this.views["driver_" + kind], stale: true };
    }
    const vol = this.volunteers.find((v) => v.state === "enroute" || v.state === "onScene")
      || this.volunteers.find((v) => v.state === "asked");
    if (vol) {
      views.volunteer = {
        who: `${vol.name}, volunteer`, role: "Volunteer",
        text: vol.state === "asked" ? `Someone needs help ${Math.round(haversine(vol.home, inc.at))} m away. Can you go?`
          : vol.state === "onScene" ? "You're on scene. Ambulance is on its way."
          : `Head to ${inc.road}. Ambulance arrives in about ${fmtMinutes(ambEta)}.`,
        why: vol.trained ? "You're trained in first aid and among the closest available."
          : "You're one of the closest available people.",
      };
    }
    this.views = views;
  }

  ambulanceEta() {
    const amb = this.incident.ambulance;
    if (!amb.path.length) return 0;
    let s = 0;
    for (let k = amb.idx; k < amb.path.length; k++) {
      const e = this.g.edges[amb.path[k]];
      const sp = this.platform ? e.freeSpeed : Math.max(this.sim.speed[e.id] * 1.3, 2);
      s += (k === amb.idx ? e.len - amb.pos : e.len) / sp;
    }
    return s;
  }
}
