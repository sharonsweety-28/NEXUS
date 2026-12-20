// City agents (merged in from the AETHER prototype), running on the real simulated traffic:
// watched junctions with pedestrians, 5/10/15-minute congestion forecasts that are checked
// against what really happens, six agents that report to a coordinator, incident detection,
// and a deterministic safety-rule engine whose decisions an operator approves.
// No DOM code: the control room and the phone both attach this to their simulation.

import { mulberry32, VEHICLE_TYPES, TYPE_KEYS } from "./sim.js";

const MAJOR = new Set(["trunk", "primary", "secondary", "tertiary"]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Watched junctions. Positions are approximate and snapped to the nearest real main-road junction.
export const JUNCTIONS = [
  { id: "gandhipuram", name: "Gandhipuram bus stand", at: [11.0183, 76.9674], zone: "transit hub", ped: 48, busStop: true },
  { id: "crosscut", name: "Cross-Cut Road", at: [11.0160, 76.9625], zone: "market", ped: 42, busStop: true },
  { id: "100ft", name: "100 Feet Road", at: [11.0205, 76.9590], zone: "shops", ped: 30, busStop: false },
  { id: "rspuram", name: "RS Puram, DB Road", at: [11.0089, 76.9512], zone: "market", ped: 40, busStop: true },
  { id: "lakshmi", name: "Lakshmi Mills", at: [11.0132, 76.9838], zone: "main road", ped: 26, busStop: true },
  { id: "saibaba", name: "Saibaba Colony", at: [11.0300, 76.9520], zone: "school zone", ped: 24, busStop: false, school: true },
  { id: "racecourse", name: "Race Course", at: [11.0015, 76.9760], zone: "school zone", ped: 30, busStop: false, school: true },
];

export const AGENTS = [
  { id: "monitor", name: "Traffic monitoring", role: "Counts vehicles by type and measures queues at each junction." },
  { id: "predict", name: "Congestion forecast", role: "Forecasts each junction 5, 10 and 15 minutes ahead." },
  { id: "incident", name: "Incident detection", role: "Spots roads that are slow without being full: crashes, stalled vehicles." },
  { id: "safety", name: "Road safety", role: "Protects people crossing, school zones and wet-road braking." },
  { id: "emergency", name: "Emergency coordination", role: "Asks for a clear corridor along the ambulance's route." },
  { id: "context", name: "Road context", role: "Knows which roads are blocked or narrowed and which streets are protected." },
];
const AGENT_NAME = Object.fromEntries(AGENTS.map((a) => [a.id, a.name]));

export const LEVELS = ["Free flow", "Moderate", "Heavy", "Severe"];
export const levelOf = (d) => (d >= 0.78 ? 3 : d >= 0.58 ? 2 : d >= 0.36 ? 1 : 0);

const FRESH_S = 30; // a message older than this (simulated seconds) no longer counts

export class CityAgents {
  constructor(sim) {
    this.sim = sim;
    this.g = sim.g;
    this.rng = mulberry32(99);
    this.junctions = JUNCTIONS.map((j) => this.snap(j)).filter(Boolean);
    this.agents = AGENTS.map((a) => ({ ...a, status: "active", task: "Starting", last: "", lastT: -1, count: 0, confidence: null }));
    this.messages = [];
    this.incidents = [];
    this.decision = null;
    this.decisions = [];
    this.effects = [];
    this.safetySilent = false;
    this.surge = null; // { id, until }: crowd at one junction (scenario)
    this.acc = { j: 99, a: 99, f: 99, d: 99 };
    this.msgId = 1; this.incId = 1; this.decId = 1;
    this.errors = []; this.naiveErrors = []; this.pending = [];
    this.onChange = null;
    this.update(0);
  }

  snap(j) {
    const g = this.g;
    let best = null, bestScore = Infinity;
    for (let i = 0; i < g.nodes.length; i++) {
      const edges = [...g.inc[i], ...g.out[i]].map((id) => g.edges[id]);
      const majors = new Set(edges.filter((e) => MAJOR.has(e.type)).map((e) => e.name)).size;
      const names = new Set(edges.map((e) => e.name)).size;
      if (g.inc[i].length < 2 || g.out[i].length < 2 || !majors) continue;
      const d = Math.hypot((g.nodes[i][0] - j.at[0]) * 111320, (g.nodes[i][1] - j.at[1]) * 109300);
      if (d > 450) continue;
      // prefer real crossings of main roads over bends in a single road
      const score = d - 120 * Math.min(2, majors) - 40 * Math.min(3, names) - 15 * Math.min(4, g.inc[i].length);
      if (score < bestScore) { bestScore = score; best = i; }
    }
    if (best == null) return null;
    const roads = [...new Set([...g.inc[best], ...g.out[best]].map((id) => g.edges[id].name).filter((n) => !n.startsWith("Unnamed")))].slice(0, 2);
    return {
      ...j, want: j.at, node: best, at: g.nodes[best], approach: this.approachOf(best, 300), roads: roads.join(" × ") || "local roads",
      inc: g.inc[best].slice(), out: g.out[best].slice(), offset: (j.id.length * 17) % 90,
      history: [], forecast: null, state: null,
    };
  }

  // The roads that lead into a node, followed back up to `metres` along the same road.
  // Returns id -> metres from the segment's end to the node, plus each direction's segments.
  approachOf(node, metres) {
    const g = this.g, map = new Map(), dirs = [];
    for (const first of g.inc[node]) {
      const chain = [];
      let e = g.edges[first], d = 0;
      while (e && d <= metres && !map.has(e.id)) {
        map.set(e.id, d); chain.push(e.id);
        d += e.len;
        const prev = g.inc[e.from].map((id) => g.edges[id]).filter((x) => x.from !== e.to && x.from !== node);
        e = prev.find((x) => x.name === e.name) || prev.find((x) => MAJOR.has(x.type) && !x.residential) || null;
      }
      dirs.push(chain);
    }
    map.dirs = dirs;
    return map;
  }

  // ---------------- every step ----------------
  step(dt) {
    const a = this.acc;
    a.j += dt; a.a += dt; a.f += dt; a.d += dt;
    if (a.j >= 2) { a.j = 0; this.update(dt); }
    if (a.f >= 30) { a.f = 0; this.forecastAll(); }
    if (a.a >= 10) { a.a = 0; this.runAgents(); }
    if (a.d >= 15) { a.d = 0; this.coordinate(); }
    for (const ef of this.effects) if (!ef.done && this.sim.t >= ef.until) { ef.undo(); ef.done = true; this.sim.log("operator", ef.endText); }
    this.effects = this.effects.filter((e) => !e.done);
  }

  // Junction readings straight from the simulated vehicles.
  update() {
    const sim = this.sim, g = this.g, t = sim.t;
    const per = new Map(this.junctions.map((j) => [j.id, { counts: Object.fromEntries(TYPE_KEYS.map((k) => [k, 0])), queue: 0 }]));
    const outOf = new Map();
    for (const j of this.junctions) for (const id of j.out) outOf.set(id, j);
    for (const v of sim.vehicles) {
      if (v.state !== "driving") continue;
      const eid = v.route[v.idx], e = g.edges[eid];
      for (const j of this.junctions) {
        const d = j.approach.get(eid);
        if (d == null) continue;
        const toGo = d + e.len - v.pos; // metres to the junction
        if (toGo > 300) continue;
        const p = per.get(j.id);
        p.counts[v.type || "car"]++;
        if (sim.speed[eid] < 3 || v.waitAtEnd > 0) p.queue += 6.5 * VEHICLE_TYPES[v.type || "car"].pcu;
      }
      const jo = outOf.get(eid);
      if (jo && v.pos < 60) per.get(jo.id).counts[v.type || "car"]++;
    }
    const amb = this.ambulance();
    for (const j of this.junctions) {
      // how full the approach roads are: the fullest direction, each weighted by length
      let fill = 0, lenSum = 0, spSum = 0;
      for (const chain of j.approach.dirs) {
        let f = 0, l = 0;
        for (const id of chain) { const len = g.edges[id].len; f += Math.min(1.2, Math.max(0, sim.ratio[id])) * len; l += len; spSum += sim.speed[id] * len; }
        if (l && f / l > (lenSum ? fill / lenSum : -1)) { fill = f; lenSum = l; }
      }
      let spLen = 0; for (const [id] of j.approach) spLen += g.edges[id].len;
      const density = clamp(lenSum ? fill / lenSum : 0, 0, 1);
      const p = per.get(j.id);
      const vehicles = Object.values(p.counts).reduce((s, x) => s + x, 0);
      const peak = 1 + 0.2 * Math.sin(t / 600);
      const surge = this.surge && this.surge.id === j.id && t < this.surge.until;
      let people = Math.round(j.ped * peak * (sim.weatherKey === "clear" ? 1 : sim.weatherKey === "light" ? 0.8 : 0.6) + 6 * Math.sin(t / 47 + j.offset));
      if (surge) people = Math.max(people, 54);
      people = Math.max(0, people);
      const inWindow = (t + j.offset * 3) % 90 < 25; // signal cycle: about 25 s of every 90 s for walking
      const crossing = surge || (inWindow && people >= 15);
      const blockedNear = [...j.inc, ...j.out].filter((id) => sim.block[id] < 1 || sim.edgeFactor[id] < 1);
      const downstream = j.out.filter((id) => sim.block[id] < 1 || sim.edgeFactor[id] < 1);
      const emergencyNear = amb && amb.ahead.some((id) => j.approach.has(id));
      j.state = {
        density, level: levelOf(density), vehicles, counts: p.counts, queue: Math.round(p.queue),
        speedKmh: spLen ? Math.round((spSum / spLen) * 3.6) : 0, people, crossing,
        obstructed: blockedNear.length > 0, downstream,
        downstreamName: downstream.length ? g.edges[downstream[0]].name : null,
        emergency: !!emergencyNear,
      };
    }
  }

  ambulance() {
    const inc = this.sim.emergency.incident;
    const amb = inc && !inc.closed && inc.ambulance;
    if (!amb || !(amb.state === "toScene" || amb.state === "toHospital") || !amb.path.length) return null;
    let acc = -amb.pos; const ahead = [];
    for (let k = amb.idx; k < amb.path.length && acc < 1500; k++) { ahead.push(amb.path[k]); acc += this.g.edges[amb.path[k]].len; }
    return { amb, ahead, dest: amb.state === "toScene" ? `the crash on ${inc.road}` : amb.hospital?.name || "hospital" };
  }

  // For a driver's speed advice: a junction on the route just ahead where people are crossing now.
  crossingAhead(v, within) {
    let dist = this.g.edges[v.route[v.idx]].len - v.pos;
    for (let k = v.idx; k < v.route.length && dist < within; k++) {
      const node = this.g.edges[v.route[k]].to;
      const j = this.junctions.find((x) => x.node === node);
      if (j && j.state && j.state.crossing) return { name: j.name, dist, people: j.state.people };
      if (k + 1 < v.route.length) dist += this.g.edges[v.route[k + 1]].len;
    }
    return null;
  }

  // ---------------- forecasts ----------------
  // Moving average + trend + pressure from neighbouring roads + rain + obstruction + two-wheeler/auto share.
  // Every 5-minute forecast is stored and scored against the real reading 5 minutes later.
  forecastAll() {
    const sim = this.sim, t = sim.t;
    for (const j of this.junctions) {
      const s = j.state; if (!s) continue;
      j.history.push({ t, d: s.density });
      if (j.history.length > 40) j.history.shift();
    }
    // score forecasts that are due
    const due = this.pending.filter((p) => t >= p.due);
    for (const p of due) {
      const j = this.junctions.find((x) => x.id === p.id);
      this.errors.push(Math.abs(j.state.density - p.value));
      this.naiveErrors.push(Math.abs(j.state.density - p.naive));
    }
    this.pending = this.pending.filter((p) => t < p.due);
    if (this.errors.length > 200) { this.errors.splice(0, this.errors.length - 200); this.naiveErrors.splice(0, this.naiveErrors.length - 200); }

    for (const j of this.junctions) {
      const s = j.state; if (!s) continue;
      const hist = j.history.map((h) => h.d);
      const recent = hist.slice(-6);
      const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
      const slope = recent.length >= 2 ? (recent[recent.length - 1] - recent[0]) / (recent.length - 1) : 0;
      // inflow: how full the roads feeding this junction's approaches are
      let up = 0, n = 0;
      for (const id of j.inc) for (const pid of this.g.inc[this.g.edges[id].from]) { up += Math.min(1, sim.ratio[pid]); n++; }
      const upstream = n ? (up / n - s.density) * 0.25 : 0;
      const rain = sim.weather.rain > 0 ? (1 - sim.weather.friction) * 0.45 : 0;
      const obstruction = s.obstructed ? 0.14 : 0;
      const narrowShare = s.vehicles ? (s.counts.two + s.counts.auto + s.counts.cycle) / s.vehicles : 0.55;
      const friction = narrowShare > 0.6 ? 0.03 : 0.01;
      const variance = recent.reduce((a, v) => a + (v - avg) ** 2, 0) / recent.length;
      const horizons = [5, 10, 15].map((mins) => {
        const k = mins / 5;
        // Fitted on simulated runs (tools/agents-check.mjs): pull towards the recent average and
        // the feeder roads; rain and blockages already show up in the readings themselves.
        const pull = Math.min(0.9, 0.6 + 0.15 * (k - 1));
        const raw = s.density + pull * (avg - s.density) + 0.8 * upstream * k + 0.3 * slope * k;
        const d = clamp(raw, 0.02, 1);
        return { mins, density: d, level: levelOf(d), confidence: clamp(0.91 - (mins / 15) * 0.12 - Math.min(0.14, Math.sqrt(variance) * 0.8), 0.58, 0.94) };
      });
      const parts = [
        { name: "Recent trend", score: Math.abs(slope) * 600 + 20, up: slope > 0.003 ? 1 : slope < -0.003 ? -1 : 0 },
        { name: "Traffic arriving from feeder roads", score: Math.abs(upstream) * 140 + 15, up: upstream > 0.01 ? 1 : upstream < -0.01 ? -1 : 0 },
        { name: "Two-wheelers, autos and cycles weaving", score: narrowShare * 28, up: narrowShare > 0.55 ? 1 : 0 },
        { name: "Rain and road grip", score: sim.weather.rain > 0 ? rain * 160 + 10 : 5, up: sim.weather.rain > 0 ? 1 : 0 },
        { name: "Blocked road or bus stop", score: (s.obstructed ? 26 : 0) + (j.busStop ? 9 : 3), up: s.obstructed || j.busStop ? 1 : 0 },
      ];
      const tot = parts.reduce((a, p) => a + p.score, 0) || 1;
      j.forecast = { t, horizons, parts: parts.map((p) => ({ ...p, pct: Math.round((p.score / tot) * 100) })) };
      this.pending.push({ id: j.id, due: t + 300, value: horizons[0].density, naive: s.density });
    }
  }

  accuracy() {
    const n = this.errors.length;
    if (n < 3) return { n, mae: null, naive: null };
    const mae = this.errors.reduce((a, b) => a + b, 0) / n;
    const naive = this.naiveErrors.reduce((a, b) => a + b, 0) / n;
    const rmse = Math.sqrt(this.errors.reduce((a, b) => a + b * b, 0) / n);
    return { n, mae, rmse, naive };
  }

  // ---------------- agents ----------------
  send(from, text, priority, confidence, junction = null, payload = {}) {
    const a = this.agents.find((x) => x.id === from);
    const msg = { id: this.msgId++, t: this.sim.t, from, text, priority, confidence, junction, payload };
    this.messages.unshift(msg);
    if (this.messages.length > 60) this.messages.pop();
    a.last = text; a.lastT = this.sim.t; a.count++; a.confidence = confidence; a.status = "active";
    return msg;
  }

  runAgents() {
    const sim = this.sim, js = this.junctions.filter((j) => j.state);
    if (!js.length) return;
    const pct = (d) => `${Math.round(d * 100)}%`;
    const byDensity = [...js].sort((a, b) => b.state.density - a.state.density);

    // 1. monitoring
    const top = byDensity[0], s = top.state;
    const mix = TYPE_KEYS.filter((k) => s.counts[k]).slice(0, 3).map((k) => `${s.counts[k]} ${VEHICLE_TYPES[k].plural.toLowerCase()}`).join(", ");
    this.agentTask("monitor", `Watching ${js.length} junctions`);
    this.send("monitor", `${top.name}: ${s.vehicles} vehicles (${mix || "none"}), ${pct(s.density)} full, ${s.queue} m queue.`, s.level >= 2 ? "HIGH" : "LOW", 0.9, top.id, { density: s.density });

    // 2. forecast
    const withF = js.filter((j) => j.forecast);
    if (withF.length) {
      const worst = withF.sort((a, b) => b.forecast.horizons[1].density - a.forecast.horizons[1].density)[0];
      const h = worst.forecast.horizons[1];
      this.agentTask("predict", "Forecasting 5, 10 and 15 minutes ahead");
      this.send("predict", `${worst.name} expected ${LEVELS[h.level].toLowerCase()} in 10 min (${pct(h.density)} full).`, h.level >= 2 ? "HIGH" : "MEDIUM", h.confidence, worst.id,
        { recommendation: h.level >= 2 ? `Give ${worst.name} more green time` : "No action needed" });
    } else this.agentTask("predict", "Collecting readings for the first forecast");

    // 3. incident detection
    this.detectIncidents();
    const open = this.incidents.filter((i) => i.status === "unverified" || i.status === "verified");
    this.agentTask("incident", `Scanning ${this.g.edges.length.toLocaleString()} road segments`);
    this.send("incident", open.length ? `${open.length} open incident${open.length > 1 ? "s" : ""}: ${open[0].label} on ${open[0].name}.` : "No unusual slowdowns.", open.length ? "HIGH" : "LOW", open.length ? open[0].confidence : 0.88);

    // 4. road safety (can be silenced to show the fail-safe)
    const crossing = js.filter((j) => j.state.crossing).sort((a, b) => b.state.people - a.state.people)[0];
    if (this.safetySilent) {
      const a = this.agents.find((x) => x.id === "safety");
      a.status = "silent"; a.task = "Not responding";
    } else {
      this.agentTask("safety", "Guarding crossings, school zones and wet roads");
      const wet = sim.weather.rain >= 5 ? " Wet road: 2 s extra all-red." : "";
      this.send("safety", crossing ? `${crossing.state.people} people crossing at ${crossing.name}: keep the protected crossing phase.${wet}` : `Crossings clear.${wet}`,
        crossing ? "HIGH" : "LOW", 0.93, crossing ? crossing.id : null);
    }

    // 5. emergency
    const amb = this.ambulance();
    if (amb) {
      const on = js.filter((j) => j.state.emergency).map((j) => j.name);
      this.agentTask("emergency", "Ambulance on the move");
      this.send("emergency", `Ambulance heading to ${amb.dest}${on.length ? ` through ${on.join(", ")}` : ""}: requests a clear corridor.`, "CRITICAL", 0.97, null, { emergency: true });
    } else {
      this.agentTask("emergency", "Standing by");
      this.send("emergency", "No ambulance on the road.", "LOW", 0.99);
    }

    // 6. road context
    const blocks = sim.blocks || [];
    const inc = sim.emergency.incident && !sim.emergency.incident.closed ? sim.emergency.incident : null;
    this.agentTask("context", "Tracking blocked roads and protected streets");
    if (blocks.length || inc) {
      const b = blocks[0];
      this.send("context", b ? `${b.what} narrows ${b.name}.${inc ? ` Crash on ${inc.road}.` : ""}` : `Crash blocks part of ${inc.road}.`, "HIGH", 0.95);
    } else {
      const pend = sim.approvals.filter((x) => x.status === "pending").length;
      this.send("context", `No blocked roads. Residential streets protected${pend ? `; ${pend} request${pend > 1 ? "s" : ""} waiting for the operator` : ""}.`, "LOW", 0.95);
    }
    if (this.onChange) this.onChange("agents");
  }

  agentTask(id, task) { const a = this.agents.find((x) => x.id === id); a.task = task; }

  // Roads that are slow without being full: something is in the way.
  detectIncidents() {
    const sim = this.sim, g = this.g;
    const inc = sim.emergency.incident && !sim.emergency.incident.closed ? sim.emergency.incident : null;
    for (const e of g.edges) {
      if (e.len < 60 || !MAJOR.has(e.type)) continue;
      const i = e.id;
      const free = e.freeSpeed * sim.weather.speed;
      const slow = sim.speed[i] < 0.5 * free && sim.ratio[i] < 0.6;
      if (!slow) continue;
      if (this.incidents.some((x) => x.edges.includes(i) && x.status !== "resolved" && x.status !== "false")) continue;
      const twin = sim.twin(e);
      const isCrash = inc && inc.blocked.includes(i);
      const conf = clamp(1 - sim.speed[i] / free, 0.5, 0.95);
      this.incidents.unshift({
        id: this.incId++, t: sim.t, edges: [i, twin?.id].filter((x) => x != null), name: e.name.startsWith("Unnamed") ? "a side road" : e.name,
        at: g.pointAt(e, e.len / 2),
        label: isCrash ? "Crash" : "Possible stalled vehicle",
        evidence: isCrash ? "Crash detected automatically and reported" : `Speed ${Math.round(sim.speed[i] * 3.6)} km/h although the road is only ${Math.round(sim.ratio[i] * 100)}% full`,
        confidence: isCrash ? 0.97 : Number(conf.toFixed(2)),
        status: isCrash ? "verified" : "unverified",
      });
    }
    // Now and then a bus waiting at a stop looks like a stalled vehicle: a false alarm for the operator to dismiss.
    const stops = this.junctions.filter((j) => j.busStop && j.state && j.state.density > 0.45);
    if (stops.length && this.rng() < 0.04) {
      const j = stops[Math.floor(this.rng() * stops.length)];
      const eid = j.inc[0];
      if (!this.incidents.some((x) => x.edges.includes(eid) && (x.status === "unverified" || x.status === "verified"))) {
        this.incidents.unshift({ id: this.incId++, t: sim.t, edges: [eid], name: `the bus stop at ${j.name}`, at: j.at, label: "Unusual queue", evidence: "A short queue that did not move for 40 s", confidence: 0.52, status: "unverified", falseAlarm: true });
      }
    }
    // close incidents once traffic flows again
    for (const x of this.incidents) {
      if (x.status !== "unverified" && x.status !== "verified") continue;
      const flowing = x.edges.every((id) => sim.speed[id] >= 0.6 * g.edges[id].freeSpeed * sim.weather.speed || sim.ratio[id] >= 0.6);
      if (!x.falseAlarm && flowing && sim.t - x.t > 30) { x.status = "resolved"; x.closedT = sim.t; }
      if (x.falseAlarm && sim.t - x.t > 240) { x.status = "resolved"; x.closedT = sim.t; }
    }
    if (this.incidents.length > 30) this.incidents.length = 30;
  }

  setIncident(id, verdict) {
    const x = this.incidents.find((i) => i.id === id);
    if (!x) return;
    x.status = verdict === "verify" ? "verified" : "false";
    x.closedT = this.sim.t;
    this.sim.log("operator", verdict === "verify" ? `Operator confirmed: ${x.label.toLowerCase()} on ${x.name}.` : `Operator marked a false alarm on ${x.name}.`);
    if (this.onChange) this.onChange("incidents");
  }

  // ---------------- coordinator ----------------
  coordinate() {
    const js = this.junctions.filter((j) => j.state);
    const pick = js.find((j) => j.state.emergency)
      || js.filter((j) => j.state.downstream.length).sort((a, b) => b.state.density - a.state.density)[0]
      || js.filter((j) => j.state.density >= 0.58 || (j.forecast && j.forecast.horizons[1].density >= 0.58)).sort((a, b) => b.state.density - a.state.density)[0];
    if (!pick) return;
    const d = this.resolve(pick);
    const key = `${d.junctionId}|${d.winner.id}|${d.conflicts.map((c) => c.id).join(",")}|${d.stale.join(",")}`;
    const same = this.decisions.find((x) => x.key === key && this.sim.t - x.t < 180);
    if (same) return;
    d.key = key;
    if (this.decision && this.decision.status === "pending") this.decision.status = "superseded";
    this.decision = d;
    this.decisions.unshift(d);
    if (this.decisions.length > 12) this.decisions.pop();
    this.sim.log("operator", `Safety engine: ${d.winner.title} at ${d.junction}. Waiting for the operator.`);
    if (this.onChange) this.onChange("decision");
  }

  // Deterministic, safety-first resolution (ported from AETHER's conflict engine).
  // A missing or stale message is never treated as approval.
  resolve(j) {
    const sim = this.sim, s = j.state, t = sim.t;
    const latest = new Map();
    for (const m of this.messages) if (!latest.has(m.from)) latest.set(m.from, m);
    const fresh = (id) => latest.has(id) && t - latest.get(id).t <= FRESH_S;
    const stale = AGENTS.map((a) => a.id).filter((id) => !fresh(id));
    const safetyFresh = fresh("safety");

    const ped = s.crossing || s.people >= 25 || !!j.school || j.zone === "market";
    const emergency = s.emergency;
    const flush = s.density >= 0.58 || (j.forecast && j.forecast.horizons[1].level >= 2);
    const down = s.downstream.length > 0;
    const wet = sim.weather.rain >= 5;

    const conflicts = [];
    if (flush && down) conflicts.push({ id: "queue-vs-blocked", between: ["Congestion forecast", "Road context"], severity: "High",
      text: `Forecast wants to clear the ${s.queue} m queue at ${j.name}, but the road ahead${s.downstreamName ? ` (${s.downstreamName})` : ""} is blocked.` });
    if (emergency && ped) conflicts.push({ id: "ambulance-vs-crossing", between: ["Emergency coordination", "Road safety"], severity: "Critical",
      text: `The ambulance needs a green corridor through ${j.name}, while ${s.people} people are at the crossing.` });
    if (flush && ped && !emergency) conflicts.push({ id: "queue-vs-crossing", between: ["Congestion forecast", "Road safety"], severity: "High",
      text: `A longer green for traffic would cut into the crossing time in this ${j.zone}.` });

    const rules = [
      { id: "SAFE-01", name: "People crossing always get their time", on: ped,
        text: ped ? `${s.people} people at the crossing: at least 12 s to cross plus 4 s all-red; never skipped.` : "Few people crossing; normal crossing time." },
      { id: "SAFE-02", name: "Never push traffic into a blocked road", on: down,
        text: down ? `The road ahead is blocked, so releasing the queue would lock the junction.` : "Roads ahead can take more traffic." },
      { id: "SAFE-03", name: "Road safety must confirm, recently", on: !safetyFresh,
        text: safetyFresh ? "Road safety reported within the last 30 s." : "No recent word from Road safety: automatic changes are held." },
      { id: "SAFE-04", name: "Extra braking time on wet roads", on: wet,
        text: wet ? `${sim.weather.label}: 2 s extra amber and all-red.` : "Dry road; normal timing." },
    ];

    const A = (id, title, by, feasible, score, why, rule, effect) => ({ id, title, by, feasible, score, why, rule, effect });
    const actions = [
      A("flush", "45 s green for the queue, skipping the crossing", "predict", !ped && !down && safetyFresh, 80,
        ped ? "Breaks SAFE-01: the crossing cannot be skipped." : down ? "Breaks SAFE-02: the road ahead is blocked." : !safetyFresh ? "Breaks SAFE-03: Road safety has not confirmed." : "", ped ? "SAFE-01" : down ? "SAFE-02" : "SAFE-03", "-24% waiting"),
      A("instant", "Immediate green for the ambulance, no crossing time", "emergency", emergency && !ped && safetyFresh, 90,
        !emergency ? "No ambulance is coming through here." : ped ? "Breaks SAFE-01: people must finish crossing first (6 s)." : "Breaks SAFE-03: Road safety has not confirmed.", !emergency ? "" : ped ? "SAFE-01" : "SAFE-03", "-35% ambulance delay"),
      A("corridor", "6 s to finish crossing, then a green corridor for the ambulance; hold other approaches", "emergency", emergency && safetyFresh, emergency && safetyFresh ? 94 : 0,
        !emergency ? "No ambulance is coming through here." : "Breaks SAFE-03: Road safety has not confirmed.", !emergency ? "" : "SAFE-03", "-29% ambulance delay, every crossing protected"),
      A("meter", "Hold the queue, keep the crossing, send drivers around", "context", safetyFresh, down ? 91 : 74,
        "Breaks SAFE-03: Road safety has not confirmed.", "SAFE-03", down ? "Stops the junction locking; about -19% queue growth" : "About -12% waiting"),
      A("split", "10 s more green for the busiest approach, crossing kept", "monitor", !down && safetyFresh, !down && !emergency ? 88 : 68,
        down ? "Not under SAFE-02: with the road ahead blocked, sending drivers around works better." : "Breaks SAFE-03: Road safety has not confirmed.", down ? "SAFE-02" : "SAFE-03", "About -18% queue"),
      A("failsafe", "Keep the fixed signal plan and alert the operator", "safety", true, safetyFresh ? 52 : 95, "", "", "No change; waits for a person"),
    ];
    const feasible = actions.filter((a) => a.feasible).sort((a, b) => b.score - a.score);
    const rejected = actions.filter((a) => !a.feasible && a.why);
    const winner = feasible[0];

    let why;
    if (!safetyFresh) why = `Road safety has not reported in the last 30 s, so no automatic signal change is allowed (SAFE-03). The engine falls back to the fixed plan and asks you.`;
    else if (emergency && ped) why = `The ambulance and ${s.people} people crossing at ${j.name} both need the junction. Skipping the crossing breaks SAFE-01, so people get 6 s to finish, then the ambulance gets a clear corridor${down ? " while traffic is sent around the blocked road" : ""}.`;
    else if (emergency) why = `The ambulance is approaching ${j.name} and nobody is crossing, so it gets the corridor straight away.`;
    else if (down) why = `The queue at ${j.name} is ${s.queue} m, but the road ahead is blocked. Releasing it would lock the junction (SAFE-02), so traffic is held and coordinated drivers are sent another way.`;
    else why = `${j.name} is filling up. The busiest approach gets more green, ${ped ? `while the ${s.people} people crossing keep their time` : "and the crossing keeps its time"}${wet ? ", with extra all-red for the wet road (SAFE-04)" : ""}.`;

    return {
      id: this.decId++, t, junctionId: j.id, junction: j.name, roads: j.roads, readings: { ...s },
      stale, incoming: [...latest.values()].map((m) => ({ from: AGENT_NAME[m.from], text: m.text, priority: m.priority, confidence: m.confidence, fresh: t - m.t <= FRESH_S })),
      conflicts, rules, feasible, rejected, winner, why, status: "pending",
    };
  }

  approve(id) {
    const d = this.decisions.find((x) => x.id === id);
    if (!d || d.status !== "pending") return;
    d.status = "approved";
    const j = this.junctions.find((x) => x.id === d.junctionId);
    this.apply(d.winner.id, j);
    this.sim.log("operator", `Approved at ${d.junction}: ${d.winner.title}.`);
    if (this.onChange) this.onChange("decision");
  }

  reject(id) {
    const d = this.decisions.find((x) => x.id === id);
    if (!d || d.status !== "pending") return;
    d.status = "rejected";
    this.sim.log("operator", `Rejected at ${d.junction}: ${d.winner.title}.`);
    if (this.onChange) this.onChange("decision");
  }

  // What an approved action does in the simulation (temporary).
  apply(action, j) {
    const sim = this.sim, until = sim.t + 300;
    const set = (arr, ids, val) => { const old = ids.map((id) => arr[id]); ids.forEach((id) => (arr[id] = val)); return () => ids.forEach((id, k) => (arr[id] = old[k])); };
    if (action === "corridor" || action === "instant") {
      const amb = this.ambulance();
      const others = j.inc.filter((id) => !(amb && amb.ahead.includes(id)));
      const undo = set(sim.meter, others, 2);
      this.effects.push({ until: sim.t + 180, undo, endText: `Corridor at ${j.name} ended.` });
    } else if (action === "meter") {
      const undo = set(sim.meter, j.inc, 2.5);
      this.effects.push({ until, undo, endText: `${j.name}: drivers are no longer sent around.` });
    } else if (action === "split" || action === "flush") {
      const busiest = [...j.inc].sort((a, b) => sim.ratio[b] - sim.ratio[a]).slice(0, 2);
      const undo = set(sim.capMul, busiest, action === "flush" ? 1.25 : 1.15);
      this.effects.push({ until, undo, endText: `${j.name}: longer green ended.` });
    }
  }

  // Scenario helpers
  pedestrianSurge(id, seconds = 900) { this.surge = { id, until: this.sim.t + seconds }; this.update(); }
}
