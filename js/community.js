// Community help for roadside problems: a flat tyre, a breakdown or running out of fuel.
// The stranded driver asks; nearby community members get a plain request ("A car has a flat tyre
// 350 m from you. Can you guide them to the tyre shop?"); one accepts, comes over and leads them
// to the nearest suitable real shop (from OpenStreetMap, data/services.json).
// No DOM code: the control room and the phone both use it.

import { mulberry32, VEHICLE_TYPES } from "./sim.js";
import { haversine } from "./graph.js";

export const PROBLEMS = {
  puncture: { label: "Flat tyre", verb: "has a flat tyre", block: 0.6, fixS: 600 },
  breakdown: { label: "Breakdown", verb: "has broken down", block: 0.5, fixS: 900 },
  fuel: { label: "Out of fuel", verb: "has run out of fuel", block: 0.7, fixS: 420 },
};
const SKILLS = {
  tyre: "can change a tyre",
  mechanic: "is a mechanic",
  local: "knows the repair shops here",
  ride: "can fetch fuel on a two-wheeler",
};
const NAMES = ["Ravi", "Priya", "Karthik", "Meena", "Senthil", "Divya", "Arun", "Lakshmi", "Vignesh", "Kavya", "Suresh", "Anitha", "Manoj", "Deepa", "Prakash", "Revathi", "Bala", "Nandhini", "Gokul", "Sangeetha", "Murugan", "Keerthana", "Dinesh", "Saranya"];

export class Community {
  constructor(sim, services = [], seed = 5) {
    this.sim = sim;
    this.g = sim.g;
    this.services = services;
    const rng = mulberry32(seed);
    this.rng = rng;
    const nodes = [];
    for (let i = 0; i < this.g.nodes.length; i++) if (this.g.out[i].length && this.g.inc[i].length) nodes.push(i);
    const skillKeys = Object.keys(SKILLS);
    this.members = NAMES.map((name, i) => {
      const node = nodes[Math.floor(rng() * nodes.length)];
      const skills = [skillKeys[i % skillKeys.length], ...(rng() < 0.4 ? [skillKeys[(i + 2) % skillKeys.length]] : [])];
      return { id: i + 1, name, node, home: this.g.nodes[node], skills: [...new Set(skills)], available: rng() < 0.8, state: "idle", pos: null };
    });
    this.requests = [];
    this.nextId = 1;
    this.onChange = null;
  }

  // Nearest suitable shop by distance along the roads (or straight-line if unreachable).
  shopFor(kind, type, at) {
    const want = kind === "fuel" ? ["fuel"]
      : type === "cycle" ? ["cycle", "bike"]
      : type === "two" ? ["bike", "tyres", "mechanic"]
      : kind === "puncture" ? ["tyres", "mechanic"] : ["mechanic", "tyres"];
    // the most suitable kind of shop that has one within 2 km; otherwise any suitable one
    let list = [];
    for (const k of want) {
      list = this.services.filter((s) => s.kind === k && haversine(at, [s.lat, s.lon]) < 2000);
      if (list.length) break;
    }
    if (!list.length) list = this.services.filter((s) => want.includes(s.kind));
    if (!list.length) return null;
    const near = list.map((s) => ({ s, d: haversine(at, [s.lat, s.lon]) })).sort((a, b) => a.d - b.d).slice(0, 4);
    const from = this.g.nearestNode(at);
    let best = null;
    for (const c of near) {
      const to = this.g.nearestNode([c.s.lat, c.s.lon]);
      const path = this.g.route(from, to, (e) => e.len);
      const len = path ? this.g.routeLength(path) : c.d * 1.4;
      if (!best || len < best.dist) best = { ...c.s, label: c.s.name === c.s.what ? `a ${c.s.what.toLowerCase()}` : c.s.name, dist: len, path: path || [] };
    }
    return best;
  }

  // A vehicle (or the phone user's vehicle) needs help.
  ask(v, kind = "puncture", opts = {}) {
    const sim = this.sim, g = this.g;
    if (!v || v.state !== "driving" || v.stopped) return null;
    const e = g.edges[v.route[v.idx]];
    const at = sim.vehiclePosition(v);
    const p = PROBLEMS[kind];
    v.stopped = true;
    sim.setBlock(e.id, p.block, `A ${VEHICLE_TYPES[v.type || "car"].label.toLowerCase()} that ${p.verb}`);
    const shop = this.shopFor(kind, v.type, at);
    const req = {
      id: this.nextId++, kind, t: sim.t, v, type: v.type || "car", at, edge: e.id,
      road: e.name.startsWith("Unnamed") ? "a side road" : e.name,
      shop, status: "asking", asked: [], helper: null, declined: 0, mine: !!opts.mine, remote: !!opts.remote,
      log: [{ t: sim.t, text: `${VEHICLE_TYPES[v.type || "car"].label} ${p.verb} on ${e.name.startsWith("Unnamed") ? "a side road" : e.name}.` }],
    };
    // ask the nearest available members (the phone user may be one of them, outside this list)
    const cands = this.members.filter((m) => m.available && m.state === "idle")
      .map((m) => ({ m, d: haversine(m.home, at), fit: this.fits(m, kind) }))
      .filter((c) => c.d < 2500)
      .sort((a, b) => (a.d - (a.fit ? 600 : 0)) - (b.d - (b.fit ? 600 : 0)))
      .slice(0, 5);
    for (const c of cands) { c.m.state = "asked"; req.asked.push({ m: c.m, d: c.d, answerAt: sim.t + 6 + this.rng() * 14, yes: c.fit ? this.rng() < 0.8 : this.rng() < 0.4 }); }
    req.log.push({ t: sim.t, text: `Asked ${cands.length} people nearby${shop ? `; nearest help: ${shop.label} (${shop.what.toLowerCase()}), ${fmtDist(shop.dist)}` : ""}.` });
    this.requests.unshift(req);
    if (this.requests.length > 12) this.requests.pop();
    sim.log("community", `${PROBLEMS[kind].label} on ${req.road}: asking the community for help.`);
    this.changed();
    return req;
  }

  fits(m, kind) {
    if (kind === "fuel") return m.skills.includes("ride") || m.skills.includes("local");
    if (kind === "puncture") return m.skills.includes("tyre") || m.skills.includes("local") || m.skills.includes("mechanic");
    return m.skills.includes("mechanic") || m.skills.includes("local");
  }
  skillText(m) { return m.skills.map((s) => SKILLS[s]).join(" and "); }

  // The phone user accepted a request as a community member.
  acceptAsUser(req, userPos) {
    if (!req || req.status !== "asking") return;
    for (const a of req.asked) if (a.m.state === "asked") a.m.state = "idle";
    req.helper = { name: "You", user: true };
    req.status = "coming";
    req.log.push({ t: this.sim.t, text: `You accepted. ${fmtDist(haversine(userPos, req.at))} away.` });
    this.changed();
  }

  step(dt) {
    const sim = this.sim;
    for (const req of this.requests) {
      if (req.status === "asking") {
        for (const a of req.asked) {
          if (a.done || sim.t < a.answerAt) continue;
          a.done = true;
          if (req.status !== "asking") { a.m.state = "idle"; continue; }
          if (!a.yes) { a.m.state = "idle"; req.declined++; req.log.push({ t: sim.t, text: `${a.m.name} can't come right now.` }); continue; }
          this.assign(req, a.m);
        }
        if (req.status === "asking" && req.asked.every((a) => a.done)) {
          // nobody free: fall back to calling the shop directly
          req.status = "shop";
          req.fixAt = sim.t + PROBLEMS[req.kind].fixS * 1.5;
          req.log.push({ t: sim.t, text: req.shop ? `No one nearby is free. ${req.shop.label} has been called to come over.` : "No one nearby is free. Roadside assistance called." });
          this.changed();
        }
      } else if (req.status === "coming" && req.helper && !req.helper.user) {
        const h = req.helper;
        h.d += h.speed * dt;
        if (h.d >= h.len) {
          req.status = "with";
          req.fixAt = sim.t + PROBLEMS[req.kind].fixS;
          req.log.push({ t: sim.t, text: `${h.m.name} reached the ${VEHICLE_TYPES[req.type].label.toLowerCase()}${req.shop ? ` and is leading it to ${req.shop.label}` : ""}.` });
          this.changed();
        }
      } else if ((req.status === "with" || req.status === "shop") && sim.t >= req.fixAt) {
        this.finish(req);
      }
    }
  }

  assign(req, m) {
    const sim = this.sim, g = this.g;
    for (const a of req.asked) if (a.m !== m && a.m.state === "asked") a.m.state = "idle";
    m.state = "helping";
    const to = g.edges[req.edge].to;
    const path = g.route(m.node, to, (e) => e.len) || [];
    const speed = m.skills.includes("ride") ? 7 : 5; // most come on a two-wheeler
    req.helper = { m, name: m.name, path, len: path.length ? g.routeLength(path) : haversine(m.home, req.at), d: 0, speed, skills: this.skillText(m) };
    req.status = "coming";
    req.log.push({ t: sim.t, text: `${m.name} (${this.skillText(m)}) is coming, about ${Math.max(1, Math.round(req.helper.len / speed / 60))} min away.` });
    sim.log("community", `${m.name} is going to help on ${req.road}.`);
    this.changed();
  }

  // The user (as helper) reports arriving, or the problem is sorted.
  userArrived(req) {
    if (!req || req.status !== "coming") return;
    req.status = "with";
    req.fixAt = this.sim.t + PROBLEMS[req.kind].fixS * 0.6;
    req.log.push({ t: this.sim.t, text: `You reached them${req.shop ? ` and are leading them to ${req.shop.label}` : ""}.` });
    this.changed();
  }

  finish(req) {
    const sim = this.sim;
    req.status = "done";
    req.v.stopped = false;
    sim.setBlock(req.edge, 1);
    if (req.helper && req.helper.m) { req.helper.m.state = "idle"; }
    req.log.push({ t: sim.t, text: req.kind === "fuel" ? "Fuel sorted. Back on the road." : req.shop ? `Fixed at ${req.shop.label}. Back on the road.` : "Fixed. Back on the road." });
    sim.log("community", `${PROBLEMS[req.kind].label} on ${req.road} sorted with community help.`);
    this.changed();
  }

  helperPosition(req) {
    const h = req.helper;
    if (!h || !h.m || req.status !== "coming") return null;
    let d = h.d;
    for (const id of h.path) {
      const e = this.g.edges[id];
      if (d <= e.len) return this.g.pointAt(e, d);
      d -= e.len;
    }
    return req.at;
  }

  active() { return this.requests.filter((r) => r.status !== "done"); }
  changed() { if (this.onChange) this.onChange(); }
}

export const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
