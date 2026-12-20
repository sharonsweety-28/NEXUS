// Citizen reports: drivers report potholes, heavy traffic, blocked roads and waterlogging in two taps.
// Drivers who pass the spot later are asked "Still there?"; enough yeses confirm a report, enough
// noes clear it. Confirmed hazards change other drivers' speed/lane advice and routes.
// Simulated drivers report and confirm too, so the list fills up on its own during the demo.
//
// Ask the crowd: instead of waiting for someone to happen to answer, the moment a report comes in
// the city asks the 3 riders best placed to see the spot (heading there, close, and right often
// before) one yes/no question. Each answer later counts towards that rider's track record.
// Only those few are asked, not everyone nearby.
// No DOM code: the control room and the phone both attach this to their simulation.

import { mulberry32 } from "./sim.js";
// Simulated riders' names, for the control room's lists.
const FIRST = ["Ravi", "Priya", "Karthik", "Meena", "Senthil", "Divya", "Arun", "Lakshmi", "Vignesh", "Kavya", "Suresh", "Anitha", "Manoj", "Deepa", "Prakash", "Revathi", "Bala", "Nandhini", "Gokul", "Sangeetha", "Murugan", "Keerthana", "Dinesh", "Saranya", "Hari", "Janani", "Ashok", "Pavithra", "Rajesh", "Swathi", "Naveen", "Gayathri"];
const INITIAL = "ABCDEGHJKMNPRSTV";
const riderLabel = (d) => `${FIRST[d.id % FIRST.length]} ${INITIAL[Math.floor(d.id / FIRST.length) % INITIAL.length]}.`; // unique for the first 512 riders

export const REPORT_KINDS = {
  accident: { label: "Accident", icon: "!", lasts: 0 },
  pothole: { label: "Pothole", icon: "◉", lasts: Infinity },
  traffic: { label: "Heavy traffic", icon: "≡", lasts: 900 },
  blocked: { label: "Road blocked", icon: "⛔", lasts: 1800 },
  water: { label: "Waterlogging", icon: "≈", lasts: 2400 },
};
const NEED = 3; // votes needed to confirm or clear a report
const ASK = 3; // riders asked per report
const ASK_WITHIN = 900; // metres ahead on their route
const MAJOR = new Set(["trunk", "primary", "secondary", "tertiary"]);

export class Reports {
  constructor(sim, seed = 31) {
    this.sim = sim;
    this.g = sim.g;
    this.rng = mulberry32(seed);
    this.list = [];
    this.nextId = 1;
    this.byEdge = new Map(); // edge id -> report (active ones)
    this.onChange = null;
    this.askCrowd = true; // off only for "without asking" comparison runs
    this.times = { asked: [], waited: [] }; // seconds from report to confirmation
    // Real potholes the simulated drivers can find and report (the "ground truth").
    const majors = this.g.edges.filter((e) => MAJOR.has(e.type) && e.len > 80);
    this.truePotholes = new Set();
    for (let i = 0; i < 10 && majors.length; i++) this.truePotholes.add(majors[Math.floor(this.rng() * majors.length)].id);
  }

  active() { return this.list.filter((r) => r.status === "reported" || r.status === "confirmed" || r.status === "crew"); }

  // Add a report at a point on an edge. by: "you", "driver" (simulated) or "phone" (another device).
  add(kind, edgeId, d, by = "driver") {
    const sim = this.sim, g = this.g, e = g.edges[edgeId];
    const twin = sim.twin(e);
    const ids = [e.id, twin?.id].filter((x) => x != null);
    const near = this.active().find((r) => r.kind === kind && r.ids.some((id) => ids.includes(id)));
    if (near) { this.vote(near.id, true, by); return near; } // same thing already reported: counts as a yes
    const r = {
      id: this.nextId++, kind, edge: e.id, ids, d, at: g.pointAt(e, d), t: sim.t, by,
      road: e.name.startsWith("Unnamed") ? "a side road" : e.name,
      yes: 1, no: 0, voters: new Set([by]), status: "reported", applied: false,
    };
    this.list.unshift(r);
    if (this.list.length > 40) this.list.pop();
    for (const id of ids) this.byEdge.set(id, r);
    sim.log("report", `${by === "you" ? "You" : by === "phone" ? "A driver's phone" : "A driver"} reported ${REPORT_KINDS[kind].label.toLowerCase()} on ${r.road}.`);
    if (kind === "blocked" || kind === "water") this.apply(r); // act at once on safety hazards, undo if cleared
    if (this.askCrowd) this.ask(r);
    this.changed();
    return r;
  }

  // A rider's track record: how often their answers matched what turned out to be true.
  trustOf(v) {
    const d = v.driver || v;
    if (d.trust == null) { d.trust = 0.8 + this.rng() * 0.17; d.right = 0; d.wrong = 0; }
    return d.trust;
  }

  // Ask the riders best placed to see the spot.
  ask(r, round = 1) {
    const sim = this.sim, g = this.g;
    const already = new Set((r.asked || []).map((a) => a.vid));
    const cands = [];
    let nearby = 0;
    for (const v of sim.vehicles) {
      if (v.state !== "driving" || v.stopped) continue;
      const p = sim.vehiclePosition(v);
      if (p && Math.abs(p[0] - r.at[0]) < 0.01 && Math.abs(p[1] - r.at[1]) < 0.01) nearby++;
      if (already.has(v.id) || (r.by === "you" && v.isMe)) continue;
      let dist = -v.pos, found = null;
      for (let k = v.idx; k < v.route.length && dist < ASK_WITHIN; k++) {
        const id = v.route[k];
        if (r.ids.includes(id) && (k > v.idx || v.pos < r.d)) { found = dist + r.d; break; }
        dist += g.edges[id].len;
      }
      if (found == null || found < 30) continue; // too close to look in time
      const trust = this.trustOf(v);
      cands.push({ v, dist: found, trust, score: found / trust });
    }
    cands.sort((a, b) => a.score - b.score);
    r.asked = r.asked || [];
    r.nearby = Math.max(r.nearby || 0, nearby);
    for (const c of cands.slice(0, ASK)) {
      const secs = Math.min(70, c.dist / Math.max(3, c.v.sp || 6));
      const name = c.v.isMe ? "You" : c.v.driver ? riderLabel(c.v.driver) : "A rider";
      r.asked.push({ vid: c.v.id, name, me: !!c.v.isMe, type: c.v.type || "car", trust: c.trust, dist: Math.round(c.dist), t: sim.t, answerAt: sim.t + secs + 2 + this.rng() * 4, answer: null, round });
      if (c.v.isMe) r.askMe = true;
    }
    if (round === 1) r.askedT = sim.t;
    if (cands.length) sim.log("report", `Asked ${Math.min(ASK, cands.length)} riders heading to ${r.road} if the ${REPORT_KINDS[r.kind].label.toLowerCase()} is really there.`);
  }

  // An asked rider (or you) answered.
  answer(r, a, yes) {
    if (a.answer != null) return;
    a.answer = yes; a.answeredT = this.sim.t;
    this.vote(r.id, yes, "ask:" + a.vid);
  }

  vote(id, yes, by = "driver") {
    const r = this.list.find((x) => x.id === id);
    if (!r || r.voters.has(by) && by !== "driver") return r;
    r.voters.add(by);
    if (yes) r.yes++; else r.no++;
    if (r.status === "reported" && r.yes >= NEED) {
      r.status = "confirmed"; r.confirmedT = this.sim.t;
      r.confirmedBy = String(by).startsWith("ask:") ? "asked" : "passing";
      (r.confirmedBy === "asked" ? this.times.asked : this.times.waited).push(this.sim.t - r.t);
      this.settle(r, true);
      this.apply(r);
      this.sim.log("report", `${REPORT_KINDS[r.kind].label} on ${r.road} confirmed by ${r.yes} drivers.`);
    }
    if ((r.status === "reported" || r.status === "confirmed") && r.no >= NEED && r.no > r.yes) { this.settle(r, false); this.close(r, "cleared"); }
    this.changed();
    return r;
  }

  // Once the truth is settled, asked riders' track records move: right answers build trust.
  settle(r, wasTrue) {
    for (const a of r.asked || []) {
      if (a.answer == null || a.me) continue;
      const v = this.sim.vehicles.find((x) => x.id === a.vid);
      const d = v && v.driver;
      if (!d || d.trust == null) continue;
      if (a.answer === wasTrue) { d.right++; d.trust = Math.min(0.99, d.trust + 0.02); }
      else { d.wrong++; d.trust = Math.max(0.3, d.trust - 0.08); }
      a.trustAfter = d.trust;
    }
  }

  // What a hazard does to the simulation.
  apply(r) {
    if (r.applied) return;
    r.applied = true;
    const sim = this.sim;
    if (r.kind === "pothole") for (const id of r.ids) sim.block[id] = Math.min(sim.block[id], 0.85);
    if (r.kind === "water") for (const id of r.ids) sim.block[id] = Math.min(sim.block[id], 0.55);
    if (r.kind === "blocked") sim.setBlock(r.edge, 0.3, "A blocked road (reported by drivers)");
    for (const id of r.ids) sim.hazard.set(id, r.kind);
  }

  close(r, status) {
    const sim = this.sim;
    r.status = status; r.closedT = sim.t;
    if (r.applied) {
      if (r.kind === "blocked") sim.setBlock(r.edge, 1);
      else for (const id of r.ids) sim.block[id] = sim.blocks.some((b) => b.ids.includes(id)) ? sim.block[id] : 1;
      for (const id of r.ids) sim.hazard.delete(id);
    }
    for (const id of r.ids) if (this.byEdge.get(id) === r) this.byEdge.delete(id);
    if (r.kind === "pothole" && status === "fixed") this.truePotholes.delete(r.edge);
    sim.log("report", status === "fixed" ? `${REPORT_KINDS[r.kind].label} on ${r.road} fixed.`
      : status === "cleared" ? `${REPORT_KINDS[r.kind].label} on ${r.road}: drivers say it's gone. Removed.`
      : `${REPORT_KINDS[r.kind].label} on ${r.road} expired.`);
    this.changed();
  }

  sendCrew(id) {
    const r = this.list.find((x) => x.id === id);
    if (!r || r.status === "fixed" || r.status === "crew") return;
    r.status = "crew"; r.crewT = this.sim.t; r.fixAt = this.sim.t + (r.kind === "pothole" ? 900 : 600);
    this.sim.log("operator", `Road crew sent to the ${REPORT_KINDS[r.kind].label.toLowerCase()} on ${r.road}.`);
    this.changed();
  }
  markFixed(id) { const r = this.list.find((x) => x.id === id); if (r && r.status !== "fixed") this.close(r, "fixed"); }

  // Is the report true right now? (for simulated drivers' answers)
  isTrue(r) {
    const sim = this.sim;
    if (r.kind === "pothole") return this.truePotholes.has(r.edge) || r.by === "you" || r.by === "phone";
    if (r.kind === "traffic") return r.ids.some((id) => sim.ratio[id] >= 0.5);
    if (r.kind === "accident") return !!(sim.emergency.incident && !sim.emergency.incident.closed);
    return true; // blocked / water: trust the reporter
  }

  // Called by the simulation when a vehicle drives onto an edge.
  onEnter(v, eid) {
    if (v.isMe) return;
    const r = this.byEdge.get(eid);
    if (r) {
      if (this.rng() < 0.3) this.vote(r.id, this.rng() < 0.9 ? this.isTrue(r) : !this.isTrue(r));
      return;
    }
    // simulated drivers report what they see (rarely)
    if (this.truePotholes.has(eid) && this.rng() < 0.04) this.add("pothole", eid, this.g.edges[eid].len * 0.4);
    else if (this.sim.ratio[eid] >= 0.9 && this.g.edges[eid].len > 80 && this.rng() < 0.01) this.add("traffic", eid, this.g.edges[eid].len / 2);
  }

  step() {
    const t = this.sim.t;
    for (const r of this.active()) {
      if (r.asked && r.status === "reported") {
        for (const a of r.asked) {
          if (a.answer != null || a.me || t < a.answerAt) continue;
          const v = this.sim.vehicles.find((x) => x.id === a.vid);
          if (!v) { a.answer = "gone"; continue; }
          const truth = this.isTrue(r);
          this.answer(r, a, this.rng() < a.trust ? truth : !truth);
        }
        // nobody settled it: ask one more round
        const open = r.asked.filter((a) => a.answer == null);
        if (!open.length && r.status === "reported" && (r.asked.at(-1)?.round || 1) < 2) this.ask(r, 2);
      }
      if (r.status === "crew" && t >= r.fixAt) this.close(r, "fixed");
      else if (r.status !== "crew" && t - r.t > REPORT_KINDS[r.kind].lasts && r.kind !== "accident") this.close(r, "expired");
    }
  }

  // The next reported hazard on a vehicle's route within `within` metres.
  ahead(v, within) {
    const g = this.g;
    const cur = g.edges[v.route[v.idx]];
    let dist = -v.pos;
    for (let k = v.idx; k < v.route.length && dist < within; k++) {
      const e = g.edges[v.route[k]];
      const r = this.byEdge.get(e.id);
      if (r && r.kind !== "accident" && (k > v.idx || v.pos < r.d)) return { r, dist: Math.max(0, dist + r.d) };
      dist += e.len;
    }
    return null;
  }

  changed() { if (this.onChange) this.onChange(); }
}
