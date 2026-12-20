// PARKED (not used by the app for now). "Give a minute": riders trade a little of their own time to keep a main road from jamming.
//
// When a main road is about to jam, the riders heading onto it next are asked one plain question:
// "Take a road 2 min longer and keep Mettupalayam Road moving?" Those who say yes are rerouted
// and earn community minutes, which they can spend later (on the phone: their next trip doesn't
// wait at full junctions). Everyone can see the running total of time given.
//
// Navigation apps make each driver selfish: their own fastest route, even when it tips a road
// into a jam for everyone else. This turns a small, voluntary sacrifice into a shared, visible
// balance. Measured honestly (tools/pledge-check.mjs, tools/pledge-amb-check.mjs): in this
// simulation the few riders who give time don't change average trip times or ambulance times
// beyond noise, so the app shows only what is real: who gave time and how full the road is now.
//
// No DOM code: the control room, the phone and headless comparison runs all use it.

const MAJOR = new Set(["trunk", "primary", "secondary", "tertiary"]);
const HOT = 0.85; // a main road this full (vehicles / capacity) is about to jam
const MAX_EXTRA = 120; // nobody is asked to give more than 2 minutes
const CALM = 0.55; // the other way must stay this calm, or the jam just moves
const CHECK_EVERY = 15; // seconds
const ASK_PER_ROAD = 6;
const FAR = 1500;

const FIRST = ["Ravi", "Priya", "Karthik", "Meena", "Senthil", "Divya", "Arun", "Lakshmi", "Vignesh", "Kavya", "Suresh", "Anitha", "Manoj", "Deepa", "Prakash", "Revathi", "Bala", "Nandhini", "Gokul", "Sangeetha", "Murugan", "Keerthana", "Dinesh", "Saranya", "Hari", "Janani", "Ashok", "Pavithra", "Rajesh", "Swathi", "Naveen", "Gayathri"];
const INITIAL = "ABCDEGHJKMNPRSTV";
export const riderName = (d) => `${FIRST[d.id % FIRST.length]} ${INITIAL[Math.floor(d.id / FIRST.length) % INITIAL.length]}.`; // unique for the first 512 riders

function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Pledges {
  constructor(sim, { enabled = true, seed = 41 } = {}) {
    this.sim = sim;
    this.g = sim.g;
    this.enabled = enabled;
    this.rng = rngFrom(seed);
    this.nextCheck = 20;
    this.roads = []; // roads being kept moving: { id, edge, ids, road, t, startRatio, peak, until, riders, given, asked }
    this.list = []; // recent pledges (newest first)
    this.given = 0; // seconds given by riders in total
    this.asked = 0;
    this.accepted = 0;
    this.byDriver = new Map(); // driver id -> { name, type, given, count }
    this.nextId = 1;
    this.onChange = null;
  }

  active() { return this.roads.filter((r) => this.sim.t < r.until); }

  // The road about to jam that most people are heading onto.
  findHot(exclude = new Set(), min = HOT) {
    const sim = this.sim, g = this.g;
    let best = null;
    for (const e of g.edges) {
      if (!MAJOR.has(e.type) || e.len < 60 || exclude.has(e.id)) continue;
      const r = sim.ratio[e.id];
      if (r < min || sim.edgeFactor[e.id] < 1 || sim.block[e.id] < 1) continue; // crashes and blocks are handled elsewhere
      const score = r * Math.min(e.len, 400) + sim.future[e.id] * 20;
      if (!best || score > best.score) best = { e, score, r };
    }
    return best;
  }

  // A route for vehicle v that avoids the given edges, and how much longer it is (seconds).
  offer(v, ids, maxExtra = MAX_EXTRA) {
    const sim = this.sim, g = this.g;
    const has = ids instanceof Set ? ids : new Set(ids);
    if (v.state !== "driving" || v.stopped || v.idx >= v.route.length - 1) return null;
    const ahead = v.route.slice(v.idx + 1);
    const at = ahead.findIndex((id) => has.has(id));
    if (at < 0) return null;
    let dist = g.edges[v.route[v.idx]].len - v.pos;
    for (let k = 0; k < at; k++) dist += g.edges[ahead[k]].len;
    if (dist < 60 || dist > FAR) return null; // too late to turn off, or too far to matter yet
    const base = sim.costFor(v.type, "pred");
    const avoid = (e) => (has.has(e.id) ? 1e7 : base(e));
    const from = g.edges[v.route[v.idx]].to;
    const to = g.edges[v.route[v.route.length - 1]].to;
    const alt = g.route(from, to, avoid);
    if (!alt || !alt.length || alt.some((id) => has.has(id))) return null;
    const extra = sim.pathCost(alt, base) - sim.pathCost(ahead, base);
    if (extra > maxExtra) return null;
    // don't push people into another busy road (only the roads that are new on this way count)
    const same = new Set(ahead);
    let worst = 0;
    for (const id of alt.slice(0, 30)) {
      const e = g.edges[id];
      if (same.has(id) || e.len < 30) continue;
      worst = Math.max(worst, (sim.occ[id] + 0.6 * sim.future[id]) / e.capacity);
    }
    if (worst > CALM) return null;
    const via = g.mainRoadName(alt, new Set(ahead.map((id) => g.edges[id].name))) || "a parallel road";
    return { alt, extra: Math.max(0, extra), dist, via };
  }

  // Apply a yes: reroute and record. Used for simulated riders and for the phone user.
  accept(v, road, o, who = null) {
    const sim = this.sim;
    v.route = v.route.slice(0, v.idx + 1).concat(o.alt);
    const given = Math.max(15, Math.round(o.extra));
    v.pledged = { road: road.id, given };
    this.given += given;
    this.accepted++;
    road.riders++;
    road.given += given;
    const name = who || (v.driver ? riderName(v.driver) : "A rider");
    const p = { id: this.nextId++, t: sim.t, name, type: v.type || "car", given, road: road.road, via: o.via, me: !!v.isMe };
    this.list.unshift(p);
    if (this.list.length > 40) this.list.pop();
    if (v.driver) {
      const k = v.driver.id;
      const b = this.byDriver.get(k) || { name, type: v.type || "car", given: 0, count: 0 };
      b.given += given; b.count++;
      this.byDriver.set(k, b);
    }
    this.changed();
    return p;
  }

  // A rider on another device (phone) gave time: count it here too.
  remote(roadName, given, who = "A rider (phone)") {
    this.given += given;
    this.accepted++;
    const road = this.roads.find((r) => r.road === roadName && this.sim.t < r.until);
    if (road) { road.riders++; road.given += given; }
    this.list.unshift({ id: this.nextId++, t: this.sim.t, name: who, type: "two", given, road: roadName, via: "", remote: true });
    this.changed();
  }

  // Start keeping a road moving (or find the one already being kept).
  protect(e) {
    const sim = this.sim;
    const twin = sim.twin(e);
    const ids = [e.id];
    let road = this.roads.find((r) => r.ids.includes(e.id) && sim.t < r.until);
    if (road) return road;
    road = {
      id: this.nextId++, edge: e.id, ids, t: sim.t, until: sim.t + 300,
      road: e.name.startsWith("Unnamed") ? "a main road" : e.name,
      startRatio: sim.ratio[e.id], peak: sim.ratio[e.id], riders: 0, given: 0, asked: 0,
      twin: twin ? twin.id : null,
    };
    this.roads.unshift(road);
    if (this.roads.length > 12) this.roads.pop();
    sim.log("community", `${road.road} is about to jam (${Math.round(road.startRatio * 100)}% full). Asking riders heading there to give a minute.`);
    return road;
  }

  // An ambulance is on its way: riders heading onto its path are asked to keep it clear.
  corridor() {
    const sim = this.sim, g = this.g;
    const inc = sim.emergency && sim.emergency.incident;
    const amb = inc && !inc.closed && inc.ambulance;
    if (!amb || !(amb.state === "toScene" || amb.state === "toHospital") || !amb.path.length) return null;
    const ids = [];
    let len = 0;
    for (let k = amb.idx; k < amb.path.length && len < 3000; k++) { ids.push(amb.path[k]); len += g.edges[amb.path[k]].len; }
    if (!ids.length) return null;
    const key = `amb:${inc.t0}:${amb.state}`;
    let road = this.roads.find((r) => r.key === key);
    if (!road) {
      const name = g.mainRoadName(ids) || "the main road";
      road = {
        id: this.nextId++, key, ambulance: true, edge: ids[0], ids, t: sim.t, until: Infinity,
        road: `the ambulance's path on ${name}`, short: name,
        startRatio: this.pathRatio(ids), peak: this.pathRatio(ids), riders: 0, given: 0, asked: 0,
      };
      this.roads.unshift(road);
      if (this.roads.length > 12) this.roads.pop();
      sim.log("community", `Ambulance coming down ${name}. Asking riders heading that way to give a minute and keep its path clear.`);
    }
    road.ids = ids;
    const set = new Set(ids);
    const cands = [];
    for (const v of sim.vehicles) {
      if (v.isMe || v.pledged || v.alert || v.state !== "driving") continue;
      const o = this.offer(v, set, MAX_EXTRA * 1.5);
      if (o) cands.push({ v, o });
    }
    cands.sort((a, b) => a.o.dist - b.o.dist);
    for (const { v, o } of cands.slice(0, ASK_PER_ROAD * 3)) {
      this.asked++; road.asked++;
      v.pledgeAsked = sim.t;
      const d = v.driver;
      // people say yes more readily for an ambulance
      const p = Math.max(0.2, 0.45 + 0.5 * (d ? d.compliance : 0.5) - o.extra / 600);
      if (this.rng() < p) this.accept(v, road, o);
    }
    return road;
  }

  pathRatio(ids) {
    let occ = 0, cap = 0;
    for (const id of ids) { occ += this.sim.occ[id]; cap += this.g.edges[id].capacity; }
    return cap ? occ / cap : 0;
  }

  check(force = false) {
    const sim = this.sim;
    const amb = this.corridor();
    if (amb && !force) return amb;
    const busy = new Set(this.active().map((r) => r.edge));
    const hot = this.findHot(busy) || (force ? this.findHot(busy, 0.6) : null);
    if (!hot) return null;
    const road = this.protect(hot.e);
    const cands = [];
    for (const v of sim.vehicles) {
      if (v.isMe || v.pledged || v.alert || v.state !== "driving") continue;
      const o = this.offer(v, road.ids);
      if (o) cands.push({ v, o });
    }
    cands.sort((a, b) => a.o.extra - b.o.extra);
    for (const { v, o } of cands.slice(0, ASK_PER_ROAD)) {
      this.asked++; road.asked++;
      v.pledgeAsked = sim.t;
      const d = v.driver;
      // people who usually follow advice say yes more often; nobody likes a long detour
      const p = Math.max(0.05, 0.25 + 0.55 * (d ? d.compliance : 0.5) - o.extra / 500);
      if (this.rng() < p) this.accept(v, road, o);
    }
    return road;
  }

  step() {
    const sim = this.sim;
    if (!this.enabled || sim.mode !== "coordinated") return; // part of Sangam, not of today's navigation apps
    for (const r of this.roads) {
      if (r.ambulance) {
        const inc = sim.emergency.incident;
        if (!inc || inc.closed || !r.key.startsWith(`amb:${inc.t0}:`)) r.until = Math.min(r.until, sim.t);
        else r.now = this.pathRatio(r.ids);
      } else if (sim.t < r.until) r.peak = Math.max(r.peak, sim.ratio[r.edge]);
    }
    if (sim.t < this.nextCheck) return;
    this.nextCheck = sim.t + CHECK_EVERY;
    this.check();
  }

  leaders(n = 5) {
    return [...this.byDriver.values()].sort((a, b) => b.given - a.given).slice(0, n);
  }

  changed() { if (this.onChange) this.onChange(); }
}
