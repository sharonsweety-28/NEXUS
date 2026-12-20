// Traffic simulation + the coordination layer (personal suggestions, protected streets, learning).
// No DOM code here, so the same simulation can run on screen or headless for comparisons.

import { haversine } from "./graph.js";
import { Emergency } from "./emergency.js";

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const GANDHIPURAM = [11.0176, 76.9662];

// Typical Coimbatore traffic mix. pcu = road space compared with a car; maxSpeed in m/s.
export const VEHICLE_TYPES = {
  two:   { label: "Two-wheeler", plural: "Two-wheelers", share: 0.5, pcu: 0.5, maxSpeed: 14 },
  car:   { label: "Car", plural: "Cars", share: 0.22, pcu: 1, maxSpeed: 16 },
  auto:  { label: "Auto-rickshaw", plural: "Autos", share: 0.12, pcu: 0.8, maxSpeed: 11 },
  bus:   { label: "Bus", plural: "Buses", share: 0.05, pcu: 3, maxSpeed: 12 },
  truck: { label: "Truck", plural: "Trucks", share: 0.04, pcu: 2.5, maxSpeed: 11 },
  van:   { label: "Van", plural: "Vans", share: 0.04, pcu: 1.2, maxSpeed: 14 },
  cycle: { label: "Cycle", plural: "Cycles", share: 0.03, pcu: 0.3, maxSpeed: 4.5 },
};
// Rain lowers safe speeds and how many vehicles a road carries.
export const WEATHER = {
  clear: { label: "Clear", rain: 0, friction: 1, speed: 1, capacity: 1 },
  light: { label: "Light rain", rain: 7.5, friction: 0.84, speed: 0.85, capacity: 0.9 },
  heavy: { label: "Heavy rain", rain: 22, friction: 0.7, speed: 0.7, capacity: 0.8 },
};
const narrow = (type) => type === "two" || type === "cycle";
export const TYPE_KEYS = Object.keys(VEHICLE_TYPES);
const pcu = (v) => VEHICLE_TYPES[v.type || "car"].pcu;
const MAJOR = new Set(["trunk", "primary", "secondary", "tertiary"]);
const DRIVER_COUNT = 600;
const PLAN_HORIZON_M = 2500;
const FUTURE_WEIGHT = 0.6;
const RESIDENTIAL_PENALTY = 5;
// Speed drops slowly while a road has room, then sharply as it fills up.
const speedFactor = (r) => Math.max(0.05, 1 - 0.95 * Math.min(1, r) ** 2);

export const fmtDuration = (s) => {
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
};
export const fmtMinutes = (s) => `${Math.max(1, Math.round(s / 60))} min`;
export const fmtClock = (simSeconds, startHour = 8, startMinute = 30) => {
  const total = startHour * 3600 + startMinute * 60 + Math.floor(simSeconds);
  const h = Math.floor(total / 3600) % 24, m = Math.floor(total / 60) % 60, s = total % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};

export class Simulation {
  constructor(graph, places, opts = {}) {
    this.g = graph;
    this.places = places;
    this.seed = opts.seed ?? 7;
    this.rng = mulberry32(this.seed);
    this.mode = opts.mode ?? "selfish"; // "selfish" = navigation apps today, "coordinated" = our platform
    this.demand = opts.demand ?? 70; // trip requests per minute
    this.autoApprove = opts.autoApprove ?? false;
    this.t = 0;

    const E = graph.edges.length;
    this.occ = new Float32Array(E);
    this.ratio = new Float32Array(E);
    this.speed = new Float32Array(E);
    this.snapshot = new Float32Array(E); // what navigation apps believe (refreshed every minute)
    this.future = new Float32Array(E); // vehicles planned to use each segment soon
    this.pred = new Float32Array(E); // predicted speed including planned load
    this.edgeFactor = new Float32Array(E).fill(1); // < 1 where an accident blocks the road
    this.avoid = new Float32Array(E).fill(1); // > 1 on the ambulance's path (coordinated only)
    this.block = new Float32Array(E).fill(1); // < 1 where a stalled vehicle or road works narrow the road
    this.meter = new Float32Array(E).fill(1); // > 1 where the operator approved holding traffic back (coordinated routing)
    this.capMul = new Float32Array(E).fill(1); // > 1 where the operator approved a longer green
    this.blocks = [];
    this.weather = WEATHER.clear;
    this.weatherKey = "clear";
    this.city = null; // agents, forecasts and safety rules (js/agents.js) attach here
    this.community = null; // roadside help from people nearby (js/community.js)
    this.reports = null; // citizen reports: potholes, traffic, blocked roads, waterlogging (js/reports.js)
    this.hazard = new Map(); // edge id -> reported hazard kind, once acted on

    this.vehicles = [];
    this.nextVid = 1;
    this.requestAcc = 0;
    this.nextSnapshot = 60;
    this.nextPlan = 0;
    this.completed = [];
    this.events = [];
    this.onEvent = null;
    this.stats = { suggestions: 0, followed: 0, declined: 0, diverted: 0, delayed: 0 };

    this.approvals = []; // protected-street requests for the operator
    this.approvedEdges = new Set();
    this.deniedEdges = new Set();
    this.requestCounter = 0;

    this.buildZones();
    this.buildDrivers();
    this.updateSpeeds();
    this.snapshot.set(this.speed);
    this.pred.set(this.speed);
    this.emergency = new Emergency(this, opts.volunteerSeed ?? 11);
  }

  log(kind, text, extra = {}) {
    const ev = { t: this.t, kind, text, ...extra };
    this.events.push(ev);
    if (this.events.length > 300) this.events.shift();
    if (this.onEvent) this.onEvent(ev);
  }

  // ---------------- setup ----------------
  buildZones() {
    const g = this.g;
    const { s, n, w, e } = g.bbox;
    const band = 0.14;
    const zones = { N: [], S: [], E: [], W: [], C: [] };
    for (let i = 0; i < g.nodes.length; i++) {
      if (!g.out[i].length || !g.inc[i].length) continue;
      const major = g.out[i].some((id) => MAJOR.has(g.edges[id].type));
      const [lat, lon] = g.nodes[i];
      if (haversine([lat, lon], GANDHIPURAM) < 450) zones.C.push(i);
      if (!major) continue;
      if (lat > n - (n - s) * band) zones.N.push(i);
      if (lat < s + (n - s) * band) zones.S.push(i);
      if (lon > e - (e - w) * band) zones.E.push(i);
      if (lon < w + (e - w) * band) zones.W.push(i);
    }
    const all = [];
    for (let i = 0; i < g.nodes.length; i++) if (g.out[i].length && g.inc[i].length) all.push(i);
    for (const k of Object.keys(zones)) if (zones[k].length < 3) zones[k] = all;
    this.zones = zones;
  }

  buildDrivers() {
    const r = this.rng;
    this.drivers = [];
    for (let i = 0; i < DRIVER_COUNT; i++) {
      const x = r();
      // Hidden truth: how often this person follows advice, and how much extra time they accept.
      const compliance = x < 0.2 ? 0.15 + r() * 0.2 : x < 0.7 ? 0.5 + r() * 0.2 : 0.82 + r() * 0.15;
      const tolerance = 60 + Math.floor(r() * 360);
      this.drivers.push({
        id: i + 1,
        compliance,
        tolerance,
        est: { a: 3, b: 2, tol: 180 }, // what the system has learned so far
        busy: false,
        trips: 0,
        asked: 0,
        followed: 0,
      });
    }
  }

  estCompliance(d) {
    return d.est.a / (d.est.a + d.est.b);
  }

  modelError() {
    let s = 0, n = 0;
    for (const d of this.drivers) {
      if (!d.asked) continue;
      s += Math.abs(this.estCompliance(d) - d.compliance);
      n++;
    }
    return n ? s / n : null;
  }

  pickType() {
    let x = this.rng();
    for (const k of TYPE_KEYS) {
      x -= VEHICLE_TYPES[k].share;
      if (x < 0) return k;
    }
    return "car";
  }

  pick(arr) {
    return arr[Math.floor(this.rng() * arr.length)];
  }

  pickOD() {
    const z = this.zones;
    const sides = ["N", "S", "E", "W"];
    const opposite = { N: "S", S: "N", E: "W", W: "E" };
    const x = this.rng();
    let a, b;
    if (x < 0.55) {
      a = this.pick(sides);
      b = this.rng() < 0.65 ? opposite[a] : this.pick(sides.filter((q) => q !== a));
      return [this.pick(z[a]), this.pick(z[b])];
    }
    if (x < 0.8) return [this.pick(z[this.pick(sides)]), this.pick(z.C)];
    return [this.pick(z.C), this.pick(z[this.pick(sides)])];
  }

  // ---------------- costs ----------------
  navCost = (e) => e.len / Math.max(0.4, this.snapshot[e.id]);

  predCost = (e) => e.len / Math.max(0.4, this.pred[e.id]);

  coordCost = (e) => {
    let c = e.len / Math.max(0.4, this.pred[e.id]);
    if (e.residential) {
      const approved = this.approvedEdges.has(e.id) && this.ratio[e.id] < 0.5;
      c *= approved ? 1.15 : RESIDENTIAL_PENALTY;
    }
    return c * this.avoid[e.id] * this.meter[e.id];
  };

  openCost = (e) => (e.len / Math.max(0.4, this.pred[e.id])) * this.avoid[e.id];

  // Routing cost for one vehicle type. which: "nav" (what a navigation app knows),
  // "pred" (predicted, honest travel time) or "coord" (pred + protected streets + ambulance path).
  costFor(type = "car", which = "pred") {
    const vt = VEHICLE_TYPES[type] || VEHICLE_TYPES.car;
    const speeds = which === "nav" ? this.snapshot : this.pred;
    const heavy = type === "bus" || type === "truck";
    return (e) => {
      let sp = Math.min(speeds[e.id], vt.maxSpeed);
      // two-wheelers filter through slow traffic
      if (type === "two") sp = Math.max(sp, Math.min(vt.maxSpeed, e.freeSpeed * 0.3 * this.edgeFactor[e.id] * this.block[e.id]));
      let c = e.len / Math.max(0.4, sp);
      // buses and trucks stay off residential lanes and small local roads
      if (heavy && (e.residential || e.type === "unclassified")) c *= 20;
      // two-wheelers happily use narrow lanes; cars find them slow going
      if (narrow(type) && e.residential) c *= 0.85;
      // reported hazards: potholes and flooded roads are worst for two-wheelers and cycles
      const hz = this.hazard.size ? this.hazard.get(e.id) : null;
      if (hz === "water") c *= narrow(type) ? 6 : 2;
      else if (hz === "pothole") c *= narrow(type) ? 1.6 : 1.15;
      if (which === "coord") {
        if (e.residential && !heavy) {
          const approved = this.approvedEdges.has(e.id) && this.ratio[e.id] < 0.5;
          // lanes are protected from car traffic; a few two-wheelers do little harm
          c *= narrow(type) ? 1.2 : approved ? 1.15 : RESIDENTIAL_PENALTY;
        }
        c *= this.avoid[e.id] * this.meter[e.id];
      }
      return c;
    };
  }

  pathCost(path, fn) {
    let s = 0;
    for (const id of path) s += fn(this.g.edges[id]);
    return s;
  }

  // ---------------- per-step updates ----------------
  updateSpeeds() {
    const { edges } = this.g;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const f = this.edgeFactor[i] * this.block[i];
      const r = this.occ[i] / (e.capacity * Math.max(0.35, f) * this.weather.capacity * this.capMul[i]);
      this.ratio[i] = r;
      this.speed[i] = e.freeSpeed * f * this.weather.speed * speedFactor(r);
    }
  }

  updatePlan() {
    const { edges } = this.g;
    this.future.fill(0);
    const addPath = (path, startIdx, w) => {
      let ahead = 0;
      for (let k = startIdx; k < path.length && ahead < PLAN_HORIZON_M; k++) {
        this.future[path[k]] += w;
        ahead += edges[path[k]].len;
      }
    };
    for (const v of this.vehicles) {
      if (v.state === "driving") addPath(v.route, v.idx + 1, 1);
      else if (v.state === "waiting") addPath(v.route, 0, 0.6);
      else if (v.state === "planning" && v.suggestion) {
        // Undecided drivers count in proportion to how likely we think they are to follow.
        const p = v.suggestion.kind === "keep" ? 1 : this.estCompliance(v.driver);
        addPath(v.suggestion.path, 0, p);
        if (v.suggestion.alt) addPath(v.suggestion.alt, 0, 1 - p);
      }
    }
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const r = (this.occ[i] + FUTURE_WEIGHT * this.future[i]) / (e.capacity * Math.max(0.35, this.edgeFactor[i]));
      this.pred[i] = e.freeSpeed * this.edgeFactor[i] * speedFactor(r);
    }
  }

  // ---------------- trips ----------------
  requestTrip() {
    let driver = null;
    for (let k = 0; k < 12 && !driver; k++) {
      const d = this.pick(this.drivers);
      if (!d.busy) driver = d;
    }
    if (!driver) return;
    const [o, dst] = this.pickOD();
    if (o === dst) return;
    const v = {
      id: this.nextVid++,
      driver,
      origin: o,
      dest: dst,
      requestT: this.t,
      decideAt: this.t + 10 + this.rng() * 20,
      state: "planning",
      suggestion: null,
      route: null,
      idx: 0,
      pos: 0,
      side: 0,
      sideTarget: 0,
      waitAtEnd: 0,
      alert: null,
      followed: null,
      type: this.pickType(),
    };
    if (this.mode === "coordinated") {
      v.suggestion = this.suggest(v);
      if (!v.suggestion) return;
    }
    driver.busy = true;
    this.vehicles.push(v);
  }

  suggest(v) {
    const g = this.g;
    const navC = this.costFor(v.type, "nav"), predC = this.costFor(v.type, "pred"), coordC = this.costFor(v.type, "coord");
    const navPath = g.route(v.origin, v.dest, navC);
    if (!navPath || !navPath.length) return null;
    const coordPath = g.route(v.origin, v.dest, coordC) || navPath;
    const navShown = this.pathCost(navPath, navC); // what their usual app promises
    const navReal = this.pathCost(navPath, predC); // what will likely happen on it
    const coordReal = this.pathCost(coordPath, predC);
    const laneLen = (p) => p.reduce((s, id) => s + (g.edges[id].residential ? g.edges[id].len : 0), 0);
    const typeNote = (p) => v.type === "two" && laneLen(p) > 300 ? " Uses narrow lanes that suit two-wheelers."
      : (v.type === "bus" || v.type === "truck") ? " Keeps to main roads suitable for heavy vehicles." : "";
    const d = v.driver;
    const busyName = g.mainRoadName(navPath) || "your usual road";
    const busiest = this.busiestOn(navPath);
    this.stats.suggestions++;

    if (++this.requestCounter % 8 === 0) this.checkProtectedStreets(v, coordPath, coordReal);

    const same = coordPath.length === navPath.length && coordPath.every((x, i) => x === navPath[i]);
    if (same || coordReal >= navReal - 45) {
      return {
        kind: "keep", path: navPath, eta: navReal,
        text: `Take ${busyName}`,
        reason: `Your usual route is the best choice right now. About ${fmtMinutes(navReal)}.` + typeNote(navPath),
      };
    }

    const extra = coordReal - navShown;
    const viaName = g.mainRoadName(coordPath, new Set(navPath.map((id) => g.edges[id].name))) || "a parallel road";
    if (extra <= d.est.tol) {
      const pct = Math.round(Math.min(1.6, busiest.ratio) * 100);
      const compare = extra > 15
        ? `${fmtDuration(extra)} longer than your app shows, but it keeps you out of the queue`
        : `about the same as your usual route`;
      return {
        kind: "route", path: coordPath, alt: navPath, extra, eta: coordReal,
        text: `Go via ${viaName}`,
        reason: `${busyName} is filling up (${pct}% of capacity soon), so your usual route would take ` +
          (navReal > coordReal * 1.8 ? `over ${fmtMinutes(coordReal * 1.8)}` : `about ${fmtMinutes(navReal)}`) +
          `. This way takes about ${fmtMinutes(coordReal)}.` + typeNote(coordPath),
      };
    }
    if (busiest.ratio > 1.3 && this.allowWait) {
      const wait = 120 + Math.floor(this.rng() * 3) * 60;
      return {
        kind: "wait", path: navPath, alt: navPath, extra: wait, wait, eta: navReal,
        text: `Leave in ${fmtMinutes(wait)}`,
        reason: `${busyName} is full right now. The quieter route is longer than you usually accept, ` +
          `so leaving at ${fmtClock(this.t + wait).slice(0, -3)} means less time standing in the queue.`,
      };
    }
    return {
      kind: "keep", path: navPath, eta: navReal,
      text: `Take ${busyName}`,
      reason: `A quieter route exists, but it is ${fmtDuration(extra)} longer than you usually accept.`,
    };
  }

  busiestOn(path) {
    let best = { ratio: 0, edge: null };
    for (const id of path) {
      const e = this.g.edges[id];
      const r = (this.occ[id] + FUTURE_WEIGHT * this.future[id]) / e.capacity;
      if (r > best.ratio && e.len > 30) best = { ratio: r, edge: e };
    }
    return best;
  }

  // Residential streets are protected: routing extra traffic through them needs an operator's OK.
  checkProtectedStreets(v, coordPath, coordReal) {
    const g = this.g;
    const open = g.route(v.origin, v.dest, this.openCost);
    if (!open) return;
    const openReal = this.pathCost(open, this.predCost);
    if (openReal > coordReal - 90) return;
    const inner = open.slice(3, -3).filter((id) => {
      const e = g.edges[id];
      return e.residential && !this.approvedEdges.has(id) && !this.deniedEdges.has(id);
    });
    const len = inner.reduce((s, id) => s + g.edges[id].len, 0);
    if (len < 150) return;
    const key = inner.map((id) => g.edges[id].name).sort().join("|");
    let req = this.approvals.find((a) => a.key === key && a.status === "pending");
    if (req) {
      req.trips++;
      req.saving = Math.max(req.saving, coordReal - openReal);
      return;
    }
    const edgeIds = new Set();
    for (const id of inner) {
      edgeIds.add(id);
      const e = g.edges[id];
      for (const back of g.out[e.to]) if (g.edges[back].to === e.from) edgeIds.add(back);
    }
    const named = g.mainRoadName(inner);
    const mid = g.edges[inner[Math.floor(inner.length / 2)]];
    const near = named ? null : g.nearestEdgePoint(mid.geom[0], (e) => !e.residential && !e.name.startsWith("Unnamed"));
    req = {
      id: this.approvals.length + 1,
      key,
      label: named || `Lanes near ${near ? near.edge.name : "the main road"}`,
      edgeIds: [...edgeIds],
      trips: 1,
      saving: coordReal - openReal,
      status: "pending",
      createdT: this.t,
    };
    this.approvals.push(req);
    this.log("approval", `Approval needed: send some traffic through ${req.label}`, { reqId: req.id });
    if (this.autoApprove) this.decideApproval(req.id, true);
  }

  decideApproval(id, approve) {
    const req = this.approvals.find((a) => a.id === id);
    if (!req || req.status !== "pending") return;
    req.status = approve ? "approved" : "denied";
    for (const eid of req.edgeIds) (approve ? this.approvedEdges : this.deniedEdges).add(eid);
    this.log("approval", `${approve ? "Approved" : "Denied"}: extra traffic through ${req.label}`);
  }

  decide(v) {
    const d = v.driver;
    if (this.mode === "selfish" || !v.suggestion) {
      v.route = this.g.route(v.origin, v.dest, this.costFor(v.type, "nav"));
      v.followed = null;
      return this.depart(v);
    }
    const s = v.suggestion;
    if (s.kind === "keep") {
      v.route = s.path;
      v.followed = true;
      return this.depart(v);
    }
    const p = d.compliance * (s.extra <= d.tolerance ? 1 : 0.15);
    v.followed = this.rng() < p;
    d.asked++;
    if (v.followed) {
      d.followed++;
      this.stats.followed++;
      if (s.kind === "route") this.stats.diverted++;
      v.route = s.path;
      if (s.kind === "wait") {
        this.stats.delayed++;
        v.state = "waiting";
        v.departAt = this.t + s.wait;
        return;
      }
    } else {
      this.stats.declined++;
      v.route = s.alt;
    }
    this.depart(v);
  }

  depart(v) {
    if (!v.route || !v.route.length) {
      v.state = "done";
      v.driver.busy = false;
      return;
    }
    v.state = "driving";
    v.departT = this.t;
    v.idx = 0;
    v.pos = 0;
    v.freeTime = v.route.reduce((s, id) => s + this.g.edges[id].len / this.g.edges[id].freeSpeed, 0);
    this.occ[v.route[0]] += pcu(v);
  }

  finish(v) {
    v.state = "done";
    const d = v.driver;
    d.busy = false;
    d.trips++;
    const tripTime = this.t - v.requestT;
    this.completed.push({ t: this.t, requestT: v.requestT, tripTime, freeTime: v.freeTime, followed: v.followed });
    // Learn from what the driver actually did.
    const s = v.suggestion;
    if (s && s.kind !== "keep") {
      if (v.followed) {
        d.est.a += 1;
        d.est.tol = Math.max(d.est.tol, s.extra);
      } else {
        d.est.b += 1;
        if (s.extra > 0 && s.extra < d.est.tol) d.est.tol = d.est.tol * 0.8 + s.extra * 0.9 * 0.2;
      }
    }
  }

  // ---------------- main loop ----------------
  step(dt) {
    this.t += dt;
    const g = this.g;

    this.requestAcc += (this.demand / 60) * dt;
    while (this.requestAcc >= 1) {
      this.requestAcc -= 1;
      this.requestTrip();
    }

    if (this.t >= this.nextPlan) {
      this.updatePlan();
      this.nextPlan = this.t + 10;
    }

    for (const v of this.vehicles) {
      if (v.state === "planning" && this.t >= v.decideAt) this.decide(v);
      else if (v.state === "waiting" && this.t >= v.departAt) this.depart(v);
    }

    this.updateSpeeds();
    this.emergency.update(dt);

    for (const v of this.vehicles) {
      if (v.state !== "driving") continue;
      const eid = v.route[v.idx];
      const vt = VEHICLE_TYPES[v.type || "car"];
      let sp = Math.min(this.speed[eid], vt.maxSpeed * this.weather.speed * (v.type === "two" && this.weatherKey === "heavy" ? 0.9 : 1));
      // Two-wheelers filter through slow traffic.
      if (v.type === "two") sp = Math.max(sp, Math.min(vt.maxSpeed, g.edges[eid].freeSpeed * 0.3));
      if (v.alert && v.alert.kind === "clear") sp = Math.min(sp, v.type === "bus" || v.type === "truck" ? 0.5 : 2.5);
      v.side += (v.sideTarget - v.side) * Math.min(1, dt * 1.5);
      v.sp = v.stopped ? 0 : sp; // current speed, m/s (voice guidance times its turn calls with it)
      if (v.stopped) { v.sideTarget = 2.5; continue; } // pulled over (flat tyre, breakdown)
      let remaining = sp * dt;
      while (remaining > 0) {
        const e = g.edges[v.route[v.idx]];
        const left = e.len - v.pos;
        if (remaining < left) {
          v.pos += remaining;
          v.waitAtEnd = 0;
          break;
        }
        if (v.idx === v.route.length - 1) {
          this.occ[e.id] -= pcu(v);
          this.finish(v);
          break;
        }
        const next = v.route[v.idx + 1];
        const held = v.alert && v.alert.kind === "hold";
        const full = this.ratio[next] >= 1 && v.waitAtEnd < 25;
        if (held || full) {
          v.pos = e.len;
          v.waitAtEnd += dt;
          break;
        }
        remaining -= left;
        this.occ[e.id] -= pcu(v);
        v.idx++;
        v.pos = 0;
        this.occ[next] += pcu(v);
        if (this.reports) this.reports.onEnter(v, next);
      }
    }

    if (this.city) this.city.step(dt);
    if (this.community) this.community.step(dt);
    if (this.reports) this.reports.step(dt);

    if (this.t >= this.nextSnapshot) {
      this.snapshot.set(this.speed);
      this.nextSnapshot = this.t + 120;
    }
    if (this.vehicles.length > 50 && this.vehicles.some((v) => v.state === "done")) {
      this.vehicles = this.vehicles.filter((v) => v.state !== "done");
    }
  }

  // ---------------- conditions ----------------
  setWeather(key) {
    if (!WEATHER[key] || key === this.weatherKey) return;
    this.weatherKey = key;
    this.weather = WEATHER[key];
    this.log("weather", key === "clear" ? "The rain has stopped. Normal speeds again." : `${this.weather.label}: roads are slower and carry less traffic.`);
  }

  // The same road in the other direction, if it is two-way.
  twin(e) {
    return this.g.out[e.to].map((id) => this.g.edges[id]).find((x) => x.to === e.from && Math.abs(x.len - e.len) < 5) || null;
  }

  // A stalled vehicle or road works: the road keeps a fraction of its space, in both directions.
  setBlock(edgeId, factor, what = "A stalled bus") {
    const e = this.g.edges[edgeId];
    const ids = [e.id, this.twin(e)?.id].filter((x) => x != null);
    for (const id of ids) this.block[id] = factor;
    const name = e.name.startsWith("Unnamed") ? "a side road" : e.name;
    this.blocks = this.blocks.filter((b) => !b.ids.some((id) => ids.includes(id)));
    if (factor < 1) {
      this.blocks.push({ edge: e.id, ids, what, at: this.g.pointAt(e, e.len / 2), name, since: this.t });
      this.log("road", `${what} is narrowing ${name}.`);
    } else {
      this.log("road", `${name} is clear again.`);
    }
  }

  // ---------------- read-outs ----------------
  countTypes(list) {
    const c = Object.fromEntries(TYPE_KEYS.map((k) => [k, 0]));
    for (const v of list) c[v.type || "car"]++;
    return c;
  }

  // Personal speed and lane advice for one vehicle, from what lies ahead on its route.
  advise(v) {
    if (v.state !== "driving") return null;
    const g = this.g;
    const vt = VEHICLE_TYPES[v.type || "car"];
    const cur = g.edges[v.route[v.idx]];
    const round5 = (x) => Math.max(10, Math.round(x / 5) * 5);
    const kmh = (ms) => ms * 3.6;
    const inc = this.emergency.incident && !this.emergency.incident.closed ? this.emergency.incident : null;

    // walk ahead along the route
    let dist = cur.len - v.pos, slowAt = null, crashAt = null, turn = null;
    let prev = cur;
    const bearing = (a, b) => {
      const y = Math.sin(((b[1] - a[1]) * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180);
      const x = Math.cos((a[0] * Math.PI) / 180) * Math.sin((b[0] * Math.PI) / 180) -
        Math.sin((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.cos(((b[1] - a[1]) * Math.PI) / 180);
      return (Math.atan2(y, x) * 180) / Math.PI;
    };
    if (inc && inc.blocked.includes(cur.id) && v.pos < inc.d) crashAt = inc.d - v.pos;
    const blockIds = new Set(this.blocks.flatMap((b) => b.ids));
    let stoppedAt = blockIds.has(cur.id) ? 0 : null;
    for (let k = v.idx + 1; k < v.route.length && dist < 700; k++) {
      const e = g.edges[v.route[k]];
      if (!turn) {
        const a = prev.geom[prev.geom.length - 2], m = prev.geom[prev.geom.length - 1], b = e.geom[1];
        let d = bearing(m, b) - bearing(a, m);
        d = ((d + 540) % 360) - 180;
        if (Math.abs(d) > 40) turn = { dir: d > 0 ? "right" : "left", dist, onto: e.name };
      }
      if (slowAt == null && this.speed[e.id] < 0.45 * Math.min(e.freeSpeed, vt.maxSpeed) && e.len > 30) slowAt = { dist, kmh: kmh(this.speed[e.id]) };
      if (crashAt == null && inc && inc.blocked.includes(e.id)) crashAt = dist + inc.d;
      if (stoppedAt == null && blockIds.has(e.id)) stoppedAt = dist + e.len / 2;
      dist += e.len;
      prev = e;
    }
    const wx = this.weather;
    const limit = round5(kmh(Math.min(cur.freeSpeed * 1.1, vt.maxSpeed) * wx.speed));
    const roadName = cur.name.startsWith("Unnamed") ? "this road" : cur.name;

    let speed;
    if (crashAt != null && crashAt < 700) {
      speed = { kmh: 20, text: "Slow to 20 km/h", why: `Crash ${Math.round(crashAt / 10) * 10} m ahead. People may be on the road.` };
    } else if (slowAt && slowAt.dist < 500) {
      const target = Math.min(limit, round5(slowAt.kmh + 12));
      speed = { kmh: target, text: `Ease off to ${target} km/h`, why: `${slowAt.dist < 30 ? "Slow traffic just ahead" : `Slow traffic in ${Math.round(slowAt.dist / 10) * 10} m`}. Slowing early saves fuel and keeps the queue from growing.` };
    } else if (this.ratio[cur.id] >= 0.5) {
      const target = Math.min(limit, round5(kmh(this.speed[cur.id]) + 5));
      speed = { kmh: target, text: `Keep around ${target} km/h`, why: `${roadName} is busy. A steady speed avoids stop-and-go.` };
    } else {
      speed = { kmh: limit, text: `Up to ${limit} km/h`, why: `Traffic is moving freely on ${roadName}.` };
    }
    // People crossing at a junction just ahead (from the road safety agent)
    const cross = this.city && crashAt == null ? this.city.crossingAhead(v, 250) : null;
    if (cross && speed.kmh > 20) {
      speed = { kmh: 20, text: "Slow to 20 km/h", why: `About ${cross.people} people are crossing at ${cross.name}, ${Math.max(10, Math.round(cross.dist / 10) * 10)} m ahead.` };
    }
    // hazards reported by other drivers
    const hz = this.reports && crashAt == null ? this.reports.ahead(v, 300) : null;
    if (hz) {
      const m = Math.max(10, Math.round(hz.dist / 10) * 10);
      const sure = hz.r.status === "confirmed" ? "confirmed by drivers" : "reported by a driver";
      const cap = { pothole: narrow(v.type) ? 15 : 25, water: narrow(v.type) ? 10 : 20, blocked: 20, traffic: 30 }[hz.r.kind];
      if (cap && speed.kmh > cap) {
        const what = { pothole: "Pothole", water: "Waterlogged road", blocked: "Road blocked", traffic: "Heavy traffic" }[hz.r.kind];
        speed = { kmh: cap, text: `Slow to ${cap} km/h`, why: `${what} in ${m} m (${sure}).${hz.r.kind === "pothole" && narrow(v.type) ? " Potholes are dangerous on two wheels." : ""}` };
      }
    }
    if (wx.rain > 0) speed.why += ` ${wx.label}: leave extra braking distance.`;

    // Lane advice only when something is physically in the way (a crash, a vehicle pulled over).
    // On a normal day "turn left / turn right" is enough; ambulance lane moves come from the
    // emergency alert, not from here.
    let lane = null;
    if (crashAt != null && crashAt < 600) {
      lane = { text: "Keep to the right lane", why: `A crash blocks the left lane in ${Math.round(crashAt / 10) * 10} m.` };
    } else if (stoppedAt != null && stoppedAt < 400) {
      const b = this.blocks.find((x) => x.ids.includes(cur.id)) || this.blocks.find((x) => x.ids.some((id) => v.route.slice(v.idx).includes(id)));
      lane = { text: "Move to the right lane", why: `${b ? b.what.replace(/^A /, "A ") : "A stopped vehicle"} is pulled over on the left${stoppedAt > 20 ? ` in ${Math.round(stoppedAt / 10) * 10} m` : " here"}.` };
    }
    return { speed, lane, turn };
  }

  // Vehicles within radius metres of a point, by type (excluding one vehicle, e.g. the user).
  around(latlng, radius, except) {
    const near = [];
    for (const v of this.vehicles) {
      if (v === except || v.state !== "driving") continue;
      const p = this.vehiclePosition(v);
      if (p && haversine(p, latlng) <= radius) near.push(v);
    }
    return this.countTypes(near);
  }

  vehiclePosition(v) {
    if (v.state !== "driving") return null;
    const e = this.g.edges[v.route[v.idx]];
    const lane = e.oneway ? 0 : 2.5;
    return this.g.pointAt(e, v.pos, lane + v.side);
  }

  metrics(windowS = 600) {
    const recent = this.completed.filter((c) => c.t > this.t - windowS);
    const avgTrip = recent.length ? recent.reduce((s, c) => s + c.tripTime, 0) / recent.length : null;
    const delay = recent.length
      ? recent.reduce((s, c) => s + Math.max(0, c.tripTime - c.freeTime), 0) / recent.length
      : null;
    let jammed = 0, busy = 0;
    let worst = null;
    for (let i = 0; i < this.ratio.length; i++) {
      const e = this.g.edges[i];
      if (e.len < 40) continue;
      if (this.ratio[i] >= 0.8) jammed++;
      else if (this.ratio[i] >= 0.5) busy++;
      if (!worst || this.ratio[i] > worst.ratio) worst = { ratio: this.ratio[i], name: e.name, id: i };
    }
    const driving = this.vehicles.filter((v) => v.state === "driving");
    const onRoad = driving.length;
    const byType = this.countTypes(driving);
    if (worst) {
      // vehicles on every segment of the busiest road (by name)
      worst.byType = this.countTypes(driving.filter((v) => this.g.edges[v.route[v.idx]].name === worst.name));
    }
    const asked = this.stats.followed + this.stats.declined;
    return {
      avgTrip, delay, jammed, busy, worst, onRoad, byType,
      trips: this.completed.length,
      followRate: asked ? this.stats.followed / asked : null,
      modelError: this.modelError(),
      pendingApprovals: this.approvals.filter((a) => a.status === "pending").length,
    };
  }
}
