import { RoadGraph } from "./graph.js";
import { Simulation, GANDHIPURAM, VEHICLE_TYPES, TYPE_KEYS, fmtClock, fmtDuration, fmtMinutes } from "./sim.js";
import { runScenario, COMPARE_MINUTES, ACCIDENT_AT_S } from "./compare.js";
import { shareIncident, listenForIncidents } from "./sync.js";
import { initOps } from "./ops.js";
import { watchCommunity } from "./people.js";
import { LEVELS } from "./agents.js";
import { addBaseMap } from "./gmaps.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const [roads, places] = await Promise.all([
  fetch("data/roads.json").then((r) => r.json()),
  fetch("data/places.json").then((r) => r.json()).catch(() => []),
]);
const services = await fetch("data/services.json").then((r) => r.json()).catch(() => []);
const graph = new RoadGraph(roads);
// Only proper hospitals get ambulances (the data also has many small clinics).
// Major hospitals with emergency departments; the rest are small clinics.
const MAJOR_HOSPITALS = /K\.? ?G\.? Hospital|Kumaran Hospital|Kongunad Hospital|Ramakrishna Hospital|Medical College|Government Hospital|Ellen Multispeciality|Sathya Medical|Vijaya Hospitals/i;
const majors = places.filter((p) => p.kind === "hospital" && MAJOR_HOSPITALS.test(p.name) && !/blood bank/i.test(p.name));
const usablePlaces = places.filter((p) => p.kind === "police")
  .concat(majors.length >= 2 ? majors : places.filter((p) => p.kind === "hospital" && /hospital/i.test(p.name)));

// ---------------- map ----------------
const map = L.map("map", { preferCanvas: true, zoomControl: true }).setView(GANDHIPURAM, 15);
// Free, no key, no sign-up: Esri's dark map with softened labels so emergencies stand out. Google's map instead if js/config.js has a key.
addBaseMap(map, { dark: true, fallback: () => {
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19, maxNativeZoom: 16,
    attribution: "Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors · Roads: &copy; OpenStreetMap contributors",
  }).addTo(map);
  map.createPane("labels");
  map.getPane("labels").style.zIndex = 450;
  map.getPane("labels").style.pointerEvents = "none";
  map.getPane("labels").style.opacity = "0.45";
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19, maxNativeZoom: 16, pane: "labels",
  }).addTo(map);
} });
const canvas = L.canvas({ padding: 0.3 });
const trafficLayer = L.layerGroup().addTo(map);
const carLayer = L.layerGroup().addTo(map);
const placeLayer = L.layerGroup().addTo(map);
const emergencyLayer = L.layerGroup().addTo(map);

const pinIcon = (cls, html, size = 22) => L.divIcon({ className: "", html: `<div class="pin ${cls}" style="width:${size}px;height:${size}px">${html}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });

// ---------------- state ----------------
let sim, speed = 3, paused = false, selectedId = null, picking = false;
let lastCrashSpot = GANDHIPURAM;
const carMarkers = new Map();
const trafficLines = new Map();
let placeMarkers = [];
let volunteerMarkers = new Map();
let ambMarker = null, polMarker = null, crashMarker = null, ambRoute = null;
let mode = "selfish";

// Agents, forecasts, safety decisions, community help, weather, scenarios and the guided demo.
const setMode = (m) => {
  mode = m; sim.mode = m;
  sim.log("mode", m === "selfish" ? "Switched to navigation apps" : "Switched to Sangam coordination");
  updateModeUI();
};
const community = watchCommunity();
const ops = initOps({
  map, graph, services,
  people: community,
  showTab: (t) => showTab(t),
  crash: (at) => crash(at),
  setMode,
  setDemand: (d) => { $("demand").value = d; $("demand-out").textContent = d; sim.demand = d; },
  compare: () => $("compare").click(),
});

function newSim() {
  carLayer.clearLayers(); carMarkers.clear();
  trafficLayer.clearLayers(); trafficLines.clear();
  emergencyLayer.clearLayers(); ambMarker = polMarker = crashMarker = ambRoute = null;
  placeLayer.clearLayers(); volunteerMarkers.clear();
  sim = new Simulation(graph, usablePlaces, { mode, demand: +$("demand").value, autoApprove: $("auto-approve").checked });
  sim.onEvent = addLog;
  ops.attach(sim);
  selectedId = null;
  $("log").innerHTML = "";
  $("timeline").innerHTML = "";
  trend.length = 0;
  $("alerts").innerHTML = `<li class="none">Nothing yet. Alerts from the city appear here as they happen.</li>`;
  drawPlaces();
  updateModeUI();
}

function drawPlaces() {
  const em = sim.emergency;
  placeMarkers = [];
  for (const h of em.hospitals) {
    const m = L.marker([h.lat, h.lon], { icon: pinIcon("hospital", "H", 16), title: h.name, keyboard: false }).bindTooltip(h.name);
    m.place = h; placeMarkers.push(m); placeLayer.addLayer(m);
  }
  for (const p of em.police) {
    const m = L.marker([p.lat, p.lon], { icon: pinIcon("police", "P", 20), title: p.name, keyboard: false }).bindTooltip(p.name);
    m.place = p; placeMarkers.push(m); placeLayer.addLayer(m);
  }
  for (const v of em.volunteers) {
    const m = L.marker(em.volunteerPosition(v), { icon: volunteerIcon(v), keyboard: false }).bindTooltip(() => volunteerTip(v));
    volunteerMarkers.set(v.id, { m, state: null });
    placeLayer.addLayer(m);
  }
}

const volunteerIcon = (v) => pinIcon(`volunteer ${v.trained ? "trained" : ""} ${!v.available || v.state === "declined" ? "off" : ""} ${v.state === "asked" ? "asked" : ""}`, "", 14);
const volunteerTip = (v) => `${v.name}, volunteer${v.trained ? ", trained in first aid" : ""}. ${v.available ? stateLabel[v.state] || "Available" : "Not available right now"}`;
const stateLabel = { idle: "Available", asked: "Request sent", declined: "Declined", enroute: "On the way", onScene: "On scene", standby: "On standby", unavailable: "Not available right now" };

// ---------------- traffic drawing ----------------
const MAJOR = new Set(["trunk", "primary", "secondary", "tertiary"]);
function colorFor(e, r) {
  if (r >= 0.8) return "#c3122f";
  if (r >= 0.5) return "#f08c00";
  if (MAJOR.has(e.type)) return "#2e9d57";
  return null;
}
function drawTraffic() {
  for (const e of graph.edges) {
    const r = sim.ratio[e.id];
    const c = colorFor(e, r);
    let line = trafficLines.get(e.id);
    if (!c) {
      if (line) { trafficLayer.removeLayer(line); trafficLines.delete(e.id); }
      continue;
    }
    // draw each direction slightly to its own (left-hand) side
    const pts = e.oneway ? e.geom : offsetGeom(e, 3);
    if (!line) {
      line = L.polyline(pts, { renderer: canvas, color: c, weight: MAJOR.has(e.type) ? 4 : 3, opacity: 0.85, interactive: false });
      line.c = c;
      trafficLayer.addLayer(line);
      trafficLines.set(e.id, line);
    } else if (line.c !== c) {
      line.setStyle({ color: c });
      line.c = c;
    }
  }
}
const offsetCache = new Map();
function offsetGeom(e, m) {
  if (offsetCache.has(e.id)) return offsetCache.get(e.id);
  const pts = e.cum.map((d) => graph.pointAt(e, Math.min(d, e.len - 0.01), m));
  offsetCache.set(e.id, pts);
  return pts;
}

const TYPE_STYLE = {
  two: { fillColor: "#fff", color: "#1b2430", radius: 2.8 },
  car: { fillColor: "#fff", color: "#1b2430", radius: 4.2 },
  auto: { fillColor: "#f2c200", color: "#1b2430", radius: 3.8 },
  bus: { fillColor: "#2b6cb0", color: "#fff", radius: 6.5 },
  truck: { fillColor: "#8a5a2b", color: "#fff", radius: 6 },
  van: { fillColor: "#7b8794", color: "#fff", radius: 4.8 },
  cycle: { fillColor: "#2e9d57", color: "#1b2430", radius: 2.4 },
};
let askedNow = new Set(); // vehicles the city is asking about a report right now
function carStyle(v, emActive = false) {
  const base = TYPE_STYLE[v.type || "car"];
  if (v.alert) return { ...base, fillColor: "#ff6b00", color: "#1b2430", fillOpacity: 1, opacity: 1 };
  if (askedNow.has(v.id)) return { ...base, fillColor: "#fff", color: "#c2185b", weight: 4, radius: base.radius + 2, fillOpacity: 1, opacity: 1 };
  if (v.followed && v.suggestion && v.suggestion.kind !== "keep") return { ...base, color: "#0f6b4f", weight: 2.5, fillOpacity: emActive ? 0.55 : 1, opacity: emActive ? 0.55 : 1 };
  if (emActive && v.id !== selectedId) return { ...base, weight: 1, fillOpacity: 0.28, opacity: 0.3 };
  return { ...base, weight: 1.5, fillOpacity: 1, opacity: 1 };
}

function drawCars() {
  const seen = new Set();
  const emActive = !!(sim.emergency && sim.emergency.incident && !sim.emergency.incident.closed);
  askedNow = new Set();
  if (sim.reports) for (const r of sim.reports.list) if (r.status === "reported" && r.asked) for (const a of r.asked) if (a.answer == null) askedNow.add(a.vid);
  for (const v of sim.vehicles) {
    const p = sim.vehiclePosition(v);
    if (!p) continue;
    seen.add(v.id);
    let m = carMarkers.get(v.id);
    const st = carStyle(v, emActive);
    const key = `${st.fillColor}|${st.color}|${st.fillOpacity}|${v.id === selectedId}`;
    if (!m) {
      m = L.circleMarker(p, { renderer: canvas, weight: 1.5, fillOpacity: 1, ...st });
      m.bindTooltip(VEHICLE_TYPES[v.type || "car"].label);
      m.on("click", (ev) => { L.DomEvent.stopPropagation(ev); selectedId = v.id; showTab("people"); renderPeople(); });
      m.key = key;
      carLayer.addLayer(m);
      carMarkers.set(v.id, m);
    } else {
      m.setLatLng(p);
      if (m.key !== key) {
        m.setStyle({ ...st, weight: v.id === selectedId ? 4 : st.weight || 1.5, color: v.id === selectedId ? "#1f4fa8" : st.color, fillOpacity: v.id === selectedId ? 1 : st.fillOpacity, opacity: v.id === selectedId ? 1 : st.opacity });
        if (st.radius) m.setRadius(st.radius);
        m.key = key;
      }
    }
  }
  for (const [id, m] of carMarkers) if (!seen.has(id)) { carLayer.removeLayer(m); carMarkers.delete(id); }
}

function drawEmergency() {
  const em = sim.emergency, inc = em.incident;
  if (!inc) return;
  if (!crashMarker) {
    crashMarker = L.marker(inc.at, { icon: L.divIcon({ className: "", html: '<div class="crash">!</div>', iconSize: [26, 26], iconAnchor: [13, 13] }), zIndexOffset: 900 })
      .bindTooltip(`Crash on ${esc(inc.road)}`).addTo(emergencyLayer);
  }
  if (inc.ambulance) {
    const amb = inc.ambulance;
    const p = em.position(amb);
    if (!ambMarker) ambMarker = L.marker(p, { icon: pinIcon("ambulance", "✚", 26), zIndexOffset: 1000 }).bindTooltip("Ambulance").addTo(emergencyLayer);
    else ambMarker.setLatLng(p);
    const pathKey = amb.state + amb.path.length;
    if (amb.path.length && (!ambRoute || ambRoute.key !== pathKey)) {
      if (ambRoute) emergencyLayer.removeLayer(ambRoute);
      const pts = amb.path.flatMap((id) => graph.edges[id].geom);
      ambRoute = L.polyline(pts, { color: "#ff3b4e", weight: 6, opacity: 0.85, dashArray: "10 8", interactive: false }).addTo(emergencyLayer);
      ambRoute.key = pathKey;
    }
    if (amb.state === "atHospital" && ambRoute) { emergencyLayer.removeLayer(ambRoute); ambRoute = null; }
    const pp = em.position(inc.police);
    if (!polMarker) polMarker = L.marker(pp, { icon: pinIcon("policecar", "P", 22), zIndexOffset: 950 }).bindTooltip("Police").addTo(emergencyLayer);
    else polMarker.setLatLng(pp);
  }
  for (const v of em.volunteers) {
    const vm = volunteerMarkers.get(v.id);
    vm.m.setLatLng(em.volunteerPosition(v));
    if (vm.state !== v.state) { vm.m.setIcon(volunteerIcon(v)); vm.state = v.state; }
  }
  for (const m of placeMarkers) {
    const active = inc.hospitalUnit && inc.hospitalUnit.place === m.place;
    if (active !== !!m.active) { m.active = active; m.setIcon(pinIcon(`hospital ${active ? "active" : ""}`, "H", active ? 26 : 16)); }
  }
}

// ---------------- panels ----------------
function plate(cls, who, role, msg, why, extra = "") {
  return `<div class="plate ${cls}"><div class="who"><b>${esc(role)}</b><span>${esc(who)}</span></div><div class="msg">${esc(msg)}</div><div class="why">${esc(why)}</div>${extra}</div>`;
}

function renderPeople() {
  const sel = sim.vehicles.find((v) => v.id === selectedId && v.state !== "done");
  let html = "";
  if (sel) {
    const d = sel.driver;
    const s = sel.suggestion;
    const adv = sim.advise(sel);
    const advice = adv ? `<div class="advice">
      <div><b>Speed:</b> ${esc(adv.speed.text)}. ${esc(adv.speed.why)}</div>
      ${adv.lane ? `<div><b>Lane:</b> ${esc(adv.lane.text)}. ${esc(adv.lane.why)}</div>` : ""}
    </div>` : "";
    const vlabel = VEHICLE_TYPES[sel.type || "car"].label;
    const profile = advice + `<div class="profile">
      <div><span>Sangam's estimate: follows advice</span><b>${Math.round(sim.estCompliance(d) * 100)}%</b></div>
      <div><span>Sangam's estimate: accepts up to</span><b>+${fmtDuration(d.est.tol)}</b></div>
      <div class="truth"><span>Actual (hidden from Sangam)</span><span>${Math.round(d.compliance * 100)}% · +${fmtDuration(d.tolerance)}</span></div>
      <div class="truth"><span>Status</span><span>${sel.followed == null ? (sel.state === "planning" ? "Deciding" : "Using a navigation app") : sel.followed ? "Following the advice" : "Ignored the advice"}</span></div>
    </div>`;
    if (sel.alert) html += plate("alert", `${vlabel} #${d.id}`, "Selected driver", sel.alert.text, sel.alert.why, profile);
    else if (s) html += plate("", `${vlabel} #${d.id}`, "Selected driver", s.text, s.reason, profile);
    else html += plate("plain", `${vlabel} #${d.id}`, "Selected driver", "No personal advice", "With navigation apps, everyone gets the same fastest route, whatever everyone else is doing.", profile);
  } else {
    html += `<p class="empty">Click any car on the map to see the advice that driver got, and why.</p>`;
  }
  $("selected").innerHTML = html;

  const em = sim.emergency, inc = em.incident;
  let cards = "";
  if (inc && inc.detected) {
    const views = em.views;
    const order = [
      ["driver_clear", "alert"], ["driver_hold", "alert"], ["driver_behind", "alert"],
      ["ambulance", "emergency"], ["hospital", "emergency"], ["police", "service"], ["volunteer", ""],
    ];
    cards += `<h3>The same crash, as each person sees it</h3>`;
    for (const [k, cls] of order) {
      const v = views[k];
      if (!v) continue;
      cards += plate(`${cls} ${v.stale ? "stale" : ""}`, v.who, v.role, v.text, v.why);
    }
    if (sim.mode === "selfish") {
      cards += `<p class="empty">Drivers get no warning in this mode. Switch to <strong>Coordinated by Sangam</strong> to see lane-clearing alerts and volunteers.</p>`;
    }
  } else if (inc) {
    cards += `<p class="empty">Crash on <strong>${esc(inc.road)}</strong>. ${sim.mode === "selfish" ? "Nobody knows yet. Waiting for a bystander to call the emergency line." : "Detecting…"}</p>`;
  } else {
    cards += `<p class="empty">No emergency right now. Press <strong>Crash at Gandhipuram</strong> to see how each person gets a different instruction.</p>`;
  }
  $("role-cards").innerHTML = cards;
}

function renderStats() {
  const m = sim.metrics();
  $("clock").textContent = fmtClock(sim.t);
  $("m-onroad").textContent = m.onRoad;
  $("m-trip").textContent = m.avgTrip ? fmtMinutes(m.avgTrip) : "–";
  $("m-jam").textContent = m.jammed;
  $("m-worst").textContent = m.worst && m.worst.ratio > 0.5 ? `${m.worst.name} (${Math.round(Math.min(m.worst.ratio, 1.5) * 100)}%)` : "None";
  $("m-follow").textContent = m.followRate == null ? "–" : `${Math.round(m.followRate * 100)}%`;
  $("m-model").textContent = m.modelError == null ? "–" : `${Math.round(m.modelError * 100)} pts`;
  $("m-approvals").textContent = m.pendingApprovals;
  const maxT = Math.max(1, ...TYPE_KEYS.map((k) => m.byType[k]));
  $("m-types").innerHTML = TYPE_KEYS.map((k) => `<li><span>${VEHICLE_TYPES[k].plural}</span><span class="bar"><i style="width:${(m.byType[k] / maxT) * 100}%"></i></span><b>${m.byType[k]}</b></li>`).join("");
  $("m-worst-types").textContent = m.worst && m.worst.ratio > 0.5 && m.worst.byType
    ? `On ${m.worst.name}: ` + TYPE_KEYS.filter((k) => m.worst.byType[k]).map((k) => `${m.worst.byType[k]} ${VEHICLE_TYPES[k].plural.toLowerCase()}`).join(", ")
    : "No road is busy";
  renderDashboard(m);
}

// ---------------- dashboard: KPI extras, congestion trend, junction load ----------------
const trend = []; // { t, jam, mode } every 10 simulated seconds
const TREND_EVERY = 10, TREND_KEEP = 90; // 15 minutes
const JAM_LEVELS = [[5, "good", "Flowing"], [15, "warning", "Busy"], [30, "serious", "Congested"], [Infinity, "critical", "Gridlock"]];
const JN_STATUS = ["good", "warning", "serious", "critical"];
let trendHover = null;

function renderDashboard(m) {
  $("k-demand").textContent = `${sim.demand} trips starting per minute`;
  $("k-trips").textContent = `${m.trips} trips finished`;
  const [, cls, label] = JAM_LEVELS.find(([max]) => m.jammed <= max);
  const tag = $("k-jam-status");
  tag.className = `status-tag ${cls}`; tag.textContent = label;
  $("k-mode").textContent = mode === "selfish" ? "Navigation apps: no advice given" : `${sim.stats.followed} followed, ${sim.stats.declined} declined`;
  $("k-online").textContent = community().members.length;
  const chip = $("run-chip");
  chip.classList.toggle("paused", paused);
  chip.lastChild.textContent = paused ? "Paused" : `Running ${speed}×`;

  if (!trend.length || sim.t - trend[trend.length - 1].t >= TREND_EVERY) {
    trend.push({ t: sim.t, jam: m.jammed, mode });
    if (trend.length > TREND_KEEP) trend.shift();
    drawTrend();
  }
  drawJunctionLoad();
}

function drawTrend() {
  const el = $("trend");
  const W = 520, H = 300, L0 = 34, R0 = 10, T0 = 14, B0 = 24;
  if (trend.length < 2) { el.innerHTML = `<p class="hint">The trend starts after 20 simulated seconds.</p>`; return; }
  const t0 = trend[0].t, t1 = trend[trend.length - 1].t;
  const max = Math.max(10, ...trend.map((p) => p.jam));
  const top = Math.ceil(max / 10) * 10;
  const x = (t) => L0 + ((t - t0) / Math.max(1, t1 - t0)) * (W - L0 - R0);
  const y = (v) => T0 + (1 - v / top) * (H - T0 - B0);
  // shaded spans where Sangam was coordinating
  let bands = "";
  for (let i = 0; i < trend.length; i++) {
    if (trend[i].mode !== "coordinated") continue;
    let j = i; while (j + 1 < trend.length && trend[j + 1].mode === "coordinated") j++;
    const xa = x(trend[Math.max(0, i - 1)].t), xb = x(trend[j].t);
    bands += `<rect x="${xa.toFixed(1)}" y="${T0}" width="${Math.max(2, xb - xa).toFixed(1)}" height="${H - T0 - B0}" class="band"/>`;
    if (xb - xa > 90) bands += `<text x="${(xa + 6).toFixed(1)}" y="${T0 + 12}" class="band-label">Sangam coordinating</text>`;
    i = j;
  }
  const grid = [0, top / 2, top].map((v) => `<line x1="${L0}" x2="${W - R0}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L0 - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("");
  const pts = trend.map((p) => `${x(p.t).toFixed(1)},${y(p.jam).toFixed(1)}`).join(" ");
  const last = trend[trend.length - 1];
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Jammed road segments over the last ${Math.round((t1 - t0) / 60)} minutes, now ${last.jam}">
    ${bands}${grid}
    <text x="${L0}" y="${H - 6}">${fmtClock(t0).slice(0, -3)}</text><text x="${W - R0}" y="${H - 6}" text-anchor="end">${fmtClock(t1).slice(0, -3)}</text>
    <polyline points="${pts}" class="line"/>
    <circle cx="${x(last.t)}" cy="${y(last.jam)}" r="4" class="end"/>
    <g class="hover" visibility="hidden"><line class="cross" y1="${T0}" y2="${H - B0}"/><circle r="4.5" class="end"/></g>
    <rect x="${L0}" y="${T0}" width="${W - L0 - R0}" height="${H - T0 - B0}" class="hit"/>
  </svg><div class="tip" hidden></div>`;
  trendHover = { x, y, W };
  const svg = el.querySelector("svg"), g = el.querySelector(".hover"), tip = el.querySelector(".tip");
  svg.addEventListener("mousemove", (ev) => {
    const r = svg.getBoundingClientRect();
    const mx = ((ev.clientX - r.left) / r.width) * W;
    let best = trend[0];
    for (const p of trend) if (Math.abs(x(p.t) - mx) < Math.abs(x(best.t) - mx)) best = p;
    const px = x(best.t), py = y(best.jam);
    g.setAttribute("visibility", "visible");
    g.querySelector("line").setAttribute("x1", px); g.querySelector("line").setAttribute("x2", px);
    g.querySelector("circle").setAttribute("cx", px); g.querySelector("circle").setAttribute("cy", py);
    tip.hidden = false;
    tip.innerHTML = `<b>${best.jam}</b> jammed segments<br><span>${fmtClock(best.t).slice(0, -3)} · ${best.mode === "coordinated" ? "Sangam coordinating" : "navigation apps"}</span>`;
    const left = (px / W) * r.width;
    tip.style.left = `${Math.min(r.width - 150, Math.max(0, left - 70))}px`;
    tip.style.top = `${(py / H) * r.height - 58}px`;
  });
  svg.addEventListener("mouseleave", () => { g.setAttribute("visibility", "hidden"); tip.hidden = true; });
}

function drawJunctionLoad() {
  const js = sim.city ? sim.city.junctions.filter((j) => j.state) : [];
  const key = js.map((j) => Math.round(j.state.density * 100) + ":" + j.state.level + ":" + j.state.queue).join();
  if ($("jload").dataset.key === key) return;
  $("jload").dataset.key = key;
  $("jload").innerHTML = js.length ? js.slice().sort((a, b) => b.state.density - a.state.density).map((j) => {
    const s = j.state, p = Math.round(Math.min(1, s.density) * 100);
    return `<li><div class="jl-top"><span class="jl-name">${esc(j.name)}</span><span class="status-tag ${JN_STATUS[s.level]}">${LEVELS[s.level]}</span></div>
      <div class="jl-bar"><i class="${JN_STATUS[s.level]}" style="width:${Math.max(2, p)}%"></i></div>
      <div class="jl-meta"><span>${p}% full</span><span>${s.queue} m queue · ${s.people} waiting to cross${s.crossing ? " (crossing)" : ""}</span></div></li>`;
  }).join("") : `<li class="none">Junction readings start in a few seconds.</li>`;
}

function renderTimeline() {
  const inc = sim.emergency.incident;
  const gh = $("golden-hour");
  if (!inc) {
    $("timeline-empty").hidden = false;
    if (gh) gh.hidden = true;
    return;
  }
  if (gh) {
    gh.hidden = false;
    const elapsed = Math.max(0, (inc.hospitalArrive != null ? inc.hospitalArrive : sim.t) - inc.t0);
    const trauma = sim.mode === "coordinated" ? "Trauma Bay Pre-Alerted" : "No Hospital Pre-Alert";
    const firstAid = inc.firstAid != null ? `First-aid: ${mmss(inc.firstAid - inc.t0)}` : "First-aid: en route";
    const amb = inc.ambulanceArrive != null ? `Ambulance: ${mmss(inc.ambulanceArrive - inc.t0)}` : "Ambulance: en route";
    const hosp = inc.hospitalArrive != null ? ` · Hospital: ${mmss(inc.hospitalArrive - inc.t0)}` : "";
    gh.innerHTML = `<strong>Golden Hour:</strong> ${mmss(elapsed)} / 60:00 · <strong>${trauma}</strong> · ${firstAid} · ${amb}${hosp}`;
  }
  const rows = [`<li><time>0:00</time><span>Crash on ${esc(inc.road)}</span></li>`]
    .concat(inc.timeline.map((x) => `<li><time>${mmss(x.t - inc.t0)}</time><span>${esc(x.text)}</span></li>`));
  const html = rows.join("");
  $("timeline-empty").hidden = true;
  if ($("timeline").dataset.n !== String(rows.length)) { $("timeline").innerHTML = html; $("timeline").dataset.n = rows.length; }
}
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function renderApprovals() {
  const list = sim.approvals.slice().reverse();
  const key = list.map((a) => a.id + a.status + a.trips).join();
  if ($("approvals").dataset.key === key) return;
  $("approvals").dataset.key = key;
  if (!list.length) {
    $("approvals").innerHTML = `<li class="done">No requests yet. ${sim.mode === "selfish" ? "Switch to Coordinated by Sangam to see them." : "They appear when a residential street would relieve a busy road."}</li>`;
    return;
  }
  $("approvals").innerHTML = list.map((a) => `
    <li class="${a.status === "pending" ? "" : "done"}">
      <div class="name">${esc(a.label)}</div>
      <div class="meta">${a.trips} trip${a.trips > 1 ? "s" : ""} would save up to ${fmtDuration(a.saving)} each · ${a.status === "pending" ? "waiting for you" : a.status}</div>
      ${a.status === "pending" ? `<div class="row"><button class="ok" data-approve="${a.id}">Allow some traffic</button><button data-deny="${a.id}">Keep it protected</button></div>` : ""}
    </li>`).join("");
}

function addLog(ev) {
  const li = document.createElement("li");
  li.className = ev.kind;
  li.innerHTML = `<time>${fmtClock(ev.t).slice(0, -3)}</time><span>${esc(ev.text)}</span>`;
  $("log").prepend(li);
  while ($("log").children.length > 150) $("log").lastChild.remove();
  if (ev.kind === "mode") return;
  const al = $("alerts");
  if (al.querySelector(".none")) al.innerHTML = "";
  const a = document.createElement("li");
  a.className = `al-${ev.kind}`;
  a.innerHTML = `<i aria-hidden="true"></i><span>${esc(ev.text)}</span><time>${fmtClock(ev.t).slice(0, -3)}</time>`;
  al.prepend(a);
  while (al.children.length > 7) al.lastChild.remove();
}

function updateModeUI() {
  document.querySelectorAll(".mode button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === mode)));
  $("mode-hint").textContent = mode === "selfish"
    ? 'Every driver follows the same app, so everyone gets sent to the same "fastest" road.'
    : "Each driver gets a personal suggestion that fits their habits, planned so the roads share the load.";
}

function showTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) => {
    b.setAttribute("aria-selected", String(b.dataset.tab === name));
    if (b.dataset.tab === name) $("page-title").textContent = b.firstElementChild ? b.childNodes[1].textContent.trim() : b.textContent.trim();
  });
  for (const t of ["people", "community", "operator", "agents", "forecast", "log"]) $("tab-" + t).hidden = t !== name;
  if (ops) ops.render(true);
}

// ---------------- controls ----------------
document.querySelectorAll(".mode button").forEach((b) => b.addEventListener("click", () => {
  mode = b.dataset.mode;
  sim.mode = mode;
  sim.log("mode", mode === "selfish" ? "Switched to navigation apps" : "Switched to Sangam coordination");
  updateModeUI();
}));
document.querySelectorAll(".speed button[data-speed]").forEach((b) => b.addEventListener("click", () => {
  speed = +b.dataset.speed;
  paused = false;
  $("pause").textContent = "❚❚";
  document.querySelectorAll(".speed button[data-speed]").forEach((x) => x.classList.toggle("on", x === b));
}));
$("pause").addEventListener("click", () => { paused = !paused; $("pause").textContent = paused ? "▶" : "❚❚"; $("pause").setAttribute("aria-label", paused ? "Resume" : "Pause"); });
$("demand").addEventListener("input", (e) => { $("demand-out").textContent = e.target.value; sim.demand = +e.target.value; });
$("auto-approve").addEventListener("change", (e) => { sim.autoApprove = e.target.checked; });
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
$("approvals").addEventListener("click", (e) => {
  const a = e.target.dataset.approve, d = e.target.dataset.deny;
  if (a) sim.decideApproval(+a, true);
  if (d) sim.decideApproval(+d, false);
  renderApprovals();
});

function crash(latlng, remote = null) {
  const inc = sim.emergency.incident;
  if (inc && !inc.closed) {
    sim.log("emergency", remote
      ? `Another crash was reported on ${remote.road || "a nearby road"}, but an emergency is already in progress.`
      : "An emergency is already in progress. Restart to try another.");
    return;
  }
  if (inc) { emergencyLayer.clearLayers(); ambMarker = polMarker = crashMarker = ambRoute = null; }
  lastCrashSpot = latlng;
  const created = sim.emergency.trigger(latlng, "Serious");
  if (created && !remote) shareIncident(created.at, created.road, "authorities");
  if (created && remote) sim.log("emergency", remote.source === "user" ? "Crash reported from a driver's phone" : "Crash shared by another control room");
  $("timeline").dataset.n = "";
  showTab("people");
}
listenForIncidents((r) => (!r.kind || r.kind === "crash" ? crash([r.lat, r.lon], r) : ops.onRemote(r)));
$("crash-here").addEventListener("click", () => crash(GANDHIPURAM));
const setPicking = (on) => { picking = on; $("pick-banner").hidden = !on; $("map").classList.toggle("picking", on); };
$("crash-pick").addEventListener("click", () => setPicking(true));
$("pick-cancel").addEventListener("click", () => setPicking(false));
map.on("click", (e) => {
  if (picking) { setPicking(false); crash([e.latlng.lat, e.latlng.lng]); return; }
  if (ops.isPicking()) return;
  selectedId = null;
});
$("reset").addEventListener("click", newSim);

// ---------------- comparison ----------------
$("compare").addEventListener("click", async () => {
  paused = true;
  $("pause").textContent = "▶";
  $("report").hidden = false;
  $("report-close").disabled = true;
  $("report-sub").textContent = `Simulating ${COMPARE_MINUTES} minutes of rush hour (${sim.demand} trips starting per minute), with a crash at minute ${ACCIDENT_AT_S / 60}. Same drivers, same trips, same crash.`;
  $("report-body").innerHTML = `<div class="progress"><i id="prog"></i></div><p class="hint" id="prog-label">Running with navigation apps…</p>`;
  const opts = { demand: sim.demand, accidentLatLng: lastCrashSpot };
  const a = await runScenario(graph, usablePlaces, { ...opts, mode: "selfish", onProgress: (p) => { $("prog").style.width = `${p * 50}%`; } });
  $("prog-label").textContent = "Running with Sangam coordination…";
  const b = await runScenario(graph, usablePlaces, { ...opts, mode: "coordinated", onProgress: (p) => { $("prog").style.width = `${50 + p * 50}%`; } });
  showReport(a, b);
  $("report-close").disabled = false;
});
$("report-close").addEventListener("click", () => { $("report").hidden = true; paused = false; $("pause").textContent = "❚❚"; });

function showReport(a, b) {
  const row = (label, x, y, fmt, lowerIsBetter = true) => {
    let cls = "", diff = "";
    if (x != null && y != null && Math.abs(x - y) > 1e-9) {
      const better = lowerIsBetter ? y < x : y > x;
      cls = better ? "better" : "worse";
      diff = `${better ? "" : "+"}${fmt(Math.abs(y - x))} ${better ? (lowerIsBetter ? "less" : "more") : (lowerIsBetter ? "more" : "less")}`;
    }
    return `<tr><td>${label}</td><td class="num">${x == null ? "–" : fmt(x)}</td><td class="num">${y == null ? "–" : fmt(y)}</td><td class="${cls}">${diff}</td></tr>`;
  };
  const dur = (s) => fmtDuration(s);
  const n1 = (x) => x.toFixed(1);
  const pct = (x) => `${Math.round(x * 100)}%`;
  const saved = a.ambulanceOnScene != null && b.ambulanceOnScene != null ? a.ambulanceOnScene - b.ambulanceOnScene : null;
  const aidSaved = a.firstAid != null && b.firstAid != null ? a.firstAid - b.firstAid : null;
  $("report-body").innerHTML = `
    <table>
      <thead><tr><th></th><th>Navigation apps</th><th>Sangam</th><th></th></tr></thead>
      <tbody>
        ${row("Ambulance reaches the crash", a.ambulanceOnScene, b.ambulanceOnScene, dur)}
        ${row("First aid starts", a.firstAid, b.firstAid, dur)}
        ${row("Patient reaches hospital", a.patientAtHospital, b.patientAtHospital, dur)}
        ${row("Average trip time", a.avgTrip, b.avgTrip, dur)}
        ${row("Average delay per trip", a.avgDelay, b.avgDelay, dur)}
        ${row("Jammed road segments (average)", a.jammedAvg, b.jammedAvg, n1)}
        <tr><td>Drivers warned to make way</td><td class="num">0</td><td class="num">${b.driversAlerted}</td><td class="hint">${TYPE_KEYS.filter((k) => b.alertedByType[k]).map((k) => `${b.alertedByType[k]} ${VEHICLE_TYPES[k].plural.toLowerCase()}`).join(", ")}</td></tr>
        <tr><td>Drivers who followed advice</td><td class="num">–</td><td class="num">${b.followRate == null ? "–" : pct(b.followRate)}</td><td></td></tr>
      </tbody>
    </table>
    ${saved != null && saved > 0 ? `<p class="headline">The ambulance arrived ${fmtDuration(saved)} sooner${aidSaved > 0 ? `, and first aid started ${fmtDuration(aidSaved)} earlier` : ""}.</p>` : ""}
    <p class="hint">Times for the emergency are counted from the moment of the crash. Without Sangam, the simulation assumes a bystander calls after 2 minutes and the call takes another minute to relay. Trip times include trips still on the road at the end. These are simulated results on real Gandhipuram roads, not field measurements.</p>`;
}

// ---------------- loop ----------------
newSim();
window.debugSim = () => sim;
$("loading").hidden = true;
let last = performance.now(), acc = 0, lastPanel = 0, lastTraffic = 0;
function frame(now) {
  const real = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!paused) {
    acc += real * speed;
    let steps = 0;
    while (acc >= 0.5 && steps < 40) { sim.step(0.5); acc -= 0.5; steps++; }
    if (steps >= 40) acc = 0;
  }
  try {
    drawCars();
    drawEmergency();
    if (now - lastTraffic > 800) { drawTraffic(); lastTraffic = now; }
    if (now - lastPanel > 400) { renderStats(); renderPeople(); renderTimeline(); renderApprovals(); ops.drawMap(); ops.render(); lastPanel = now; }
  } catch (err) {
    console.error(err.stack);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
