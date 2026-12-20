// Control-room panels for the city agents, forecasts, safety decisions, incidents, community help,
// weather, blocked roads, scenarios and the guided demo. main.js owns the map and the simulation.

import { VEHICLE_TYPES, TYPE_KEYS, WEATHER, GANDHIPURAM, fmtClock, fmtDuration } from "./sim.js";
import { placeUrl, mapsLink } from "./gmaps.js";
import { CityAgents, LEVELS, AGENTS } from "./agents.js";
import { Community, PROBLEMS, fmtDist } from "./community.js";
import { shareIncident } from "./sync.js";
import { Reports, REPORT_KINDS } from "./reports.js";
import { haversine } from "./graph.js";
import { SKILLS as SKILL_LABELS } from "./people.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pct = (d) => `${Math.round(d * 100)}%`;
const LEVEL_CLS = ["free", "moderate", "heavy", "severe"];

export function initOps(ctx) {
  // ctx: { map, graph, services, getSim, showTab, crash, setMode, setDemand, setSpeed, compare }
  const { map, graph } = ctx;
  const layer = L.layerGroup().addTo(map);
  const helpLayer = L.layerGroup().addTo(map);
  const jMarkers = new Map(), blockMarkers = new Map(), helpMarkers = new Map(), reportMarkers = new Map();
  let picking = null; // "block" while choosing a road to block
  let selectedJ = "gandhipuram";
  let sim = null;

  // ---------------- attach to a (new) simulation ----------------
  function attach(s) {
    sim = s;
    sim.city = new CityAgents(sim);
    sim.community = new Community(sim, ctx.services);
    sim.reports = new Reports(sim);
    layer.clearLayers(); helpLayer.clearLayers(); jMarkers.clear(); blockMarkers.clear(); helpMarkers.clear(); reportMarkers.clear();
    for (const k of ["agents", "forecast", "opx"]) { const el = $(k === "opx" ? "op-decision" : k === "agents" ? "agents" : "forecast"); if (el) el.dataset.key = ""; }
    $("safety-silent").checked = false;
    setWeatherUI("clear");
  }

  // ---------------- conditions ----------------
  function setWeatherUI(key) {
    document.querySelectorAll("#weather button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.weather === key)));
  }
  function setWeather(key, remote = false) {
    sim.setWeather(key);
    setWeatherUI(key);
    if (!remote) shareIncident(GANDHIPURAM, "", "authorities", "weather", key);
  }
  document.querySelectorAll("#weather button").forEach((b) => b.addEventListener("click", () => setWeather(b.dataset.weather)));

  function blockAt(latlng, remote = null, what = "A broken-down bus") {
    const hit = graph.nearestEdgePoint(latlng, (e) => !e.residential) || graph.nearestEdgePoint(latlng);
    if (!hit) return;
    sim.setBlock(hit.edge.id, 0.3, what);
    if (!remote) shareIncident(graph.pointAt(hit.edge, hit.d), hit.edge.name, "authorities", "block", "");
    ctx.showTab("operator");
  }
  function clearBlocks(remote = false) {
    for (const b of [...sim.blocks]) if (!sim.community.active().some((r) => b.ids.includes(r.edge))) sim.setBlock(b.edge, 1);
    if (!remote) shareIncident(GANDHIPURAM, "", "authorities", "unblock", "");
  }
  const setPick = (on) => {
    picking = on ? "block" : null;
    $("block-banner").hidden = !on;
    $("map").classList.toggle("picking", on);
  };
  $("block-pick").addEventListener("click", () => setPick(true));
  $("block-cancel").addEventListener("click", () => setPick(false));
  $("block-clear").addEventListener("click", () => clearBlocks());
  map.on("click", (e) => { if (picking === "block") { setPick(false); blockAt([e.latlng.lat, e.latlng.lng]); } });

  // A vehicle on a main road gets a flat tyre (or breaks down) and asks the community.
  function roadsideProblem(kind = "puncture", near = null, remote = null) {
    const pref = ["trunk", "primary"];
    const cands = sim.vehicles.filter((v) => v.state === "driving" && !v.stopped && !v.isMe && (v.type === "car" || v.type === "two" || v.type === "auto"));
    let pick = null;
    if (near) {
      let best = Infinity;
      for (const v of cands) { const p = sim.vehiclePosition(v); const d = Math.hypot(p[0] - near[0], p[1] - near[1]); if (d < best) { best = d; pick = v; } }
    } else {
      const onMain = cands.filter((v) => pref.includes(graph.edges[v.route[v.idx]].type) && v.type === "car");
      pick = onMain[Math.floor(Math.random() * onMain.length)] || cands[0];
    }
    if (!pick) return null;
    const req = sim.community.ask(pick, kind, { remote: !!remote });
    if (req && !remote) shareIncident(req.at, req.road, "authorities", "help", kind);
    ctx.showTab("operator");
    return req;
  }
  $("flat-tyre").addEventListener("click", () => roadsideProblem("puncture"));
  $("safety-silent").addEventListener("change", (e) => { sim.city.safetySilent = e.target.checked; sim.log("agents", e.target.checked ? "Road safety agent stopped responding (test)." : "Road safety agent is back."); });

  // operator buttons
  document.querySelector(".views").addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.decApprove) sim.city.approve(+t.dataset.decApprove);
    if (t.dataset.decReject) sim.city.reject(+t.dataset.decReject);
    if (t.dataset.incVerify) sim.city.setIncident(+t.dataset.incVerify, "verify");
    if (t.dataset.incFalse) sim.city.setIncident(+t.dataset.incFalse, "false");
    if (t.dataset.junction) { selectedJ = t.dataset.junction; $("forecast").dataset.key = ""; }
    if (t.dataset.rpCrew) sim.reports.sendCrew(+t.dataset.rpCrew);
    if (t.dataset.rpFix) {
      const r = sim.reports.list.find((x) => x.id === +t.dataset.rpFix);
      if (r) { sim.reports.markFixed(r.id); shareIncident(r.at, r.road, "authorities", "report-fix", r.kind); }
    }
    if (t.dataset.rpZoom) { const r = sim.reports.list.find((x) => x.id === +t.dataset.rpZoom); if (r) map.setView(r.at, 17); }
    if (t.dataset.incZoom) { const x = sim.city.incidents.find((i) => i.id === +t.dataset.incZoom); if (x) map.setView(x.at, 17); }
    render(true);
  });

  // ---------------- scenarios ----------------
  const gandhi = () => sim.city.junctions.find((j) => j.id === "gandhipuram") || sim.city.junctions[0];
  const SCENARIOS = {
    normal: () => { ctx.setDemand(60); setWeather("clear"); clearBlocks(); },
    peak: () => { ctx.setDemand(95); setWeather("light"); },
    obstruction: () => {
      const j = gandhi();
      setTimeout(() => { sim.city.update(); sim.city.coordinate(); }, 0);
      const out = [...j.out].sort((a, b) => graph.edges[b].capacity - graph.edges[a].capacity)[0];
      blockAt(graph.pointAt(graph.edges[out], graph.edges[out].len / 2));
    },
    emergency: () => ctx.crash(GANDHIPURAM),
    conflict: () => { ctx.setDemand(85); SCENARIOS.obstruction(); sim.city.pedestrianSurge(gandhi().id); ctx.crash(GANDHIPURAM); sim.city.update(); sim.city.coordinate(); ctx.showTab("operator"); },
    puncture: () => roadsideProblem("puncture"),
    community: () => communityStory(),
  };

  // One click shows all three things the community does: gives time, checks reports, helps.
  function communityStory() {
    ctx.setMode("coordinated");
    ctx.setDemand(95);
    // a rider reports a pothole on a busy main road; the city asks the 3 best-placed riders
    const MAJ = new Set(["trunk", "primary", "secondary"]);
    const busy = graph.edges.filter((e) => MAJ.has(e.type) && e.len > 100 && !e.name.startsWith("Unnamed") && sim.occ[e.id] > 2 && !sim.reports.byEdge.has(e.id))
      .sort((a, b) => sim.occ[b.id] - sim.occ[a.id]);
    const e = busy[0];
    if (e) { sim.reports.truePotholes.add(e.id); sim.reports.add("pothole", e.id, e.len * 0.5, "driver"); }
    roadsideProblem("puncture");
    ctx.showTab("community");
    if (e) map.fitBounds(L.latLngBounds(e.geom).pad(2), { maxZoom: 16 });
  }
  $("cm-story").addEventListener("click", communityStory);
  document.querySelectorAll("[data-scenario]").forEach((b) => b.addEventListener("click", () => SCENARIOS[b.dataset.scenario]()));

  // ---------------- guided demo ----------------
  const TOUR = [
    { title: "Real Gandhipuram roads, Indian mixed traffic", text: "Every dot is a simulated two-wheeler, car, auto, bus, truck, van or cycle on real OpenStreetMap roads. Seven junctions are watched, including the people waiting to cross.", go: () => { SCENARIOS.normal(); ctx.setMode("selfish"); ctx.showTab("people"); map.setView(GANDHIPURAM, 15); } },
    { title: "Today: everyone follows the same app", text: "Rush hour builds. Navigation apps send everyone down the same 'fastest' road, so it jams.", go: () => { ctx.setDemand(90); ctx.setMode("selfish"); } },
    { title: "Sangam coordinates", text: "Each driver now gets a personal route, lane and speed that fit their habits, so the roads share the load.", go: () => { ctx.setMode("coordinated"); ctx.showTab("people"); } },
    { title: "The community: people do what cameras can't", text: "When someone reports a pothole, the city asks only the 3 riders best placed to see it. When someone is stranded, everyone in their community is alerted and can message them; people nearby come to help. Team members' phones show up live in the Community tab.", go: () => communityStory() },
    { title: "Rain, and the forecast", text: "Light rain lowers speeds and road capacity. The forecast agent predicts each junction 5, 10 and 15 minutes ahead, and is scored against what really happens.", go: () => { setWeather("light"); ctx.showTab("forecast"); } },
    { title: "A broken-down bus", text: "A bus breaks down at Gandhipuram. The incident agent notices a road that is slow but not full and flags it for the operator to confirm.", go: () => { SCENARIOS.obstruction(); ctx.showTab("operator"); } },
    { title: "A flat tyre: a neighbour helps", text: "A car gets a flat tyre on a main road. Nearby community members are asked in plain words; one comes over and leads the driver to the nearest real tyre shop or mechanic. Drivers behind are told to move right.", go: () => { SCENARIOS.puncture(); ctx.showTab("community"); } },
    { title: "Six agents, one coordinator", text: "Monitoring, forecast, incidents, road safety, emergency and road context each report here. Old messages stop counting after 30 s.", go: () => ctx.showTab("agents") },
    { title: "Crash + crowd at the crossing: safety rules decide", text: "An ambulance needs Gandhipuram while 54 people are crossing and the road ahead is blocked. The rules never skip the crossing and never push traffic into a blocked road. Approve the decision in the Operator tab.", go: () => { sim.city.pedestrianSurge(gandhi().id); ctx.crash(GANDHIPURAM); ctx.showTab("operator"); } },
    { title: "What it adds up to", text: "Run the same rush hour and crash twice: with navigation apps, and with Sangam. Phones on the User view get the same crashes, rain and roadside requests live.", go: () => {}, action: "Compare both ways", act: () => ctx.compare() },
  ];
  let tourAt = -1;
  function showTour(i) {
    tourAt = i;
    const el = $("tour");
    if (i < 0 || i >= TOUR.length) { el.hidden = true; tourAt = -1; return; }
    const s = TOUR[i];
    s.go();
    el.hidden = false;
    el.innerHTML = `<div class="tour-step">Step ${i + 1} of ${TOUR.length}</div><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p>
      <div class="tour-row"><button data-tour="prev" ${i === 0 ? "disabled" : ""}>Back</button>
      ${s.action ? `<button data-tour="act" class="primary dark">${esc(s.action)}</button>` : ""}
      <button data-tour="next" class="primary dark">${i === TOUR.length - 1 ? "Finish" : "Next"}</button>
      <button data-tour="close" class="x" aria-label="Close the guided demo">×</button></div>`;
  }
  $("tour").addEventListener("click", (e) => {
    const a = e.target.dataset.tour;
    if (a === "next") showTour(tourAt + 1);
    if (a === "prev") showTour(tourAt - 1);
    if (a === "close") showTour(-1);
    if (a === "act") TOUR[tourAt].act();
  });
  $("tour-start").addEventListener("click", () => showTour(0));

  // ---------------- remote events from phones ----------------
  function onRemote(r) {
    if (r.kind === "weather" && WEATHER[r.value]) setWeather(r.value, true);
    else if (r.kind === "block") blockAt([r.lat, r.lon], r);
    else if (r.kind === "unblock") clearBlocks(true);
    else if (r.kind === "report" && REPORT_KINDS[r.value]) {
      const hit = graph.nearestEdgePoint([r.lat, r.lon]);
      if (hit) sim.reports.add(r.value, hit.edge.id, hit.d, "phone:" + r.client);
    } else if (r.kind === "vote") {
      const [kind, yes] = String(r.value).split(":");
      const rep = sim.reports.list.filter((x) => x.kind === kind).sort((a, b) => haversine(a.at, [r.lat, r.lon]) - haversine(b.at, [r.lat, r.lon]))[0];
      if (rep && haversine(rep.at, [r.lat, r.lon]) < 120) sim.reports.vote(rep.id, yes === "1", "phone:" + r.client);
    }
    else if (r.kind === "help" && PROBLEMS[r.value]) {
      const req = roadsideProblem(r.value, [r.lat, r.lon], r);
      if (req) sim.log("community", `${PROBLEMS[r.value].label} reported from a driver's phone on ${r.road || req.road}.`);
    }
  }

  // ---------------- map ----------------
  function drawMap() {
    const city = sim.city;
    for (const j of city.junctions) {
      const s = j.state; if (!s) continue;
      const cls = `jn ${LEVEL_CLS[s.level]}${s.crossing ? " crossing" : ""}${s.emergency ? " amb" : ""}`;
      let m = jMarkers.get(j.id);
      if (!m) {
        m = L.marker(j.at, { icon: L.divIcon({ className: "", html: `<div class="${cls}"></div>`, iconSize: [22, 22], iconAnchor: [11, 11] }), zIndexOffset: 700 })
          .bindTooltip("", { direction: "top" }).addTo(layer);
        m.on("click", (ev) => { L.DomEvent.stopPropagation(ev); selectedJ = j.id; $("forecast").dataset.key = ""; ctx.showTab("forecast"); });
        jMarkers.set(j.id, m);
      }
      if (m.cls !== cls) { m.setIcon(L.divIcon({ className: "", html: `<div class="${cls}">${s.crossing ? "🚶" : ""}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] })); m.cls = cls; }
      m.setTooltipContent(`<b>${esc(j.name)}</b><br>${pct(s.density)} full · ${s.queue} m queue · ${s.people} people waiting${s.crossing ? ", crossing now" : ""}`);
    }
    const seen = new Set();
    for (const b of sim.blocks) {
      seen.add(b.edge);
      if (!blockMarkers.has(b.edge)) blockMarkers.set(b.edge, L.marker(b.at, { icon: L.divIcon({ className: "", html: '<div class="cone">▲</div>', iconSize: [22, 22], iconAnchor: [11, 11] }), zIndexOffset: 800 }).bindTooltip(`${esc(b.what)} on ${esc(b.name)}`).addTo(layer));
    }
    for (const [id, m] of blockMarkers) if (!seen.has(id)) { layer.removeLayer(m); blockMarkers.delete(id); }
    const hs = new Set();
    for (const r of sim.community.active()) {
      const p = sim.community.helperPosition(r);
      if (!p) continue;
      hs.add(r.id);
      let m = helpMarkers.get(r.id);
      if (!m) { m = L.marker(p, { icon: L.divIcon({ className: "", html: '<div class="pin helper">♥</div>', iconSize: [20, 20], iconAnchor: [10, 10] }), zIndexOffset: 850 }).bindTooltip(`${esc(r.helper.name)}, community helper`).addTo(helpLayer); helpMarkers.set(r.id, m); }
      else m.setLatLng(p);
    }
    for (const [id, m] of helpMarkers) if (!hs.has(id)) { helpLayer.removeLayer(m); helpMarkers.delete(id); }
    const rs = new Set();
    for (const r of sim.reports.active()) {
      rs.add(r.id);
      const cls = `rpin rk-${r.kind} ${r.status}`;
      let m = reportMarkers.get(r.id);
      const icon = () => L.divIcon({ className: "", html: `<div class="${cls}">${REPORT_KINDS[r.kind].icon}</div>`, iconSize: [20, 20], iconAnchor: [10, 10] });
      if (!m) { m = L.marker(r.at, { icon: icon(), zIndexOffset: 820 }).bindTooltip("").addTo(layer); reportMarkers.set(r.id, m); }
      if (m.cls !== cls) { m.setIcon(icon()); m.cls = cls; }
      m.setTooltipContent(`${esc(REPORT_KINDS[r.kind].label)} on ${esc(r.road)} · ${r.yes} yes, ${r.no} no · ${r.status}`);
    }
    for (const [id, m] of reportMarkers) if (!rs.has(id)) { layer.removeLayer(m); reportMarkers.delete(id); }
  }

  // ---------------- panels ----------------
  const ago = (t) => { const s = Math.max(0, Math.round(sim.t - t)); return s < 60 ? `${s} s ago` : `${Math.floor(s / 60)} min ago`; };
  const setHtml = (id, html, key) => { const el = $(id); if (el.dataset.key === key) return; el.dataset.key = key; el.innerHTML = html; };

  function renderOperator() {
    const city = sim.city, d = city.decision;
    let html = "";
    if (d) {
      const r = d.readings;
      html += `<div class="decision ${d.status}">
        <div class="dhead"><b>Safety decision · ${esc(d.junction)}</b><span>${fmtClock(d.t).slice(0, -3)} · ${d.status === "pending" ? "waiting for you" : d.status}</span></div>
        <p class="dreadings">${pct(r.density)} full · ${r.queue} m queue · ${r.people} people${r.crossing ? " crossing" : " waiting"}${r.emergency ? " · ambulance coming" : ""}${r.downstream.length ? " · road ahead blocked" : ""}</p>
        ${d.conflicts.map((c) => `<div class="conflict ${c.severity.toLowerCase()}"><b>${esc(c.between.join(" vs "))}</b> ${esc(c.text)}</div>`).join("")}
        <div class="winner"><span>Recommended</span><b>${esc(d.winner.title)}</b><em>${esc(d.winner.effect)}</em></div>
        <p class="dwhy">${esc(d.why)}</p>
        ${d.status === "pending" ? `<div class="row"><button class="ok" data-dec-approve="${d.id}">Approve</button><button data-dec-reject="${d.id}">Reject</button></div>` : ""}
        <details><summary>Safety rules and rejected options</summary>
          <ul class="rules">${d.rules.map((x) => `<li class="${x.on ? "on" : ""}"><b>${x.id}</b> ${esc(x.name)}<span>${x.on ? "Applies" : "OK"}: ${esc(x.text)}</span></li>`).join("")}</ul>
          <ul class="rejected">${d.rejected.map((x) => `<li><b>${esc(x.title)}</b><span>${esc(x.why)}</span></li>`).join("")}</ul>
          ${d.stale.length ? `<p class="hint">No recent message from: ${d.stale.map((id) => AGENTS.find((a) => a.id === id).name).join(", ")}. Missing answers never count as a yes.</p>` : ""}
        </details>
      </div>`;
    } else html += `<p class="empty">No safety decisions yet. They appear when a junction fills up, a road ahead is blocked or an ambulance is coming.</p>`;
    setHtml("op-decision", html, d ? `${d.id}${d.status}` : "none");

    const incs = city.incidents.slice(0, 6);
    const ik = incs.map((i) => i.id + i.status).join();
    setHtml("op-incidents", incs.length ? incs.map((i) => `<li class="${i.status}">
        <div class="name">${esc(i.label)} · ${esc(i.name)}</div>
        <div class="meta">${esc(i.evidence)} · ${Math.round(i.confidence * 100)}% sure · ${i.status === "unverified" ? "not confirmed" : i.status === "false" ? "false alarm" : i.status}</div>
        <div class="row">${i.status === "unverified" ? `<button class="ok" data-inc-verify="${i.id}">Confirm</button><button data-inc-false="${i.id}">False alarm</button>` : ""}<button data-inc-zoom="${i.id}">Show on map</button></div></li>`).join("")
      : `<li class="done">Nothing unusual. A road that is slow without being full shows up here.</li>`, ik);

    const reps = sim.reports.list.slice(0, 8);
    const rpk = reps.map((r) => r.id + r.status + r.yes + r.no).join();
    const who = (b) => (b === "you" ? "a driver (this device)" : b.startsWith("phone") ? "a driver's phone" : "a driver");
    const statusText = { reported: "waiting for confirmation", confirmed: "confirmed", crew: "road crew working", fixed: "fixed", cleared: "drivers say it's gone", expired: "expired" };
    setHtml("op-reports", reps.length ? reps.map((r) => {
      const open = r.status === "reported" || r.status === "confirmed";
      const crewable = open && (r.kind === "pothole" || r.kind === "water" || r.kind === "blocked");
      return `<li class="${r.status}"><div class="name"><i class="rpin rk-${r.kind}">${REPORT_KINDS[r.kind].icon}</i>${esc(REPORT_KINDS[r.kind].label)} · ${esc(r.road)}</div>
        <div class="meta">Reported by ${who(r.by)} ${ago(r.t)} · <b class="yes">✓ ${r.yes}</b> <b class="no">✗ ${r.no}</b> · ${statusText[r.status]}</div>
        <div class="row">${crewable ? `<button class="ok" data-rp-crew="${r.id}">Send a road crew</button>` : ""}${open || r.status === "crew" ? `<button data-rp-fix="${r.id}">Mark fixed</button>` : ""}<button data-rp-zoom="${r.id}">Show on map</button></div></li>`;
    }).join("") : `<li class="done">No reports yet. Drivers report potholes, heavy traffic, blocked roads and waterlogging from the phone app; simulated drivers report what they pass too.</li>`, rpk + Math.floor(sim.t / 30));

    const reqs = sim.community.requests.slice(0, 4);
    const rk = reqs.map((r) => r.id + r.status + r.log.length).join();
    setHtml("op-community", reqs.length ? reqs.map((r) => `<li class="${r.status === "done" ? "done" : ""}">
        <div class="name">${esc(PROBLEMS[r.kind].label)} · ${esc(VEHICLE_TYPES[r.type].label)} on ${esc(r.road)}</div>
        <div class="meta">${r.shop ? `Nearest help: ${esc(r.shop.label)} (${esc(r.shop.what.toLowerCase())}), ${fmtDist(r.shop.dist)}` : ""}</div>
        <ol class="mini-log">${r.log.map((l) => `<li><time>${fmtClock(l.t).slice(0, -3)}</time>${esc(l.text)}</li>`).join("")}</ol></li>`).join("")
      : `<li class="done">No one needs roadside help. Try <strong>Flat tyre on a main road</strong>.</li>`, rk);

    const pending = (d && d.status === "pending" ? 1 : 0) + city.incidents.filter((i) => i.status === "unverified").length + sim.approvals.filter((a) => a.status === "pending").length
      + sim.reports.list.filter((r) => r.status === "confirmed" && r.kind === "pothole").length;
    const badge = $("op-badge"); badge.hidden = !pending; badge.textContent = pending;
  }

  function renderCommunity() {
    const R = sim.reports, C = sim.community;
    const asked = R.times.asked, waited = R.times.waited;
    const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
    const helped = C.requests.filter((r) => r.helper).length;
    const nearby = R.list.filter((r) => r.asked && r.asked.length).map((r) => r.nearby || 0);
    const avgNear = nearby.length ? Math.round(nearby.reduce((a, b) => a + b, 0) / nearby.length) : null;
    const live = ctx.people ? ctx.people() : { members: [], requests: [] };
    const nk = [live.members.length, live.requests.length, asked.length, helped].join();
    setHtml("cm-numbers", `
      <div><b>${live.members.length}</b><span>community members online on their phones</span></div>
      <div><b>${asked.length ? `${avg(asked)} s` : "–"}</b><span>to confirm a report by asking ${asked.length ? `(${asked.length} so far)` : "3 riders"}</span></div>
      <div><b>3${avgNear ? ` of ${avgNear}` : ""}</b><span>riders asked per report${avgNear ? " nearby" : ""}: nobody else is disturbed</span></div>
      <div><b>${helped}</b><span>stranded drivers helped by neighbours</span></div>`, nk);

    // ask the crowd
    const reps = R.list.filter((r) => r.asked && r.asked.length).slice(0, 5);
    const ak = reps.map((r) => r.id + r.status + r.asked.map((a) => String(a.answer)).join("")).join();
    const ans = (a) => a.answer === true ? `<b class="yes">✓ yes</b>` : a.answer === false ? `<b class="no">✗ no</b>` : a.answer === "gone" ? `<span class="hint">turned off</span>` : `<span class="hint">asked…</span>`;
    const st = (r) => r.status === "confirmed" || r.status === "crew" ? `confirmed in ${Math.round(r.confirmedT - r.t)} s` : r.status === "cleared" ? `false alarm, cleared in ${Math.round(r.closedT - r.t)} s` : r.status === "reported" ? "waiting for answers" : r.status;
    setHtml("cm-ask", reps.length ? reps.map((r) => `<li class="${r.status}">
        <div class="name"><i class="rpin rk-${r.kind}">${REPORT_KINDS[r.kind].icon}</i>${esc(REPORT_KINDS[r.kind].label)} · ${esc(r.road)} <em>${st(r)}</em></div>
        <ul class="asked">${r.asked.map((a) => `<li><span>${esc(a.name)}${a.me ? "" : ` · ${VEHICLE_TYPES[a.type].label.toLowerCase()}`}, ${a.dist} m away</span><span class="trust" title="How often their answers were right">right ${Math.round(a.trust * 100)}% of the time</span>${ans(a)}</li>`).join("")}</ul>
        <div class="row"><button data-rp-zoom="${r.id}">Show on map</button></div></li>`).join("")
      : `<li class="done">No reports yet. When a rider reports a pothole, a jam or flooding, the riders heading to that spot are asked here.</li>`, ak);

    // live from the team's phones
    const ago2 = (t) => { const s = Math.max(0, Math.round(Date.now() / 1000 - t)); return s < 60 ? `${s} s ago` : `${Math.floor(s / 60)} min ago`; };
    setHtml("cm-live", (live.requests.length ? live.requests.map((q) => `<li class="${q.status === "open" ? "sos" : "done"}">
        <div class="name">${q.status === "open" ? "🆘 " : "✓ "}${esc(q.fromName)} · ${esc(q.problemLabel)}${q.road ? ` on ${esc(q.road)}` : ""}</div>
        <div class="meta">${ago2(q.time)} · reached ${q.circleN} of their people + ${q.nearN} nearby · ${q.status === "open" ? `${q.coming.length ? `${q.coming.map(esc).join(", ")} coming` : "waiting for someone to come"}` : q.status === "resolved" ? "sorted" : "cancelled"}${q.msgs ? ` · ${q.msgs} messages` : ""}</div>${q.lat != null ? `<div class="row">${mapsLink(placeUrl(q.lat, q.lon), "Open in Google Maps")}</div>` : ""}</li>`).join("") : "")
      + (live.members.length ? live.members.map((m) => `<li><div class="name">👤 ${esc(m.name)}</div><div class="meta">${esc(m.status || "online")}${m.road ? ` · ${esc(m.road)}` : ""}${m.skills.length ? ` · ${m.skills.map((k) => esc(SKILL_LABELS[k] || k)).join(", ")}` : ""}${m.circle && m.circle.length ? ` · added ${m.circle.length} ${m.circle.length === 1 ? "person" : "people"}` : ""}</div></li>`).join("")
        : `<li class="done">No phones connected. Team members open the user app on their phones (same Wi-Fi) and enter their name.</li>`),
      JSON.stringify(live).length + "" + Math.floor(Date.now() / 5000));
    const reqs = C.requests.slice(0, 3);
    setHtml("cm-help", reqs.length ? reqs.map((r) => `<li class="${r.status === "done" ? "done" : ""}">
        <div class="name">${esc(PROBLEMS[r.kind].label)} · ${esc(VEHICLE_TYPES[r.type].label)} on ${esc(r.road)}</div>
        <div class="meta">${esc(r.log[r.log.length - 1].text)}</div></li>`).join("")
      : `<li class="done">No one needs roadside help right now.</li>`, reqs.map((r) => r.id + r.status + r.log.length).join());
    const badge = $("cm-badge");
    const liveN = live.requests.filter((q) => q.status === "open").length + R.list.filter((r) => r.status === "reported" && r.asked && r.asked.length).length + C.active().length;
    badge.hidden = !liveN; badge.textContent = liveN;
  }

  function renderAgents() {
    const city = sim.city;
    const key = city.messages.length ? city.messages[0].id + String(city.safetySilent) : "0";
    setHtml("agents", city.agents.map((a) => `<li class="${a.status}">
        <div class="aname"><i></i><b>${esc(a.name)}</b><span>${a.status === "silent" ? "not responding" : a.lastT >= 0 ? ago(a.lastT) : ""}</span></div>
        <div class="arole">${esc(a.role)}</div>
        <div class="alast">${esc(a.last || a.task)}</div>
        <div class="ameta">${a.count} messages${a.confidence != null ? ` · ${Math.round(a.confidence * 100)}% confident` : ""}</div></li>`).join(""), key + Math.floor(sim.t / 5));
    setHtml("agent-feed", city.messages.slice(0, 14).map((m) => `<li class="p-${m.priority.toLowerCase()} ${sim.t - m.t > 30 ? "old" : ""}"><time>${fmtClock(m.t).slice(0, -3)}</time><span><b>${esc(AGENTS.find((a) => a.id === m.from).name)}</b> ${esc(m.text)}</span></li>`).join(""), key);
  }

  function spark(j) {
    const hist = j.history.slice(-12);
    const f = j.forecast;
    if (!f || hist.length < 2) return "";
    const pts = hist.map((h) => h.d).concat(f.horizons.map((h) => h.density));
    const W = 320, H = 90, n = pts.length, past = hist.length;
    const x = (i) => 8 + (i / (n - 1)) * (W - 16), y = (v) => H - 10 - v * (H - 20);
    const line = (a, b) => pts.slice(a, b).map((v, k) => `${x(a + k).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    return `<svg viewBox="0 0 ${W} ${H}" class="spark" role="img" aria-label="Fullness over the last ${hist.length / 2} minutes and the forecast">
      <line x1="8" x2="${W - 8}" y1="${y(0.58)}" y2="${y(0.58)}" class="grid"/><text x="${W - 8}" y="${y(0.58) - 3}" text-anchor="end">heavy</text>
      <polyline points="${line(0, past)}" class="past"/><polyline points="${line(past - 1, n)}" class="fut"/>
      <text x="${x(past - 1)}" y="${H - 1}" text-anchor="middle">now</text><text x="${x(n - 1)}" y="${H - 1}" text-anchor="end">+15 min</text></svg>`;
  }

  function renderForecast() {
    const city = sim.city, acc = city.accuracy();
    const key = `${city.junctions[0].forecast?.t}|${selectedJ}|${city.junctions.map((j) => j.state && j.state.level).join()}`;
    const rows = city.junctions.map((j) => {
      const s = j.state, f = j.forecast;
      const chip = (lv, d) => `<span class="chip ${LEVEL_CLS[lv]}" title="${LEVELS[lv]}">${pct(d)}</span>`;
      return `<tr class="${j.id === selectedJ ? "sel" : ""}"><td><button class="jlink" data-junction="${j.id}">${esc(j.name)}</button></td>
        <td>${s ? chip(s.level, s.density) : "–"}</td>${f ? f.horizons.map((h) => `<td>${chip(h.level, h.density)}</td>`).join("") : "<td colspan=3 class=hint>after 30 s</td>"}</tr>`;
    }).join("");
    const j = city.junctions.find((x) => x.id === selectedJ) || city.junctions[0];
    const s = j.state, f = j.forecast;
    const detail = s ? `<div class="jdetail">
      <h3>${esc(j.name)} <small>${esc(j.roads)} · ${esc(j.zone)}</small></h3>
      ${spark(j)}
      <p class="jreads">${s.vehicles} vehicles near the junction: ${TYPE_KEYS.filter((k) => s.counts[k]).map((k) => `${s.counts[k]} ${VEHICLE_TYPES[k].plural.toLowerCase()}`).join(", ") || "none"}. ${s.people} people waiting to cross${s.crossing ? " (crossing now)" : ""}. Queue ${s.queue} m, average ${s.speedKmh} km/h.</p>
      ${f ? `<h3>Why the forecast says this</h3><ul class="parts">${f.parts.map((p) => `<li><span>${esc(p.name)}</span><span class="bar"><i style="width:${p.pct}%"></i></span><b>${p.up > 0 ? "↑" : p.up < 0 ? "↓" : "·"} ${p.pct}%</b></li>`).join("")}</ul>
        <p class="hint">Confidence: ${f.horizons.map((h) => `${h.mins} min ${Math.round(h.confidence * 100)}%`).join(", ")}.</p>` : ""}
    </div>` : "";
    const accHtml = acc.mae == null
      ? `<p class="hint">Accuracy appears once forecasts made 5 minutes ago can be checked against what happened (${acc.n} checked so far).</p>`
      : `<p class="acc">5-minute forecasts checked: <b>${acc.n}</b>. Average error <b>${Math.round(acc.mae * 100)} pts</b> of fullness${acc.naive != null ? ` (assuming "no change" would be off by ${Math.round(acc.naive * 100)} pts)` : ""}.</p>`;
    setHtml("forecast", `<table class="ftable"><thead><tr><th>Junction</th><th>Now</th><th>+5</th><th>+10</th><th>+15 min</th></tr></thead><tbody>${rows}</tbody></table>${accHtml}${detail}`, key + acc.n);
  }

  function render(force = false) {
    if (!sim || !sim.city) return;
    if (force) for (const id of ["op-decision", "op-incidents", "op-reports", "op-community", "agents", "agent-feed", "forecast", "cm-numbers", "cm-ask", "cm-live", "cm-help"]) $(id).dataset.key = "";
    renderOperator();
    renderCommunity();
    if (!$("tab-agents").hidden) renderAgents();
    if (!$("tab-forecast").hidden) renderForecast();
    const ac = sim.community.active().length;
    $("m-help").textContent = ac ? `${ac} on the road` : "None";
    $("m-weather").textContent = sim.weather.label;
  }

  return { attach, drawMap, render, onRemote, isPicking: () => !!picking };
}
