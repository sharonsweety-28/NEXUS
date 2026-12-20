// The user app: one driver's phone. Same simulation underneath, but the screen shows only
// what this person needs to do next.
import { RoadGraph, haversine } from "./graph.js";
import { Simulation, VEHICLE_TYPES, TYPE_KEYS, fmtClock, fmtDuration, fmtMinutes } from "./sim.js";
import { shareIncident, listenForIncidents } from "./sync.js";
import { CityAgents, JUNCTIONS } from "./agents.js";
import { Community, PROBLEMS, fmtDist } from "./community.js";
import { Reports, REPORT_KINDS } from "./reports.js";
import { Voice, firstSentence } from "./voice.js";
import { initPeople } from "./people.js";
import { addBaseMap, directionsUrl, travelMode, mapsLink } from "./gmaps.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Where the trip starts and ends. The rider can change both (from a list or by tapping the map).
const HOME = { name: "Home", area: "Saibaba Colony", at: [11.0300, 76.9520], icon: "🏠" };
const WORK = { name: "Office", area: "Race Course", at: [11.0015, 76.9760], icon: "🏢" };
const MAJOR = new Set(["trunk", "primary", "secondary", "tertiary"]);
const MAJOR_HOSPITALS = /K\.? ?G\.? Hospital|Kumaran Hospital|Kongunad Hospital|Ramakrishna Hospital|Medical College|Government Hospital|Ellen Multispeciality|Sathya Medical|Vijaya Hospitals/i;

const [roads, places] = await Promise.all([
  fetch("data/roads.json").then((r) => r.json()),
  fetch("data/places.json").then((r) => r.json()).catch(() => []),
]);
const services = await fetch("data/services.json").then((r) => r.json()).catch(() => []);
const g = new RoadGraph(roads);
const usablePlaces = places.filter((p) => p.kind === "police" || (MAJOR_HOSPITALS.test(p.name) && !/blood bank/i.test(p.name)));
// Places a rider can pick as the start or the destination (all inside the mapped area).
const PLACES = [
  { name: "Home", area: "Saibaba Colony", at: [11.0300, 76.9520], icon: "🏠" },
  { name: "Office", area: "Race Course", at: [11.0015, 76.9760], icon: "🏢" },
  ...JUNCTIONS.filter((j) => j.id !== "saibaba" && j.id !== "racecourse").map((j) => ({ name: j.name, area: j.zone === "transit hub" ? "Bus stand" : j.zone === "market" ? "Market" : "Main road", at: j.at, icon: j.busStop && j.zone === "transit hub" ? "🚌" : j.zone === "market" ? "🛍️" : "📍" })),
  ...usablePlaces.filter((p) => p.kind === "hospital").slice(0, 6).map((p) => ({ name: p.name.replace(/, Coimbatore$/, ""), area: "Hospital", at: [p.lat, p.lon], icon: "🏥" })),
];
const majorNode = (i) => g.out[i].some((id) => MAJOR.has(g.edges[id].type)) && g.inc[i].length > 0;

// ---------------- simulation ----------------
let sim, me, speed = 3, helpState = null, myType = "two", notice = null;
let roadside = null; // { role: "choose" | "stuck" | "helper", req, step }
let reporting = null; // { step: "choose" | "done", text, until }
// Other vehicles stay off the map while you ride; tap "Traffic" to see them and a congestion
// summary for a short while, then they hide again so the screen stays calm.
const TRAFFIC_SHOW_MS = 20000;
let trafficUntil = 0;
// "Just see traffic": no trip, the whole area coloured by how busy each main road is.
let looking = false;
const trafficOn = () => looking || Date.now() < trafficUntil;
const voice = new Voice();
let lastSpokenKmh = null, arrivedSpoken = false;
// Speak a sheet's headline (and the first sentence of its explanation) when it changes.
function speakSheet(el, withWhy = true, opts = {}) {
  const big = el.querySelector(".big")?.textContent.trim();
  const why = withWhy ? firstSentence(el.querySelector(".why")?.textContent.trim()) : "";
  if (big) voice.say(why ? `${big}. ${why}` : big, { key: "sheet:" + big, again: 30, ...opts });
}
// Turn and lane guidance by voice: "In 200 metres, turn left onto Cross Cut Road", then "Turn left now".
// Calls are timed in real seconds, not metres: the demo can run at 3× or 6×, and a spoken
// sentence takes 2–4 s however fast the city moves, so the warning starts earlier when
// the ride is faster. A call that would land after the turn is dropped, not played late.
let nextTurn = null; // { at, secs } for the turn ahead, refreshed every render
const FIRST_CALL_S = 11, NOW_CALL_S = 2.8;
function speakDriving(adv) {
  if (!voice.on || !adv) { nextTurn = null; return; }
  let done = me.pos;
  for (let k = 0; k < me.idx; k++) done += g.edges[me.route[k]].len;
  const mps = Math.max(1.5, (me.sp ?? 8) * speed); // how fast the ride moves on screen, m per real second
  const t = adv.turn;
  nextTurn = null;
  if (t) {
    const at = Math.round((done + t.dist) / 50); // the same turn keeps the same key
    const secs = t.dist / mps;
    nextTurn = { at, secs };
    const onto = t.onto && !t.onto.startsWith("Unnamed") ? ` onto ${t.onto}` : "";
    if (secs <= FIRST_CALL_S && secs > NOW_CALL_S + 3) {
      // say the distance it will be when the sentence is half spoken
      const m = Math.max(50, Math.round((t.dist - mps * 1.5) / 50) * 50);
      voice.say(`In ${m} metres, turn ${t.dir}${onto}.`, {
        key: `turn1:${at}`, again: 600, maxAge: 2,
        valid: () => nextTurn && nextTurn.at === at && nextTurn.secs > NOW_CALL_S + 2,
      });
    } else if (secs <= NOW_CALL_S && t.dist > 3) {
      voice.say(`Turn ${t.dir} now.`, { key: `turn2:${at}`, again: 600, urgent: true });
    }
  }
  const l = adv.lane;
  if (l) { // only crashes and pulled-over vehicles give lane advice now
    const laneText = l.text;
    voice.say(`${l.text}. ${firstSentence(l.why)}`, {
      key: `lane:${l.text}:${Math.round(done / 300)}`, again: 90, maxAge: 3,
      valid: () => sim.advise(me)?.lane?.text === laneText && !(nextTurn && nextTurn.secs < NOW_CALL_S + 2),
    });
  }
}
const asked = new Set(); // reports this driver was already asked to confirm
let confirmFor = null; // report being asked about right now

// ---------------- the real community between phones (js/people.js) ----------------
let people = null; // set up once the map exists
const peopleBusy = () => !!(people && people.busy());

// Demo: a pothole is reported just ahead on my route, and I'm asked to confirm it.
function demoAsk() {
  if (me.state !== "driving" || me.stopped) { notice = { text: "Start driving first", why: "Riders heading to the spot are asked to confirm it.", until: sim.t + 8 }; render(true); return; }
  let dist = g.edges[me.route[me.idx]].len - me.pos, e = null;
  for (let k = me.idx + 1; k < me.route.length && dist < 900; k++) {
    const x = g.edges[me.route[k]];
    if (dist > 250 && x.len > 40) { e = x; break; }
    dist += x.len;
  }
  if (!e) { notice = { text: "No road ahead to ask about", why: "Try again further from your destination.", until: sim.t + 8 }; render(true); return; }
  sim.reports.truePotholes.add(e.id);
  const r = sim.reports.add("pothole", e.id, e.len * 0.5, "driver");
  if (!r.askMe) {
    r.asked = r.asked || [];
    r.asked.unshift({ vid: me.id, name: "You", me: true, type: me.type, trust: sim.reports.trustOf(me), dist: Math.round(dist + e.len * 0.5), t: sim.t, answerAt: Infinity, answer: null, round: 1 });
    r.askMe = true;
  }
  reporting = null;
  render(true);
}
function newWorld() {
  sim = new Simulation(g, usablePlaces, { mode: "coordinated", demand: 45, seed: 21 });
  sim.city = new CityAgents(sim); // junctions with people crossing -> speed advice
  sim.community = new Community(sim, services);
  sim.reports = new Reports(sim);
  roadside = null; reporting = null; asked.clear();
  for (let i = 0; i < 960; i++) sim.step(0.5); // warm up 8 minutes so the roads are busy
  helpState = null;
  $("help").hidden = true;
  startTrip();
}

function startTrip() {
  if (me && me.state === "driving") sim.occ[me.route[me.idx]] -= VEHICLE_TYPES[me.type].pcu;
  if (me) me.state = "done";
  const o = g.nearestNode(HOME.at, majorNode), d = g.nearestNode(WORK.at, majorNode);
  me = {
    id: 0, isMe: true,
    driver: { id: 0, compliance: 1, tolerance: 9999, est: { a: 3, b: 2, tol: 600 }, busy: true, trips: 0, asked: 0, followed: 0 },
    origin: o, dest: d, requestT: sim.t, decideAt: Infinity, state: "planning",
    suggestion: null, route: null, idx: 0, pos: 0, side: 0, sideTarget: 0, waitAtEnd: 0, alert: null, followed: null,
    type: myType,
  };
  sim.updatePlan();
  me.suggestion = sim.suggest(me);
  sim.vehicles.push(me);
  lastAlert = null; passedForInc = null; passedUntil = 0; smoothPos = null; smoothDeg = null;
  map.setView(g.nodes[o], 15);
  render(true);
}

function choose(takeSuggestion) {
  const s = me.suggestion;
  me.followed = takeSuggestion;
  me.route = takeSuggestion || !s.alt ? s.path : s.alt;
  sim.depart(me);
  me.departT = sim.t;
  render(true);
}

// ---------------- map ----------------
const map = L.map("pmap", { zoomControl: false, attributionControl: true });
// Free, no key, no sign-up: Esri's street map, which looks much like Google's.
// Google's own map instead if js/config.js has a key (see js/gmaps.js).
addBaseMap(map, { fallback: () => L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", {
  maxZoom: 19,
  maxNativeZoom: 17, // Esri has no street images closer than this here; Leaflet enlarges them
  attribution: "© Esri, © OpenStreetMap contributors",
}).addTo(map) });
const canvas = L.canvas({ padding: 0.4 });
const routeLayer = L.layerGroup().addTo(map);
const carLayer = L.layerGroup().addTo(map);
const fxLayer = L.layerGroup().addTo(map);
// a point ~18 m to one side of p, so vehicles that pulled up don't sit on the crash pin
const pullUp = (p, side) => [p[0] + side * 0.00012, p[1] + side * 0.00012];
const div = (cls, html = "", size = 22) => L.divIcon({ className: "", html: `<div class="${cls}">${html}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
// Start and destination pins, like a maps app: a round "start" badge and a red drop pin.
const PIN_SVG = '<svg viewBox="0 0 34 44" aria-hidden="true"><path d="M17 1C8.2 1 1 8 1 16.8 1 28.6 17 43 17 43s16-14.4 16-26.2C33 8 25.8 1 17 1z" fill="#d93025" stroke="#a50e0e" stroke-width="1.5"/><circle cx="17" cy="16.5" r="10.5" fill="#fff"/></svg>';
const shortName = (n) => (n.length > 18 ? n.slice(0, 17) + "…" : n);
// ---------------- Speed-enforcement cameras ----------------
// SAMPLE locations for the prototype, placed on real main roads with typical city limits.
// In the real app this list comes from the traffic police (verified locations only).
const CAMERA_SPECS = [
  { road: "Mettupalayam Road", limit: 50, near: [11.01663, 76.954178] },
  { road: "Avinashi Road", limit: 50, at: 0.5 },
  { road: "Dr. Radhakrishnan Road", limit: 40, at: 0.5 },
  { road: "100 Feet Road", limit: 40, at: 0.5 },
  { road: "Thadagam Road", limit: 40, at: 0.6 },
  { road: "Racecourse Road", limit: 30, at: 0.5 },
];
const CAM_WARN = 1000; // warn this far ahead (m)
const CAM_ZONE = 150;  // the zone runs this far either side of the camera (m)
function nearestOnEdge(e, p) {
  let best = { d: Infinity, off: 0 }, acc = 0;
  for (let i = 0; i < e.geom.length; i++) {
    if (i) acc += haversine(e.geom[i - 1], e.geom[i]);
    const d = haversine(e.geom[i], p);
    if (d < best.d) best = { d, off: acc };
  }
  return best;
}
const cameras = [];
for (const c of CAMERA_SPECS) {
  const es = g.edges.filter((e) => e.name === c.road);
  if (!es.length) continue;
  const pts = es.flatMap((e) => e.geom);
  const at = c.near ? pts.reduce((b, p) => (haversine(p, c.near) < haversine(b, c.near) ? p : b)) : pts[Math.floor(pts.length * c.at)];
  const on = new Map(); // edge id -> distance along that edge to the camera
  for (const e of es) { const n = nearestOnEdge(e, at); if (n.d < 25) on.set(e.id, Math.min(n.off, e.len)); }
  cameras.push({ ...c, id: cameras.length, at, on });
}
const camLayer = L.layerGroup().addTo(map);
for (const c of cameras) {
  L.marker(c.at, { keyboard: false, zIndexOffset: 1200, icon: L.divIcon({ className: "", html: `<div class="cam-pin"><span aria-hidden="true">📷</span><b>${c.limit}</b></div>`, iconSize: [46, 26], iconAnchor: [23, 13] }) })
    .bindTooltip(`Speed camera (sample location) · ${esc(c.road)} · limit ${c.limit} km/h`).addTo(camLayer);
}
// The next camera on my route within CAM_WARN, or the one I'm passing now.
function cameraAhead() {
  if (!me || me.state !== "driving" || !me.route) return null;
  let start = -me.pos;
  for (let k = me.idx; k < me.route.length && start < CAM_WARN; k++) {
    const id = me.route[k];
    for (const c of cameras) {
      if (!c.on.has(id)) continue;
      const dist = start + c.on.get(id);
      if (dist > -CAM_ZONE && dist < CAM_WARN) return { cam: c, dist };
    }
    start += g.edges[id].len;
  }
  return null;
}
let camSaid = new Set(), camTrip = null;
function renderCamera() {
  const el = $("camzone");
  const hit = cameraAhead();
  if (!hit) { el.hidden = true; el.dataset.key = ""; return; }
  if (camTrip !== me) { camSaid = new Set(); camTrip = me; }
  const { cam, dist } = hit;
  const nowKmh = Math.round((me.sp || 0) * 3.6);
  const over = nowKmh > cam.limit;
  const inZone = dist <= CAM_ZONE;
  if (!camSaid.has(cam.id)) {
    camSaid.add(cam.id);
    voice.say(`Speed camera ahead in ${dist > 600 ? "1 kilometre" : roundDist(Math.max(50, dist))}. Speed limit ${cam.limit} kilometres per hour.`, { key: "cam" + cam.id + Date.now(), urgent: true });
  }
  if (over && !camSaid.has("over" + cam.id)) {
    camSaid.add("over" + cam.id);
    voice.say(`You are above the speed limit. Slow down to ${cam.limit}.`, { key: "camover" + cam.id + Date.now(), urgent: true });
  }
  const where = inZone ? "You're in the zone now" : `${dist > 900 ? "1 km" : roundDist(Math.max(50, dist))} ahead · ${esc(cam.road)}`;
  const key = [cam.id, over, where].join("|");
  el.hidden = false;
  el.classList.toggle("over", over);
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = `<div class="cz-sign" aria-label="Speed limit ${cam.limit} km/h">${cam.limit}</div>
    <div class="cz-text">
      <div class="cz-h">📷 Speed-enforcement zone ahead <em>sample</em></div>
      <div class="cz-where">${where}</div>
      <div class="cz-do">${over ? `You're at ${nowKmh} km/h. Slow down to ${cam.limit}.` : `Keep to ${cam.limit} km/h or less.`}</div>
    </div>`;
}

const destMarker = L.marker(WORK.at, { keyboard: false, zIndexOffset: 1500 }).bindTooltip("").addTo(map);
const startMarker = L.marker(HOME.at, { keyboard: false, zIndexOffset: 1400 }).bindTooltip("").addTo(map);
function updatePins() {
  destMarker.setLatLng(WORK.at).setIcon(L.divIcon({ className: "", html: `<div class="dest-pin">${PIN_SVG}<span class="pin-emoji">${WORK.icon || "🏁"}</span><b class="pin-label">${esc(shortName(WORK.name))}</b></div>`, iconSize: [34, 44], iconAnchor: [17, 43] }));
  destMarker.setTooltipContent(`${esc(WORK.name)}, ${esc(WORK.area)}`);
  startMarker.setLatLng(HOME.at).setIcon(L.divIcon({ className: "", html: `<div class="start-pin"><span class="pin-emoji">${HOME.icon || "📍"}</span><b class="pin-label">${esc(shortName(HOME.name))}</b></div>`, iconSize: [30, 30], iconAnchor: [15, 15] }));
  startMarker.setTooltipContent(`${esc(HOME.name)}, ${esc(HOME.area)}`);
}
updatePins();
let ambMarker = null, crashMarker = null, helpLine = null, polMarker = null;
const cars = new Map();

// Top-down vehicle icons, drawn pointing up (the direction of travel); rotated per vehicle.
const VEHICLE_SVG = {
  two: { w: 8, h: 16, svg: `<svg width="8" height="16" viewBox="0 0 8 16"><rect x="2" y="0.5" width="4" height="15" rx="2" fill="#37474f"/><rect x="0.5" y="3" width="7" height="1.6" rx="0.8" fill="#37474f"/><circle cx="4" cy="8" r="2.7" fill="#ff7043" stroke="#fff" stroke-width="0.9"/></svg>` },
  car: { w: 11, h: 19, svg: `<svg width="11" height="19" viewBox="0 0 11 19"><rect x="0.75" y="0.75" width="9.5" height="17.5" rx="3" fill="#fff" stroke="#37474f" stroke-width="1.5"/><rect x="2.3" y="4" width="6.4" height="3.2" rx="1" fill="#90a4ae"/><rect x="2.3" y="13" width="6.4" height="2.2" rx="0.8" fill="#cfd8dc"/></svg>` },
  auto: { w: 12, h: 16, svg: `<svg width="12" height="16" viewBox="0 0 12 16"><path d="M6 0.8C9.5 0.8 11.2 3 11.2 6v8.2a1 1 0 0 1-1 1H1.8a1 1 0 0 1-1-1V6C0.8 3 2.5 0.8 6 0.8Z" fill="#f2c200" stroke="#1b2430" stroke-width="1.2"/><rect x="2.4" y="6.6" width="7.2" height="7" rx="1" fill="#1b2430"/></svg>` },
  bus: { w: 12, h: 32, svg: `<svg width="12" height="32" viewBox="0 0 12 32"><rect x="0.75" y="0.75" width="10.5" height="30.5" rx="2.5" fill="#2b6cb0" stroke="#fff" stroke-width="1.5"/><rect x="2.5" y="3" width="7" height="3" rx="1" fill="#cfe3ff"/><rect x="3" y="9" width="6" height="19" rx="1" fill="#1e4f86"/></svg>` },
  van: { w: 11, h: 21, svg: `<svg width="11" height="21" viewBox="0 0 11 21"><rect x="0.75" y="0.75" width="9.5" height="19.5" rx="2" fill="#7b8794" stroke="#fff" stroke-width="1.5"/><rect x="2.2" y="3" width="6.6" height="3" rx="1" fill="#dfe6ec"/></svg>` },
  cycle: { w: 6, h: 14, svg: `<svg width="6" height="14" viewBox="0 0 6 14"><rect x="2.2" y="0.5" width="1.6" height="13" rx="0.8" fill="#1b2430"/><rect x="0.3" y="3" width="5.4" height="1.3" rx="0.6" fill="#1b2430"/><circle cx="3" cy="7.5" r="2" fill="#2e9d57" stroke="#fff" stroke-width="0.8"/></svg>` },
  truck: { w: 12, h: 27, svg: `<svg width="12" height="27" viewBox="0 0 12 27"><rect x="1" y="0.75" width="10" height="7" rx="2" fill="#8a5a2b" stroke="#fff" stroke-width="1.2"/><rect x="2.5" y="2.2" width="7" height="2.4" rx="0.8" fill="#e8d3bd"/><rect x="0.75" y="8.5" width="10.5" height="17.75" rx="1" fill="#c8a27a" stroke="#5b3a1a" stroke-width="1.2"/></svg>` },
};
const ICON_SCALE = 1.25, ME_SCALE = 1.7, DRIVE_ZOOM = 16;
const vehicleIcon = (type, mine = false) => {
  const d = VEHICLE_SVG[type] || VEHICLE_SVG.car;
  const s = mine ? ME_SCALE : ICON_SCALE;
  const box = Math.ceil(Math.max(d.w, d.h) * s); // square box so the icon can rotate freely
  return L.divIcon({ className: mine ? "veh me-veh" : "veh", html: `<div class="veh-rot" style="--s:${s}">${d.svg}</div>`, iconSize: [box, box], iconAnchor: [box / 2, box / 2] });
};
// You: your own vehicle, with a blue ring.
const meMarker = L.marker(HOME.at, { icon: vehicleIcon("two", true), zIndexOffset: 2000, keyboard: false }).addTo(map);
meMarker.type = "two";
const miniIcon = (type) => `<span class="mini mini-${type}" aria-hidden="true">${(VEHICLE_SVG[type] || VEHICLE_SVG.car).svg}</span>`;

// Direction of travel along an edge at distance pos, in degrees clockwise from north.
function headingAt(e, pos) {
  let i = 1;
  while (i < e.cum.length - 1 && e.cum[i] < pos) i++;
  const a = e.geom[i - 1], b = e.geom[i];
  const dx = (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180), dy = b[0] - a[0];
  return (Math.atan2(dx, dy) * 180) / Math.PI;
}

function routeLine(path, fromIdx, fromPos, styleFn) {
  // group consecutive edges with the same colour into one polyline
  const segs = [];
  for (let k = fromIdx; k < path.length; k++) {
    const e = g.edges[path[k]];
    const color = styleFn(e);
    let pts = e.geom;
    if (k === fromIdx && fromPos > 0) {
      pts = [g.pointAt(e, fromPos), ...e.geom.filter((_, i) => e.cum[i] > fromPos)];
    }
    const last = segs[segs.length - 1];
    if (last && last.color === color) last.pts.push(...pts);
    else segs.push({ color, pts: [...pts] });
  }
  return segs;
}
const trafficColor = (e) => (sim.ratio[e.id] >= 0.8 ? "#c3122f" : sim.ratio[e.id] >= 0.5 ? "#f08c00" : "#1a73e8");

const LOOK_COLOR = (r) => (r >= 0.8 ? "#c3122f" : r >= 0.5 ? "#f08c00" : "#2e9d57");
let oldRoute = null, overview = 0; // overview: sim time until which the map shows the whole detour
function drawRoutes() {
  routeLayer.clearLayers();
  destMarker.setOpacity(looking ? 0 : 1); startMarker.setOpacity(looking ? 0 : 1);
  if (looking) {
    for (const e of g.edges) {
      if (!MAJOR.has(e.type) || e.len < 15) continue;
      L.polyline(e.geom, { color: LOOK_COLOR(sim.ratio[e.id]), weight: e.type === "trunk" || e.type === "primary" ? 6 : 4, opacity: 0.9, renderer: canvas, interactive: false }).addTo(routeLayer);
    }
    return;
  }
  if (me.state === "planning" && me.suggestion) {
    const s = me.suggestion;
    if (s.alt && s.kind !== "keep") {
      L.polyline(s.alt.flatMap((id) => g.edges[id].geom), { color: "#8a94a0", weight: 7, opacity: 0.7, renderer: canvas }).addTo(routeLayer);
    }
    for (const seg of routeLine(s.path, 0, 0, trafficColor)) {
      L.polyline(seg.pts, { color: "#fff", weight: 10, renderer: canvas }).addTo(routeLayer);
      L.polyline(seg.pts, { color: seg.color, weight: 7, renderer: canvas }).addTo(routeLayer);
    }
  } else if (me.state === "driving") {
    // the route given up after a crash report: grey and dashed for a while, so the change is clear
    if (oldRoute && sim.t < oldRoute.until) {
      L.polyline(oldRoute.path.flatMap((id) => g.edges[id].geom), { color: "#7a8591", weight: 6, opacity: 0.75, dashArray: "8 10", renderer: canvas, interactive: false }).addTo(routeLayer);
    }
    for (const seg of routeLine(me.route, me.idx, me.pos, trafficColor)) {
      L.polyline(seg.pts, { color: "#fff", weight: 10, renderer: canvas }).addTo(routeLayer);
      L.polyline(seg.pts, { color: seg.color, weight: 7, renderer: canvas }).addTo(routeLayer);
    }
  }
}

// Screen layout: the simulation only knows how far along a road each vehicle is, so vehicles
// queued at a junction share one spot. Here each road's vehicles are queued nose-to-tail across
// its lanes (two-wheelers two abreast), using the icons' on-screen size, so none overlap.
function layoutVehicles(bounds) {
  const mpp = (156543.03 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / 2 ** map.getZoom(); // metres per pixel
  const gap = 3 * mpp;
  const showTraffic = map.getZoom() >= 16 && trafficOn();
  const byEdge = new Map();
  for (const v of sim.vehicles) {
    if (v.state !== "driving") continue;
    // Don't let hidden traffic cars snap or push the rider's own vehicle sideways/backward
    if (!showTraffic && !v.isMe) continue;
    const eid = v.route[v.idx];
    if (!byEdge.has(eid)) byEdge.set(eid, []);
    byEdge.get(eid).push(v);
  }
  // 1) per road: queue vehicles nose-to-tail across the lanes
  const wanted = [];
  for (const [eid, list] of byEdge) {
    const e = g.edges[eid];
    const near = list.some((v) => v.isMe) || bounds.contains(e.geom[0]) || bounds.contains(e.geom[e.geom.length - 1]) || bounds.contains(g.pointAt(e, e.len / 2));
    if (!near) continue;
    const lanes = Math.max(1, Math.min(3, e.lanes));
    const laneW = Math.max(3.3, 12 * ICON_SCALE * mpp + 0.4);
    const laneCenter = (k) => (e.oneway ? (k - (lanes - 1) / 2) * laneW : laneW / 2 + 0.3 + k * laneW);
    const rear = new Array(lanes * 2).fill(Infinity); // rear end of the last vehicle in each half-lane
    list.sort((a, b) => b.pos - a.pos || a.id - b.id);
    for (const v of list) {
      const d = VEHICLE_SVG[v.type] || VEHICLE_SVG.car;
      const half = (d.h * (v.isMe ? ME_SCALE : ICON_SCALE) * mpp) / 2;
      let bestPos = -Infinity, slot = 0;
      if (v.type === "two" || v.type === "cycle") {
        for (let s = 0; s < rear.length; s++) {
          const p = Math.min(v.pos, rear[s] - half - gap);
          if (p > bestPos + 0.01) { bestPos = p; slot = s; }
        }
        rear[slot] = bestPos - half;
      } else {
        for (let k = 0; k < lanes; k++) {
          const p = Math.min(v.pos, Math.min(rear[2 * k], rear[2 * k + 1]) - half - gap);
          if (p > bestPos + 0.01) { bestPos = p; slot = 2 * k; }
        }
        rear[slot] = rear[slot + 1] = bestPos - half;
      }
      const narrow = v.type === "two" || v.type === "cycle";
      const side = (!showTraffic && v.isMe)
        ? (v.side || 0)
        : laneCenter(slot >> 1) + (narrow ? (slot & 1 ? 0.25 : -0.25) * laneW : 0) + (v.side || 0);
      wanted.push({ v, e, pos: bestPos, side, lanes: [0, 1, 2].slice(0, lanes).map(laneCenter), laneW });
    }
  }
  // 2) across roads (junctions, spill-back, opposite directions): check real on-screen shapes and
  //    move a vehicle back along its own road until it no longer touches anything already drawn.
  const placeAt = (w, pos, side) => {
    let pe = w.e, pp = pos, k = w.v.idx;
    while (pp < 0 && k > 0) { k--; pe = g.edges[w.v.route[k]]; pp += pe.len; }
    pp = Math.max(0, Math.min(pe.len, pp));
    if (pe !== w.e && !pe.oneway && w.e.oneway) side = w.lanes[0];
    const latlng = g.pointAt(pe, pp, side);
    const deg = headingAt(pe, pp);
    const c = map.latLngToContainerPoint(latlng);
    const d = VEHICLE_SVG[w.v.type] || VEHICLE_SVG.car;
    const sc = w.v.isMe ? ME_SCALE : ICON_SCALE;
    const r = (d.w * sc) / 2 + 1, hl = Math.max(0, (d.h * sc) / 2 - r + 1);
    const rad = (deg * Math.PI) / 180, ux = Math.sin(rad), uy = -Math.cos(rad);
    return { latlng, deg, r, ax: c.x + ux * hl, ay: c.y + uy * hl, bx: c.x - ux * hl, by: c.y - uy * hl };
  };
  const placed = [];
  const clear = (s) => placed.every((o) => segDist(s, o) >= s.r + o.r);
  const out = new Map();
  wanted.sort((a, b) => (b.v.isMe ? 1 : 0) - (a.v.isMe ? 1 : 0));
  const stepM = 5 * mpp;
  for (const w of wanted) {
    let shape = placeAt(w, w.pos, w.side);
    if (!w.v.isMe && !clear(shape)) {
      shape = null;
      const sides = [w.side, ...w.lanes.filter((x) => Math.abs(x - w.side) > 0.5)];
      for (let i = 1; i <= 24 && !shape; i++) {
        for (const sd of sides) {
          const s = placeAt(w, w.pos - i * stepM, sd);
          if (clear(s)) { shape = s; break; }
        }
      }
    }
    if (!shape) continue; // no free spot nearby: not drawn rather than drawn on top of another
    placed.push(shape);
    out.set(w.v, { latlng: shape.latlng, deg: shape.deg });
  }
  return out;
}

// Shortest distance between two line segments (vehicle centre-lines), in pixels.
function segDist(p, q) {
  const d = (px, py, ax, ay, bx, by) => {
    const vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy;
    const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l2)) : 0;
    return Math.hypot(px - ax - t * vx, py - ay - t * vy);
  };
  const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const o1 = cross(p.ax, p.ay, p.bx, p.by, q.ax, q.ay), o2 = cross(p.ax, p.ay, p.bx, p.by, q.bx, q.by);
  const o3 = cross(q.ax, q.ay, q.bx, q.by, p.ax, p.ay), o4 = cross(q.ax, q.ay, q.bx, q.by, p.bx, p.by);
  if (o1 * o2 < 0 && o3 * o4 < 0) return 0;
  return Math.min(d(p.ax, p.ay, q.ax, q.ay, q.bx, q.by), d(p.bx, p.by, q.ax, q.ay, q.bx, q.by),
    d(q.ax, q.ay, p.ax, p.ay, p.bx, p.by), d(q.bx, q.by, p.ax, p.ay, p.bx, p.by));
}

function placeIcon(m, deg) {
  const el = m.getElement();
  if (!el) return;
  const rot = el.firstChild;
  const r = Math.round(deg);
  if (rot.dataset.deg !== String(r)) { rot.style.transform = `rotate(${r}deg)`; rot.dataset.deg = r; }
}

let smoothPos = null, smoothDeg = null;
const lerpAngle = (a, b, t) => a + (((b - a + 540) % 360) - 180) * t;

function drawWorld(realDt = 0.0167) {
  if (meMarker.type !== me.type) { meMarker.setIcon(vehicleIcon(me.type, true)); meMarker.type = me.type; }
  { const el = meMarker.getElement(); if (el) el.classList.toggle("stuck", !!me.stopped); }
  const bounds = map.getBounds().pad(0.2);
  const layout = layoutVehicles(bounds);
  const mine = layout.get(me);
  if (me.state === "driving" && mine) {
    if (!smoothPos || haversine(smoothPos, mine.latlng) > 120) {
      smoothPos = mine.latlng.slice();
      smoothDeg = mine.deg;
    } else {
      const kPos = 1 - Math.exp(-10 * realDt);
      const kDeg = 1 - Math.exp(-8 * realDt);
      smoothPos[0] += (mine.latlng[0] - smoothPos[0]) * kPos;
      smoothPos[1] += (mine.latlng[1] - smoothPos[1]) * kPos;
      smoothDeg = lerpAngle(smoothDeg, mine.deg, kDeg);
    }
    meMarker.setLatLng(smoothPos);
    placeIcon(meMarker, smoothDeg);
    if (!(overview && sim.t < overview) && !helpState && !(roadside && roadside.role === "helper" && (roadside.step === "going" || roadside.step === "there"))) {
      if (map.getZoom() !== DRIVE_ZOOM) map.setView(smoothPos, DRIVE_ZOOM, { animate: false });
      else map.panTo(smoothPos, { animate: false, noMoveStart: true });
    }
  } else if (me.state === "planning") {
    smoothPos = null; smoothDeg = null;
    meMarker.setLatLng(g.nodes[me.origin]);
    const first = me.suggestion && g.edges[me.suggestion.path[0]];
    if (first) placeIcon(meMarker, headingAt(first, 0));
  }
  const seen = new Set();
  // On the zoomed-out route overview, icons are bigger than the roads, so other vehicles are hidden.
  const showOthers = map.getZoom() >= 16 && trafficOn();
  for (const [v, p] of layout) {
    if (v.isMe || !showOthers || !bounds.contains(p.latlng)) continue;
    seen.add(v.id);
    let m = cars.get(v.id);
    if (!m) {
      m = L.marker(p.latlng, { icon: vehicleIcon(v.type), interactive: false, keyboard: false, zIndexOffset: v.type === "bus" || v.type === "truck" ? 100 : 0 });
      carLayer.addLayer(m); cars.set(v.id, m);
    } else m.setLatLng(p.latlng);
    placeIcon(m, p.deg);
    const el = m.getElement();
    if (el && el.classList.contains("alerted") !== !!v.alert) el.classList.toggle("alerted", !!v.alert);
  }
  for (const [id, m] of cars) if (!seen.has(id)) { carLayer.removeLayer(m); cars.delete(id); }

  const inc = sim.emergency.incident;
  if (inc && !inc.closed) {
    if (!crashMarker) crashMarker = L.marker(inc.at, { icon: div("crash", "!"), zIndexOffset: 1500 }).addTo(fxLayer);
    // Ambulance and police: drive in, then pull up on either side of the crash with lights flashing.
    const unit = (u, kind, mk) => {
      if (!u || (u.state === "preparing" && !u.path.length)) return mk;
      const here = u.state === "onScene";
      if (u.state === "toHospital" && kind === "amb" && !u.path.length) return mk;
      let p = sim.emergency.position(u);
      if (here) p = pullUp(inc.at, kind === "amb" ? 1 : -1);
      const label = kind === "amb"
        ? (here ? "Ambulance at the scene" : u.state === "toHospital" ? "Ambulance to hospital" : "Ambulance coming")
        : (here ? "Police at the scene" : "Police coming");
      const html = `<div class="unit ${kind}-u${here ? " onscene" : ""}"><i>${kind === "amb" ? "✚" : "🚓"}</i><b>${label}</b></div>`;
      const icon = L.divIcon({ className: "", html, iconSize: [30, 30], iconAnchor: [15, 15] });
      if (!mk) { mk = L.marker(p, { icon, zIndexOffset: 1900, keyboard: false }).addTo(fxLayer); mk.html = html; }
      else { mk.setLatLng(p); if (mk.html !== html) { mk.setIcon(icon); mk.html = html; } }
      return mk;
    };
    ambMarker = unit(inc.ambulance, "amb", ambMarker);
    polMarker = unit(inc.police, "pol", polMarker);
  } else if (crashMarker || ambMarker || polMarker) {
    fxLayer.clearLayers(); crashMarker = ambMarker = polMarker = helpLine = null;
  }
}

// ---------------- screen ----------------
let lastAlert = null, passedForInc = null, passedUntil = 0, lastInstrKey = "", lastBarH = -1;
function nextRoad() {
  const cur = g.edges[me.route[me.idx]];
  let dist = cur.len - me.pos;
  for (let k = me.idx + 1; k < me.route.length; k++) {
    const e = g.edges[me.route[k]];
    if (e.name !== cur.name && !e.name.startsWith("Unnamed")) return { name: e.name, dist };
    dist += e.len;
  }
  return null;
}
function remaining() {
  let s = 0, m = 0;
  for (let k = me.idx; k < me.route.length; k++) {
    const e = g.edges[me.route[k]];
    const len = k === me.idx ? e.len - me.pos : e.len;
    m += len;
    s += len / Math.max(1.2, sim.speed[e.id]);
  }
  return { s, m };
}
const roundDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
const roadLabel = (n) => (n.startsWith("Unnamed") ? "the side road" : n);
const placeLabel = (n) => (n.startsWith("Unnamed") ? "a road near you" : n);

const fromTo = () => `<div class="fromto">
    <button data-act="pick-from"><i>${HOME.icon || "📍"}</i><span><small>From</small><b>${esc(HOME.name)}</b></span></button>
    <button data-act="pick-to"><i>${WORK.icon || "🏁"}</i><span><small>To</small><b>${esc(WORK.name)}</b></span></button>
    <button class="swap" data-act="swap" aria-label="Swap start and destination" title="Swap">⇅</button>
  </div>`;

// ---------------- choosing the start and the destination ----------------
let picking = null; // null | { which: "from" | "to", map: bool }
function renderPicker() {
  const el = $("picker");
  $("pick-hint").hidden = !(picking && picking.map);
  $("instruction").hidden = !!(picking && picking.map);
  if (picking && picking.map) $("pick-which").textContent = picking.which === "to" ? "destination" : "starting point";
  if (!picking || picking.map) { el.hidden = true; el.dataset.key = ""; return; }
  el.hidden = false;
  const key = picking.which;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  const here = picking.which === "to" ? HOME.at : WORK.at;
  el.innerHTML = `<div class="small">${picking.which === "to" ? "Destination" : "Starting point"}</div>
    <div class="big">${picking.which === "to" ? "Where to?" : "Starting from"}</div>
    <button class="pk-map" data-act="pick-map"><i>📍</i>Pick a spot on the map</button>
    <ul class="pk-list">${PLACES.map((p, i) => `<li><button data-act="pick-place" data-i="${i}"><i>${p.icon}</i><span><b>${esc(p.name)}</b><small>${esc(p.area)}</small></span><em>${roundDist(haversine(here, p.at))}</em></button></li>`).join("")}</ul>
    <div class="choices one"><button class="ghost" data-act="pick-cancel">Cancel</button></div>`;
}
function setEnd(which, p) {
  const end = which === "to" ? WORK : HOME, other = which === "to" ? HOME : WORK;
  if (g.nearestNode(p.at, majorNode) === g.nearestNode(other.at, majorNode)) {
    notice = { text: "Start and destination are the same place", why: `That spot is right by ${esc(other.name)}. Pick somewhere a bit farther away.`, until: sim.t + 8 };
    picking = null; render(true); return;
  }
  Object.assign(end, { name: p.name, area: p.area, at: p.at, icon: p.icon });
  picking = null;
  updatePins();
  startTrip();
  map.fitBounds(L.latLngBounds([HOME.at, WORK.at]).pad(0.25));
}
map.on("click", (e) => {
  if (!picking || !picking.map) return;
  const at = [e.latlng.lat, e.latlng.lng];
  const hit = g.nearestEdgePoint(at);
  const road = hit ? roadLabel(hit.edge.name) : "a road";
  setEnd(picking.which, { name: road === "the side road" ? "Dropped pin" : road, area: road === "the side road" ? "Near a side road" : "Dropped pin", at, icon: "📍" });
});

function render(force) {
  const box = $("instruction");
  let key, html, cls = "instruction";
  if (looking) {
    const c = cityTraffic();
    key = "look" + c.level + c.jammed + c.roads.map((x) => x.name + Math.round(x.r * 10)).join();
    cls = "instruction light look";
    html = `<div class="look-row"><span class="look-dot ${c.level}"></span><div class="look-t"><b>${c.level === "heavy" ? "Heavy traffic" : c.level === "busy" ? "Some roads busy" : "Mostly moving well"}</b><span>${Math.round(c.slowShare * 100)}% of main roads slow · live</span></div><button class="look-exit" data-act="look-exit">Plan trip</button></div>`;
  } else if (me.state === "planning") {
    const s = me.suggestion;
    key = "plan" + s.kind + s.text;
    const vehicleChoice = `<div class="vehicle" role="group" aria-label="Your vehicle">${["two", "car", "auto"].map((k) =>
      `<button data-act="type" data-type="${k}" aria-pressed="${me.type === k}">${VEHICLE_TYPES[k].label}</button>`).join("")}</div>`;
    key += me.type + HOME.name + WORK.name;
    if (s.kind === "keep") {
      html = `${fromTo()}${vehicleChoice}
        <div class="big">${esc(s.text)}</div>
        <div class="why">${esc(s.reason)}</div>
        <div class="choices"><button data-act="take">Start</button></div>
        <button class="look-btn" data-act="look">🚦 Just check traffic, no trip</button>`;
    } else {
      html = `${fromTo()}<div class="small">Suggested for you</div>${vehicleChoice}
        <div class="big">${esc(s.text)}</div>
        <div class="why">${esc(s.reason)}</div>
        <div class="choices"><button data-act="take">Take this route</button><button class="ghost" data-act="keep">Keep my usual route</button></div>
        <button class="look-btn" data-act="look">🚦 Just check traffic, no trip</button>`;
    }
  } else if (me.state === "driving") {
    const cur = g.edges[me.route[me.idx]];
    const nx = nextRoad();
    const adv = sim.advise(me);
    if (!me.stopped) speakDriving(adv);
    const lane = adv && adv.lane;
    const arrow = !lane ? "" : /right lane/.test(lane.text) ? "↗" : "↖";
    const t = adv && adv.turn;
    const dir = nx && t && Math.abs(t.dist - nx.dist) < 60 ? t.dir : null; // left or right, when we know it
    const turnArrow = dir === "left" ? "↰" : dir === "right" ? "↱" : "";
    key = "drive" + cur.name + (nx && nx.name) + dir + Math.round((nx ? nx.dist : 0) / 50) + (lane ? lane.text + lane.why : "");
    html = `<div class="small">${nx ? `In ${roundDist(nx.dist)}` : "Continue"}</div>
      <div class="big">${nx ? `${turnArrow ? `<span class="turn-arrow" aria-hidden="true">${turnArrow}</span>` : ""}${dir ? `Turn ${dir}` : "Continue"} onto ${esc(roadLabel(nx.name))}` : `Stay on ${esc(roadLabel(cur.name))}`}</div>
      <div class="why">${nx ? `Now on ${esc(roadLabel(cur.name))}` : `${WORK.name} is ahead`}</div>
      ${lane ? `<div class="lane"><span class="arrow" aria-hidden="true">${arrow}</span><div><b>${esc(lane.text)}</b><span>${esc(lane.why)}</span></div></div>` : ""}`;
    if (me.stopped) {
      key = "stopped";
      html = `<div class="small">Hazard lights on</div><div class="big">You're pulled over</div>
        <div class="why">Help is on the way. Stay with your vehicle, off the road if you can.</div>`;
    }
  } else {
    const trip = sim.completed.length ? sim.t - me.requestT : 0;
    key = "done";
    if (!arrivedSpoken) { arrivedSpoken = voice.say(`You have arrived at ${/^(Home|Office)$/.test(WORK.name) ? `your ${WORK.name.toLowerCase()}` : WORK.name}.`, { key: "arrived" + me.requestT }); }
    cls += " light";
    const thanks = me.followed && me.suggestion.kind !== "keep"
      ? `Thanks for taking the suggested route. It helped keep ${esc(sim.g.mainRoadName(me.suggestion.alt) || "the main road")} moving for everyone.`
      : "Thanks for driving with Nexus.";
    html = `<div class="small">${WORK.name}, ${WORK.area}</div>
      <div class="big">You've arrived</div>
      <div class="why">Trip time ${fmtMinutes(trip)}. ${thanks}</div>
      <div class="choices"><button data-act="again">Plan another trip</button></div>`;
  }
  if (force || key !== lastInstrKey) { box.className = cls; box.innerHTML = html; lastInstrKey = key; }

  // bottom bar
  const bar = $("tripbar");
  if (looking) {
    const c = cityTraffic();
    bar.hidden = false;
    const html = `<div class="look-h">Busiest roads right now</div>
      ${c.roads.length ? `<ul class="look-list">${c.roads.map((x) => `<li><button data-act="look-road" data-name="${esc(x.name)}"><i class="${x.r >= 0.8 ? "k-jam" : "k-slow"}"></i><span>${esc(x.name)}</span><em>${x.r >= 0.8 ? "Jammed" : "Slow"} · ${roundDist(x.slow)}</em></button></li>`).join("")}</ul>`
        : `<p class="look-none">No main road is busy. Good time to go.</p>`}`;
    if (bar.dataset.look !== html) { bar.innerHTML = html; bar.dataset.look = html; }
  } else if (me.state === "driving") {
    bar.dataset.look = "";
    const r = remaining();
    let extra = "";
    if (trafficOn()) {
      const near = sim.around(sim.vehiclePosition(me), 250, me);
      const nearText = TYPE_KEYS.filter((k) => near[k]).map((k) => `<span class="near">${miniIcon(k)}<b>${near[k]}</b> ${near[k] === 1 ? VEHICLE_TYPES[k].label.toLowerCase() : VEHICLE_TYPES[k].plural.toLowerCase()}</span>`).join("");
      const c = congestionAhead();
      extra = `<div class="congestion ${c.level}"><b>${esc(c.title)}</b><span>${esc(c.text)}</span></div>
        <div class="around">Around you: ${nearText || "the road is clear"}</div>`;
    }
    bar.hidden = false;
    bar.innerHTML = `<div class="eta">${fmtMinutes(r.s)} <span>· ${roundDist(r.m)}</span></div>
      <div class="meta">Arrive ${fmtClock(sim.t + r.s).slice(0, -3)} at ${WORK.name}, ${WORK.area}</div>${extra}`;
  } else if (me.state === "planning") {
    bar.dataset.look = "";
    bar.hidden = false;
    bar.innerHTML = `<div class="eta">${fmtMinutes(me.suggestion.eta)} <span>· ${roundDist(g.routeLength(me.suggestion.path))}</span></div>
      <div class="meta">${esc(HOME.name)} to ${esc(WORK.name)}</div>`;
  } else bar.hidden = true;
  // keep the speed sign, notices and buttons just above the trip bar, whatever its height
  const barH = $("dock").offsetHeight;
  if (barH !== lastBarH) { document.querySelector(".screen").style.setProperty("--bar", `${barH}px`); lastBarH = barH; }

  renderSpeed();
  renderCamera();
  renderNotice();
  renderAlert();
  renderHelp();
  renderRoadside();
  renderReport();
  renderConfirm();
  // one card at a time above the map: a question beats a notice, a notice beats the camera card
  if (!$("confirm").hidden) { $("notice").hidden = true; $("camzone").hidden = true; }
  else if (!$("notice").hidden) $("camzone").hidden = true;
  renderPicker();
  if (people) people.render();
  $("problem").hidden = !(me.state === "driving" && !me.stopped && !roadside && !helpState && !peopleBusy());
  $("report-btn").hidden = !(me.state !== "done" && !me.stopped && !roadside && !helpState && !reporting && !peopleBusy());
  const vb = $("voice-btn");
  vb.hidden = !voice.supported || me.state === "done";
  vb.setAttribute("aria-pressed", String(voice.on));
  vb.textContent = voice.on ? "🔊" : "🔇";
  vb.title = voice.on ? "Voice on: tap to mute" : "Voice off: tap to turn on";
  const tb = $("traffic-btn");
  tb.hidden = me.state !== "driving" || !!roadside || !!helpState || !!reporting;
  const on = trafficOn();
  tb.setAttribute("aria-pressed", String(on));
  tb.innerHTML = on ? `🚦<small>${Math.ceil((trafficUntil - Date.now()) / 1000)}s</small>` : "🚦";
  tb.title = on ? "Hide traffic" : "Show traffic around me";
  $("p-time").textContent = fmtClock(sim.t).slice(0, -3);
  const inc = sim.emergency.incident;
  const busy = inc && !inc.closed;
  $("d-ambulance").disabled = busy || me.state !== "driving";
  $("d-help").disabled = busy || !$("d-volunteer").checked;
  $("d-flat").disabled = !!roadside || !$("d-volunteer").checked;
}

// ---------------- roadside help (community) ----------------
let rsLine = null, shopMarker = null;
function clearRoadsideMap() {
  if (rsLine) { fxLayer.removeLayer(rsLine); rsLine = null; }
  if (shopMarker) { fxLayer.removeLayer(shopMarker); shopMarker = null; }
}
function showShop(shop) {
  if (!shop || shopMarker) return;
  shopMarker = L.marker([shop.lat, shop.lon], { icon: div("shop", "🔧", 26), zIndexOffset: 1600 }).bindTooltip(`${shop.label} (${shop.what.toLowerCase()})`).addTo(fxLayer);
}
function myPos() { return me.state === "driving" ? sim.vehiclePosition(me) : g.nodes[me.origin]; }

function askMeToHelp(req) {
  if (!req || roadside || !$("d-volunteer").checked) return;
  roadside = { role: "helper", req, step: "ask", dist: haversine(myPos(), req.at) };
  render(true);
}

function renderRoadside() {
  const el = $("roadside");
  if (!roadside) { el.hidden = true; el.dataset.key = ""; return; }
  const r = roadside.req;
  el.hidden = false;
  const last = r ? r.log[r.log.length - 1].text : "";
  const key = roadside.role + roadside.step + (r ? r.status + r.log.length : "");
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  const vlabel = r ? VEHICLE_TYPES[r.type].label.toLowerCase() : "";
  const shopText = r && r.shop ? `${r.shop.label} (${r.shop.what.toLowerCase()}), ${fmtDist(r.shop.dist)} away` : "a repair shop nearby";
  let html = "";
  if (roadside.role === "choose") {
    html = `<span class="tag">Roadside help</span>
      <div class="big">What's wrong?</div>
      <div class="why">Nexus asks people nearby who can help, and finds the nearest shop that can fix it.</div>
      <div class="choices three">${Object.entries(PROBLEMS).map(([k, p]) => `<button data-act="rs-ask" data-kind="${k}">${p.label}</button>`).join("")}</div>
      <div class="choices one"><button class="ghost" data-act="rs-close">Cancel</button></div>`;
  } else if (roadside.role === "stuck") {
    const h = r.helper;
    const big = r.status === "asking" ? "Asking people nearby…"
      : r.status === "coming" ? `${h.name} is coming to help`
      : r.status === "with" ? `${h.name} will lead you to the shop`
      : r.status === "shop" ? "The shop is sending someone"
      : "You're back on the road";
    const why = r.status === "asking" ? `Pull over to the left and switch on your hazard lights. Nearest help: ${shopText}.`
      : r.status === "coming" ? `${h.name} ${h.skills || ""}. About ${Math.max(1, Math.round((h.len - h.d) / h.speed / 60))} min away. Stay with your ${vlabel}.`
      : r.status === "with" ? `Follow ${h.name} to ${shopText}.`
      : r.status === "shop" ? `No one nearby was free, so ${r.shop ? r.shop.label : "roadside assistance"} has been called to come to you.`
      : last;
    html = `<span class="tag">Roadside help · ${esc(PROBLEMS[r.kind].label)}</span>
      <div class="big">${esc(big)}</div><div class="why">${esc(why)}</div>
      <ol class="rs-log">${r.log.slice(-3).map((l) => `<li>${esc(l.text)}</li>`).join("")}</ol>
      <div class="choices one"><button ${r.status === "done" ? 'class="go"' : ""} data-act="rs-close">${r.status === "done" ? "Continue my trip" : "Hide"}</button></div>`;
  } else if (roadside.step === "ask") {
    const driverName = r.driverName || "Arun";
    html = `<span class="tag">Roadside safety · Secondary-crash alert</span>
      <div class="big">${esc(driverName)} (${esc(vlabel)}) ${esc(PROBLEMS[r.kind].verb)} ${roundDist(roadside.dist)} away</div>
      <div class="why">Stopped on left shoulder of <strong>${esc(placeLabel(r.road))}</strong>. Approaching traffic is warned to shift right. Can you guide them to ${esc(shopText)}?</div>
      <div class="choices"><button class="go" data-act="rs-yes">I can help</button><button data-act="rs-no">Not now</button></div>`;
  } else if (roadside.step === "going") {
    html = `<span class="tag">You're helping</span>
      <div class="big">Head to the ${esc(vlabel)} on ${esc(placeLabel(r.road))}</div>
      <div class="why">Follow the pink line, about ${roundDist(roadside.dist)}. Park safely off the road. Then lead them to ${esc(shopText)}.</div>
      ${mapsLink(directionsUrl(r.at[0], r.at[1], travelMode(me.type)), "Directions in Google Maps")}
      <div class="choices"><button class="go" data-act="rs-there">I'm there</button><button data-act="rs-no">Cancel</button></div>`;
  } else if (roadside.step === "there") {
    html = `<span class="tag">Lead the way</span>
      <div class="big">Ride ahead to ${esc(r.shop ? r.shop.label : "the shop")}</div>
      <div class="why">${r.shop ? `${esc(r.shop.what)}, ${fmtDist(r.shop.dist)} along the pink line.` : ""} Go slowly so they can follow with the ${r.kind === "puncture" ? "flat tyre" : "problem"}.</div>
      ${r.shop ? mapsLink(directionsUrl(r.shop.lat, r.shop.lon, travelMode(me.type)), `Directions to ${esc(r.shop.label)}`) : ""}
      <div class="choices one"><button class="go" data-act="rs-done">We've reached the shop</button></div>`;
  } else if (roadside.step === "done") {
    html = `<span class="tag">Thank you</span><div class="big">You helped a neighbour</div>
      <div class="why">They're at ${esc(r.shop ? r.shop.label : "the shop")}. Nexus will keep asking you when someone close by needs a hand.</div>
      <div class="choices one"><button data-act="rs-close">Close</button></div>`;
  } else {
    html = `<div class="big">No problem</div><div class="why">We've asked other people nearby.</div>
      <div class="choices one"><button data-act="rs-close">Close</button></div>`;
  }
  el.innerHTML = html;
  if (roadside.role !== "choose") speakSheet(el);
}

function roadsideAction(act, t) {
  const r = roadside && roadside.req;
  if (act === "rs-open") { if (me.state === "driving" && !me.stopped) roadside = { role: "choose" }; }
  else if (act === "rs-ask") {
    const req = sim.community.ask(me, t.dataset.kind, { mine: true });
    if (req) {
      roadside = { role: "stuck", req };
      shareIncident(req.at, req.road, "user", "help", req.kind);
      showShop(req.shop);
    } else roadside = null;
  } else if (act === "rs-yes" && r) {
    sim.community.acceptAsUser(r, myPos());
    roadside.step = "going";
    const from = myPos();
    const path = g.route(g.nearestNode(from), g.edges[r.edge].from, (ed) => ed.len) || [];
    const pts = [from, ...path.flatMap((id) => g.edges[id].geom), r.at];
    clearRoadsideMap();
    rsLine = L.polyline(pts, { color: "#c2185b", weight: 5, dashArray: "2 9", lineCap: "round" }).addTo(fxLayer);
    showShop(r.shop);
    map.fitBounds(L.latLngBounds(pts.concat(r.shop ? [[r.shop.lat, r.shop.lon]] : [])).pad(0.3));
  } else if (act === "rs-there" && r) {
    sim.community.userArrived(r);
    roadside.step = "there";
    clearRoadsideMap();
    if (r.shop) {
      const pts = [r.at, ...r.shop.path.flatMap((id) => g.edges[id].geom), [r.shop.lat, r.shop.lon]];
      rsLine = L.polyline(pts, { color: "#c2185b", weight: 5, dashArray: "2 9", lineCap: "round" }).addTo(fxLayer);
      showShop(r.shop);
      map.fitBounds(L.latLngBounds(pts).pad(0.3));
    }
  } else if (act === "rs-done" && r) {
    sim.community.finish(r);
    roadside.step = "done";
    clearRoadsideMap();
  } else if (act === "rs-no") {
    if (r && roadside.role === "helper" && roadside.step === "going" && r.status === "coming") { r.status = "asking"; r.helper = null; r.asked = []; }
    roadside.step = "declined";
    clearRoadsideMap();
  } else if (act === "rs-close") {
    roadside = null;
    clearRoadsideMap();
  }
  render(true);
}

// The busiest main roads in the whole area right now (for "Just see traffic").
function cityTraffic() {
  const byName = new Map();
  let jammed = 0, busy = 0, total = 0, jamLen = 0, slowLen = 0;
  for (const e of g.edges) {
    if (!MAJOR.has(e.type) || e.len < 40) continue;
    const r = sim.ratio[e.id];
    total += e.len;
    if (r >= 0.8) { jammed++; jamLen += e.len; } else if (r >= 0.5) { busy++; slowLen += e.len; }
    if (e.name.startsWith("Unnamed")) continue;
    const x = byName.get(e.name) || { name: e.name, r: 0, slow: 0, ids: [] };
    x.r = Math.max(x.r, r); x.ids.push(e.id);
    if (r >= 0.5) x.slow += e.len;
    byName.set(e.name, x);
  }
  const roads = [...byName.values()].filter((x) => x.r >= 0.5).sort((a, b) => b.slow - a.slow).slice(0, 4);
  const jamShare = total ? jamLen / total : 0, slowShare = total ? (jamLen + slowLen) / total : 0;
  const level = jamShare >= 0.12 ? "heavy" : slowShare >= 0.1 ? "busy" : "clear";
  return { jammed, busy, roads, level, slowShare };
}

// How busy is the road ahead on my route? (first 2 km)
function congestionAhead() {
  let dist = -me.pos, worst = null, slow = 0, total = 0;
  for (let k = me.idx; k < me.route.length && dist < 2000; k++) {
    const e = g.edges[me.route[k]];
    const r = sim.ratio[e.id];
    if (dist + e.len > 0) {
      total += e.len;
      if (r >= 0.5) slow += e.len;
      if (r >= 0.5 && (!worst || r > worst.r)) worst = { r, name: e.name, dist: Math.max(0, dist) };
    }
    dist += e.len;
  }
  if (!worst) return { level: "clear", title: "Clear ahead", text: "No congestion on your route for the next 2 km." };
  const heavy = worst.r >= 0.8;
  return {
    level: heavy ? "heavy" : "busy",
    title: heavy ? `Jam ahead on ${roadLabel(worst.name)}` : `Slow traffic ahead on ${roadLabel(worst.name)}`,
    text: `${worst.dist < 30 ? "Starting here" : `In ${roundDist(worst.dist)}`}. About ${roundDist(slow)} of the next ${roundDist(total)} is slow.${sim.mode === "coordinated" ? " Your route already accounts for it." : ""}`,
  };
}

// ---------------- citizen reports ----------------
// Where am I, as a road position? (the edge I'm on, or the start of my trip)
function myRoadSpot() {
  if (me.state === "driving") return { edge: me.route[me.idx], d: Math.min(g.edges[me.route[me.idx]].len, me.pos + 20) };
  const first = me.suggestion && me.suggestion.path[0];
  return first != null ? { edge: first, d: 10 } : null;
}

function renderReport() {
  const el = $("report");
  if (reporting && reporting.until && sim.t > reporting.until) reporting = null;
  if (!reporting) { el.hidden = true; el.dataset.key = ""; return; }
  el.hidden = false;
  const key = reporting.step + (reporting.text || "");
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = reporting.step === "choose"
    ? `<span class="tag">Report</span>
       <div class="big">What do you see?</div>
       <div class="why">It's marked where you are now. Drivers coming this way are warned and asked to confirm.</div>
       <div class="report-grid">${Object.entries(REPORT_KINDS).map(([k, x]) => `<button data-act="rp-add" data-kind="${k}" class="rk-${k}"><i aria-hidden="true">${x.icon}</i>${x.label}</button>`).join("")}</div>
       <div class="choices one"><button class="ghost" data-act="rp-close">Cancel</button></div>`
    : `<span class="tag">Thank you</span><div class="big">${esc(reporting.title)}</div><div class="why">${esc(reporting.text)}</div>
       ${me.state === "driving" ? "" : `<div class="choices one"><button data-act="rp-close">OK</button></div>`}`;
  if (reporting.step === "done") speakSheet(el, false);
}

function renderConfirm() {
  const el = $("confirm");
  // the city asked me (I'm one of the few riders best placed to see it)
  if (!confirmFor && me.state === "driving" && !me.stopped && !reporting && !roadside && !helpState && !peopleBusy()) {
    for (const r of sim.reports.active()) {
      const a = r.status === "reported" && r.askMe && (r.asked || []).find((x) => x.me && x.answer == null);
      if (a && !asked.has(r.id)) { asked.add(r.id); confirmFor = { r, a, until: sim.t + 60 }; break; }
    }
  }
  // ask once about a hazard someone else reported, just before reaching it
  if (!confirmFor && me.state === "driving" && !me.stopped && !reporting && !roadside && !helpState && !peopleBusy()) {
    const hz = sim.reports.ahead(me, 120);
    if (hz && hz.r.by !== "you" && !asked.has(hz.r.id) && (hz.r.status === "reported" || hz.r.status === "confirmed")) {
      asked.add(hz.r.id);
      confirmFor = { r: hz.r, until: sim.t + 25 };
    }
  }
  if (confirmFor && (sim.t > confirmFor.until || !["reported", "confirmed"].includes(confirmFor.r.status))) confirmFor = null;
  if (!confirmFor) { el.hidden = true; el.dataset.key = ""; return; }
  el.hidden = false;
  const r = confirmFor.r;
  const key = "c" + r.id;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  if (confirmFor.a) {
    const others = r.asked.filter((x) => !x.me).length;
    const trustPct = Math.round((confirmFor.a.trust != null ? confirmFor.a.trust : 0.92) * 100);
    el.className = "confirm asked";
    voice.say(`Quick check. Is there a ${REPORT_KINDS[r.kind].label.toLowerCase()} on ${roadLabel(r.road)}, just ahead?`, { key: "confirm" + r.id, again: 600 });
    el.innerHTML = `<div class="ask-head"><span class="qmark" aria-hidden="true">?</span> Ask the crowd · ${trustPct}% trust score</div>
      <b><i aria-hidden="true" class="rk-${r.kind}">${REPORT_KINDS[r.kind].icon}</i> ${esc(REPORT_KINDS[r.kind].label)} reported on ${esc(roadLabel(r.road))}, ~${roundDist(confirmFor.a.dist)} ahead. Still there?</b>
      <span class="ask-why">Only you + ${others} closest riders were asked (0 spam to others). Your confirmation triggers a <strong>15 km/h two-wheeler voice warning</strong> ahead.</span>
      <div class="choices"><button class="go" data-act="rp-yes">Yes, confirm hazard</button><button data-act="rp-no">No, clear it</button></div>`;
    return;
  }
  el.className = "confirm";
  voice.say(`${REPORT_KINDS[r.kind].label} reported just ahead. Is it still there?`, { key: "confirm" + r.id, again: 600 });
  el.innerHTML = `<b><i aria-hidden="true" class="rk-${r.kind}">${REPORT_KINDS[r.kind].icon}</i> ${esc(REPORT_KINDS[r.kind].label)} reported just ahead. Still there?</b>
    <div class="choices"><button class="go" data-act="rp-yes">Yes</button><button data-act="rp-no">No, it's gone</button></div>`;
}

function reportAction(act, t) {
  if (act === "rp-open") reporting = { step: "choose" };
  else if (act === "rp-close") reporting = null;
  else if (act === "rp-add") {
    const kind = t.closest("[data-kind]").dataset.kind;
    const spot = myRoadSpot();
    if (!spot) { reporting = null; render(true); return; }
    if (kind === "accident") {
      const inc = sim.emergency.incident;
      if (inc && !inc.closed) {
        reporting = { step: "done", title: "Already reported", text: `Help is on the way to the crash on ${placeLabel(inc.road)}.`, until: sim.t + 20 };
      } else {
        const made = sim.emergency.trigger(null, "Serious", { edgeId: spot.edge, d: spot.d });
        if (made) shareIncident(made.at, made.road, "user");
        reporting = { step: "done", title: "Accident reported", text: `An ambulance and police are being sent to ${placeLabel(made ? made.road : "the road")}. If you stop to help, park safely first.`, until: sim.t + 25 };
      }
    } else {
      const r = sim.reports.add(kind, spot.edge, spot.d, "you");
      shareIncident(r.at, r.road, "user", "report", kind);
      const what = REPORT_KINDS[kind].label;
      reporting = { step: "done", title: `${what} reported`,
        text: `On ${placeLabel(r.road)}. Drivers who pass will be asked to confirm it.`, until: sim.t + 20 };
    }
  } else if ((act === "rp-yes" || act === "rp-no") && confirmFor) {
    const r = confirmFor.r;
    if (confirmFor.a) sim.reports.answer(r, confirmFor.a, act === "rp-yes");
    else sim.reports.vote(r.id, act === "rp-yes", "you");
    shareIncident(r.at, r.road, "user", "vote", `${r.kind}:${act === "rp-yes" ? 1 : 0}`);
    confirmFor = null;
    notice = { text: "Thanks", why: r.status === "confirmed" ? `Confirmed. Drivers heading to ${placeLabel(r.road)} are being warned.` : act === "rp-yes" ? "Your confirmation helps warn other drivers." : "Thanks. If others agree, the report is removed.", until: sim.t + 6 };
  }
  render(true);
}

// report markers on the map
const reportLayer = L.layerGroup().addTo(map);
const reportMarkers = new Map();
function drawReports() {
  const live = new Set();
  for (const r of sim.reports.active()) {
    live.add(r.id);
    const cls = `rpin rk-${r.kind} ${r.status}`;
    let m = reportMarkers.get(r.id);
    if (!m) {
      m = L.marker(r.at, { icon: div(cls, REPORT_KINDS[r.kind].icon, 22), zIndexOffset: 1400, keyboard: false }).addTo(reportLayer);
      reportMarkers.set(r.id, m);
    }
    if (m.cls !== cls) { m.setIcon(div(cls, REPORT_KINDS[r.kind].icon, 22)); m.cls = cls; }
    m.bindTooltip(`${REPORT_KINDS[r.kind].label} · ${r.status === "confirmed" ? `confirmed by ${r.yes}` : r.status === "crew" ? "road crew working" : String(r.by).startsWith("phone:") ? "reported by another rider" : r.by === "you" ? "reported by you" : "reported"}`);
  }
  for (const [id, m] of reportMarkers) if (!live.has(id)) { reportLayer.removeLayer(m); reportMarkers.delete(id); }
}

function nearestReport(kind, at, within = 120) {
  let best = null, bd = within;
  for (const r of sim.reports.list) {
    if (r.kind !== kind) continue;
    const d = haversine(r.at, at);
    if (d < bd) { bd = d; best = r; }
  }
  return best;
}

// Rain, blocked roads and roadside requests shared by the control room or other phones.
function onRemote(r) {
  if (!r.kind || r.kind === "crash") return onRemoteCrash(r);
  if (r.kind === "weather") {
    sim.setWeather(r.value);
    notice = r.value === "clear"
      ? { text: "The rain has stopped", why: "Speed advice is back to normal.", until: sim.t + 15 }
      : { text: `${sim.weather.label} has started`, why: "Speed advice is lower. Leave extra braking distance, especially on two-wheelers.", until: sim.t + 20 };
  } else if (r.kind === "block") {
    const hit = g.nearestEdgePoint([r.lat, r.lon], (e) => !e.residential) || g.nearestEdgePoint([r.lat, r.lon]);
    if (!hit) return;
    sim.setBlock(hit.edge.id, 0.3, "A broken-down bus");
    sim.updatePlan();
    const ids = [hit.edge.id, sim.twin(hit.edge)?.id];
    const onRoute = me.route && me.route.slice(me.idx).some((id) => ids.includes(id));
    if (me.state === "planning") { me.suggestion = sim.suggest(me); drawRoutes(); }
    notice = { text: `Broken-down bus on ${placeLabel(hit.edge.name)}`, why: onRoute ? "It's on your route. Move to the right lane when you get there." : "It's not on your route.", until: sim.t + 20 };
  } else if (r.kind === "unblock") {
    for (const b of [...sim.blocks]) if (!sim.community.active().some((q) => b.ids.includes(q.edge))) sim.setBlock(b.edge, 1);
  } else if (r.kind === "report" && REPORT_KINDS[r.value]) {
    const hit = g.nearestEdgePoint([r.lat, r.lon]);
    if (hit) {
      const rep = sim.reports.add(r.value, hit.edge.id, hit.d, "phone:" + r.client);
      // tell this rider: another rider's report, and whether it's on their way
      const ids = rep.ids || [hit.edge.id];
      const onRoute = me.state === "driving" && me.route && me.route.slice(me.idx).some((id) => ids.includes(id));
      const what = REPORT_KINDS[r.value].label;
      notice = { text: `${what} reported on ${placeLabel(rep.road)}`,
        why: `By another rider, ${roundDist(haversine(myPos(), rep.at))} from you. ${onRoute ? "It's on your route." : "It's not on your route."}`, until: sim.t + 15 };
      if (onRoute) voice.say(`${what} reported ahead on ${placeLabel(rep.road)}.`, { key: "rrep" + rep.id, urgent: true });
    }
  } else if (r.kind === "vote") {
    const [kind, yes] = String(r.value).split(":");
    const rep = nearestReport(kind, [r.lat, r.lon]);
    if (rep) sim.reports.vote(rep.id, yes === "1", "phone:" + r.client);
  } else if (r.kind === "report-fix") {
    const rep = nearestReport(r.value, [r.lat, r.lon]);
    if (rep) sim.reports.markFixed(rep.id);
  } else if (r.kind === "help" && PROBLEMS[r.value]) {
    let best = null, bd = Infinity;
    for (const v of sim.vehicles) {
      if (v.isMe || v.state !== "driving" || v.stopped) continue;
      const d = haversine(sim.vehiclePosition(v), [r.lat, r.lon]);
      if (d < bd) { bd = d; best = v; }
    }
    const req = best && sim.community.ask(best, r.value, { remote: true });
    if (req) askMeToHelp(req);
  }
  render(true);
}

function renderNotice() {
  const el = $("notice");
  if (notice && notice.until && sim.t > notice.until) notice = null;
  if (!notice || helpState) { el.hidden = true; el.dataset.key = ""; return; }
  const driving = me.state === "driving";
  // While driving there is nothing to tap: a better route is taken automatically and
  // every message is spoken, then clears by itself.
  if (driving && notice.reroute) {
    me.route = notice.reroute;
    notice = { text: "Route updated", why: `You now avoid the crash on ${placeLabel(notice.road)}.`, until: sim.t + 12 };
    drawRoutes();
  }
  if (driving && !notice.until) notice.until = sim.t + 15;
  el.hidden = false;
  el.classList.toggle("withspeed", driving);
  const key = driving + notice.text + notice.why + !!notice.reroute;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  voice.say(`${notice.text}. ${firstSentence(notice.why)}${notice.reroute ? " Tap to take the new route." : ""}`, { key: "notice:" + notice.text + notice.why, again: 60 });
  el.innerHTML = `<b>${esc(notice.text)}</b><p>${esc(notice.why)}</p>` + (driving ? "" : notice.reroute
    ? `<div class="choices"><button class="go" data-act="reroute-yes">Take new route</button><button data-act="reroute-no">Stay on route</button></div>`
    : `<div class="choices" style="grid-template-columns:1fr"><button data-act="notice-close">OK</button></div>`);
}

// A crash placed by the control room (or another phone) arrives here.
function onRemoteCrash(r) {
  const em = sim.emergency;
  if (em.incident && !em.incident.closed) return;
  const inc = em.trigger([r.lat, r.lon], "Serious");
  if (!inc) return;
  sim.updatePlan();
  const from = me.state === "driving" ? sim.vehiclePosition(me) : g.nodes[me.origin];
  const dist = haversine(from, inc.at);
  const where = placeLabel(inc.road);
  if (me.state === "planning") {
    const before = me.suggestion.path.some((id) => inc.blocked.includes(id));
    me.suggestion = sim.suggest(me);
    drawRoutes();
    notice = before
      ? { text: `Crash reported on ${where}`, why: "Your suggested route has been updated to avoid it.", until: sim.t + 25 }
      : { text: `Crash reported on ${where}`, why: `${roundDist(dist)} from you. It's not on your route.`, until: sim.t + 20 };
  } else if (me.state === "driving") {
    const ahead = me.route.slice(me.idx + 1);
    const onRoute = ahead.some((id) => inc.blocked.includes(id));
    if (onRoute) {
      const cost = sim.costFor(me.type, "pred");
      const avoid = (e) => cost(e) * (inc.blocked.includes(e.id) ? 50 : 1);
      const cur = g.edges[me.route[me.idx]];
      const rest = g.route(cur.to, me.dest, avoid);
      const saves = rest ? sim.pathCost(ahead, cost) - sim.pathCost(rest, cost) : 0;
      notice = rest
        ? { text: `Crash ahead on ${where}`, why: `A new route avoids it${saves > 30 ? ` and saves about ${fmtMinutes(saves)}` : ""}.`,
            reroute: [...me.route.slice(0, me.idx + 1), ...rest], road: inc.road }
        : { text: `Crash ahead on ${where}`, why: "Slow down and follow police directions.", until: sim.t + 30 };
    } else if ($("d-volunteer").checked && dist < 1200) {
      helpState = { step: "ask", dist };
    } else {
      notice = { text: `Crash reported on ${where}`, why: `${roundDist(dist)} from you. It's not on your route.`, until: sim.t + 20 };
    }
  }
  render(true);
}

function renderSpeed() {
  const el = $("speedsign");
  const adv = me.state === "driving" && !me.stopped ? sim.advise(me) : null;
  if (!adv) { el.hidden = true; return; }
  el.hidden = false;
  // my speed next to the suggestion, red when I'm going faster than suggested
  const nowKmh = Math.round((me.sp || 0) * 3.6);
  const over = nowKmh > adv.speed.kmh + 3;
  const key = adv.speed.kmh + adv.speed.why;
  if (el.dataset.key === key) {
    const n = el.querySelector(".now");
    if (n) { n.classList.toggle("over", over); n.querySelector("b").textContent = nowKmh; n.querySelector("em").textContent = over ? "Slow down" : "Good"; }
    return;
  }
  el.dataset.key = key;
  const urgentWhy = /Pothole|Crash|crossing|Waterlogged|blocked|Ambulance|Heavy traffic/.test(adv.speed.why);
  // say the suggested speed once each time it changes (and again for hazards)
  if (urgentWhy || adv.speed.kmh !== lastSpokenKmh) {
    voice.say(`Suggested speed ${adv.speed.kmh} kilometres per hour. ${firstSentence(adv.speed.why)}`, { key: "speed:" + adv.speed.kmh + firstSentence(adv.speed.why).replace(/\d+ m/g, ""), again: 60, maxAge: 3, valid: () => sim.advise(me)?.speed?.text === adv.speed.text });
  }
  lastSpokenKmh = adv.speed.kmh;
  // small: the sign plus one line, so the route stays visible (the reason is spoken and in the title)
  el.title = `${adv.speed.text}. ${adv.speed.why}`;
  el.innerHTML = `<div class="sign" aria-label="Suggested speed ${adv.speed.kmh} km/h">${adv.speed.kmh}<small>km/h</small></div>
    <div class="note"><div class="now${over ? " over" : ""}">You <b>${nowKmh}</b> · <em>${over ? "Slow down" : "Good"}</em></div></div>`;
}

function renderAlert() {
  const el = $("alert");
  // the crashed rider is who the ambulance is coming for: no "move aside" for them
  const myCrash = me.crashed && sim.emergency.incident && sim.emergency.incident.t0 === me.crashed;
  if (myCrash) { el.hidden = true; lastAlert = null; passedForInc = null; passedUntil = 0; return; }
  const incT = sim.emergency.incident ? sim.emergency.incident.t0 : 0;
  const a = me.alert;
  const nowMs = Date.now();
  let show = null;
  if (a && (a.kind === "clear" || a.kind === "hold")) {
    lastAlert = { ...a, until: sim.t + 2 };
    show = a;
  } else if (a && a.kind === "behind") {
    if (passedForInc !== incT) {
      passedForInc = incT;
      passedUntil = nowMs + 4000; // show once for 4 real seconds, never repeat
    }
    if (nowMs < passedUntil) show = a;
    else lastAlert = null;
  } else if (lastAlert && lastAlert.kind !== "behind" && sim.t < lastAlert.until) {
    show = lastAlert;
  } else if (passedForInc === incT && nowMs < passedUntil) {
    show = { kind: "behind" };
  }
  if (!show) { el.hidden = true; el.onclick = null; return; }
  el.hidden = false;
  if (show.kind === "clear") voice.say("Ambulance behind you. Move to the left and slow down.", { key: "amb-clear" + incT, urgent: true, again: 25 });
  else if (show.kind === "hold") voice.say("Stop at the junction. An ambulance is coming through.", { key: "amb-hold" + incT, urgent: true, again: 25 });
  else voice.say("The ambulance has passed. Don't overtake it.", { key: "amb-passed" + incT, again: 120 });
  if (show.kind === "clear") {
    el.onclick = null;
    el.className = "alert";
    el.innerHTML = `<div class="icon">✚</div>
      <div class="big">Move to the left and slow down</div>
      <div class="why">An ambulance is coming up behind you. Let it pass on your right.</div>
      <div class="lanes" aria-hidden="true">
        <div class="ln"><span class="car you">You<i>←</i></span></div>
        <div class="ln"></div>
        <div class="ln clear"><span class="car lane-amb">✚ Ambulance<i>↑</i></span><small>Keep this lane clear</small></div>
      </div>
      <div class="dist">${Math.round(show.gap)}<small> m behind you</small></div>`;
  } else if (show.kind === "hold") {
    el.onclick = null;
    el.className = "alert";
    el.innerHTML = `<div class="icon">✋</div>
      <div class="big">Stop at the junction</div>
      <div class="why">${esc(show.why)}</div>
      <div class="lanes" aria-hidden="true">
        <div class="ln"><span class="car you">You<i>■</i></span></div>
        <div class="ln"></div>
        <div class="ln clear"><span class="car lane-amb">✚ Ambulance<i>→</i></span><small>Crossing lane kept clear</small></div>
      </div>`;
  } else {
    el.className = "alert passed";
    el.onclick = () => { passedUntil = 0; el.hidden = true; };
    el.innerHTML = `<div class="icon">✓</div>
      <div class="big">Ambulance has passed. Don't overtake.</div>
      <div class="why">Thank you for making way. You can rejoin your lane. (Tap to dismiss)</div>`;
  }
}

function renderHelp() {
  renderHelpSheet();
  if (helpState && !$("help").hidden) speakSheet($("help"));
}
function renderHelpSheet() {
  const el = $("help");
  if (!helpState) { el.hidden = true; return; }
  el.hidden = false;
  const inc = sim.emergency.incident;
  const amb = inc && inc.ambulance;
  const ambText = amb && amb.path.length && amb.state === "toScene" ? `The ambulance arrives in about ${fmtMinutes(sim.emergency.ambulanceEta())}.`
    : amb && amb.state === "onScene" ? "The ambulance has arrived." : "An ambulance has been sent.";
  const key = helpState.step + ambText;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  if (helpState.step === "ask") {
    const ambEta = amb && amb.path.length && amb.state === "toScene" ? Math.max(1, Math.round(sim.emergency.ambulanceEta() / 60)) : 6;
    const youEta = Math.max(1, Math.round(helpState.dist / 250));
    const headStart = Math.max(1, ambEta - youEta);
    const ghMin = inc ? Math.max(0, Math.floor((sim.t - inc.t0) / 60)) : 0;
    el.innerHTML = `<span class="tag">First aid needed · Golden Hour ${ghMin}m</span>
      <div class="big">Two-wheeler crash ${roundDist(helpState.dist)} ahead</div>
      <div class="why"><strong>${esc(placeLabel(inc.road))}</strong> · Auto-SOS triggered (Conscious, mild bleeding). You arrive in <strong>~${youEta} min</strong> vs. ambulance in <strong>~${ambEta} min</strong> (<strong>${headStart} min faster</strong> to start care).</div>
      <div class="choices"><button class="go" data-act="help-yes">I can help (~${youEta}m)</button><button data-act="help-no">Not now</button></div>`;
  } else if (helpState.step === "going") {
    el.innerHTML = `<span class="tag">You're responding · Live route</span>
      <div class="big">Park safely, head to ${esc(placeLabel(inc.road))}</div>
      <div class="why">Follow the dashed line (${roundDist(helpState.dist)}). ${ambText} Incoming traffic has been warned to slow down. Keep the helmet on unless breathing is blocked.</div>
      ${inc ? mapsLink(directionsUrl(inc.at[0], inc.at[1], travelMode(me.type)), "Directions in Google Maps") : ""}
      <div class="choices"><button class="go" data-act="help-done">I'm on scene</button><button data-act="help-no">Cancel</button></div>`;
  } else if (helpState.step === "there") {
    el.innerHTML = `<span class="tag">On scene · Trauma bay pre-alerted</span>
      <div class="big">First-aid checklist</div>
      <div class="why">1) Keep rider still &amp; helmet on. 2) Apply gentle pressure to any bleeding. 3) Keep hazard lights on behind you. ${ambText} Hospital has logged you as first responder.</div>
      <div class="choices one"><button class="go" data-act="help-close">Handed over to ambulance</button></div>`;
  } else {
    el.innerHTML = `<div class="big">No problem</div>
      <div class="why">Alert automatically passed to the next closest trained responder.</div>
      <div class="choices one"><button data-act="help-close">Close</button></div>`;
  }
}

// ---------------- actions ----------------
document.addEventListener("click", (e) => {
  const target = e.target.closest ? e.target.closest("[data-act]") : null;
  const act = target && target.dataset.act;
  if (!act) return;
  // "Vehicle problem?" asks the real community (team members' phones)
  if (act === "rs-open" && people) { people.action("pp-ask", target); return; }
  if (act.startsWith("rs-")) { roadsideAction(act, target); return; }
  if (act.startsWith("rp-")) { reportAction(act, target); return; }
  if (act.startsWith("pp-")) { if (people) people.action(act, target); return; }
  if (act === "look") {
    looking = true;
    map.fitBounds([[g.bbox ? g.bbox.s : 11.0, g.bbox ? g.bbox.w : 76.945], [g.bbox ? g.bbox.n : 11.036, g.bbox ? g.bbox.e : 76.99]], { paddingTopLeft: [0, 120], paddingBottomRight: [0, 160] });
    voice.say((() => { const c = cityTraffic(); return c.roads.length ? `Busiest road right now: ${c.roads[0].name}.` : "Main roads are moving well."; })(), { key: "look" + Date.now() });
    drawRoutes(); drawWorld(); render(true); return;
  }
  if (act === "look-exit") {
    looking = false;
    map.setView(g.nodes[me.origin], 15);
    drawRoutes(); drawWorld(); render(true); return;
  }
  if (act === "look-road") {
    const ids = g.edges.filter((e) => e.name === target.dataset.name).flatMap((e) => e.geom);
    if (ids.length) map.fitBounds(L.latLngBounds(ids).pad(0.2), { maxZoom: 17, paddingTopLeft: [0, 120], paddingBottomRight: [0, 200] });
    return;
  }
  if (act === "traffic") {
    trafficUntil = trafficOn() ? 0 : Date.now() + TRAFFIC_SHOW_MS;
    if (trafficOn() && me.state === "driving") { const c = congestionAhead(); voice.say(`${c.title}. ${firstSentence(c.text)}`, { key: "traffic" + Date.now(), urgent: true }); }
    drawWorld(); render(true); return;
  }
  if (act === "voice") {
    voice.setOn(!voice.on);
    if (voice.on) { lastSpokenKmh = null; $("speedsign").dataset.key = ""; } // say the current speed again
    if (voice.on) voice.say(me.state === "driving" ? "Voice guidance on." : "Voice guidance on. I'll speak turns, speed and warnings while you ride.", { key: "voice-on" + Date.now(), urgent: true });
    render(true); return;
  }
  if (act === "type") {
    myType = target.dataset.type;
    me.type = myType;
    me.suggestion = sim.suggest(me);
    drawRoutes();
    render(true);
    return;
  }
  if (act === "reroute-yes") { me.route = notice.reroute; notice = { text: "Route updated", why: `You now avoid the crash on ${placeLabel(notice.road)}.`, until: sim.t + 12 }; drawRoutes(); render(true); return; }
  if (act === "reroute-no" || act === "notice-close") { notice = null; render(true); return; }
  if (act === "take" || act === "keep") arrivedSpoken = false;
  if (act === "take") choose(true);
  if (act === "keep") choose(false);
  if (act === "again") startTrip();
  if (act === "pick-from" || act === "pick-to") { picking = { which: act === "pick-to" ? "to" : "from", map: false }; render(true); return; }
  if (act === "pick-cancel") { picking = null; render(true); return; }
  if (act === "pick-map" && picking) { picking.map = true; render(true); return; }
  if (act === "pick-place" && picking) { setEnd(picking.which, PLACES[+target.dataset.i]); return; }
  if (act === "swap") {
    const a = { ...HOME }, b = { ...WORK };
    Object.assign(HOME, b); Object.assign(WORK, a);
    updatePins(); startTrip(); return;
  }
  if (act === "help-yes") {
    helpState.step = "going";
    const inc = sim.emergency.incident;
    const from = me.state === "driving" ? sim.vehiclePosition(me) : g.nodes[me.origin];
    const path = g.route(g.nearestNode(from), inc.edge.from, (ed) => ed.len) || [];
    const pts = [from, ...path.flatMap((id) => g.edges[id].geom), inc.at];
    helpLine = L.polyline(pts, { color: "#d62839", weight: 5, dashArray: "2 9", lineCap: "round" }).addTo(fxLayer);
    map.fitBounds(L.latLngBounds(pts).pad(0.3));
  }
  if (act === "help-done") helpState.step = "there";
  if (act === "help-no") { helpState.step = "declined"; if (helpLine) { fxLayer.removeLayer(helpLine); helpLine = null; } }
  if (act === "help-close") { helpState = null; if (helpLine) { fxLayer.removeLayer(helpLine); helpLine = null; } }
  render(true);
});

const closeDemo = () => { $("presenter").classList.remove("open"); $("demo-toggle").setAttribute("aria-expanded", "false"); };
$("d-trip").addEventListener("click", () => { if (typeof cancelImpactCountdown === "function") cancelImpactCountdown(); startTrip(); closeDemo(); });
$("demo-toggle").addEventListener("click", () => { $("presenter").classList.add("open"); $("demo-toggle").setAttribute("aria-expanded", "true"); });
$("demo-close").addEventListener("click", closeDemo);
["d-ambulance", "d-witness", "d-crash", "d-impact", "d-help", "d-flat", "d-ask"].forEach((id) => $(id).addEventListener("click", closeDemo));
$("d-ask").addEventListener("click", demoAsk);

// Demo: I crash. The crash is detected, and the ambulance and police are called to where I am.
$("d-crash").addEventListener("click", () => {
  if (me.state !== "driving" || me.stopped) { notice = { text: "Start driving first", why: "Then try the accident.", until: sim.t + 8 }; render(true); return; }
  const e = g.edges[me.route[me.idx]];
  const made = sim.emergency.trigger(null, "Serious", { edgeId: e.id, d: Math.max(1, Math.min(e.len - 1, me.pos)) });
  if (!made) { notice = { text: "A crash is already being handled", why: "Wait for it to clear, then try again.", until: sim.t + 8 }; render(true); return; }
  me.stopped = true; me.sideTarget = 2.5; me.crashed = made.t0;
  shareIncident(made.at, made.road, "user");
  sim.updatePlan();
  notice = { text: "Accident detected: help is coming", why: `An ambulance and the police have been called to your location on ${placeLabel(made.road)}. Stay where you are; they can see you on the map.`, until: sim.t + 60 };
  voice.say("Accident detected. An ambulance and the police have been called to your location. Stay where you are.", { key: "mycrash" + made.t0, urgent: true });
  if (people) people.crashAlert();
  render(true);
});

// Demo: Ravi, a community rider ahead of me, sees a crash and reports it. I'm warned to
// change lanes; the ambulance and police are sent and pull up at the scene.
$("d-witness").addEventListener("click", () => {
  if (me.state !== "driving" || me.stopped) { notice = { text: "Start driving first", why: "Then a crash is reported on the road ahead of you.", until: sim.t + 8 }; render(true); return; }
  // put the crash on a main road 400 m to 2 km ahead, so the new route is clearly different
  let ahead = g.edges[me.route[me.idx]].len - me.pos, k = me.idx + 1, pick = null, pickAhead = 0;
  for (; k < me.route.length - 1 && ahead < 2000; k++) {
    const x = g.edges[me.route[k]];
    if (ahead >= 400 && !x.residential && !x.name.startsWith("Unnamed") && x.len > 50) { pick = k; pickAhead = ahead; break; }
    if (pick == null && ahead >= 600) { pick = k; pickAhead = ahead; }
    ahead += x.len;
  }
  if (pick == null) pick = Math.min(me.idx + 1, me.route.length - 1), pickAhead = ahead;
  if (pick === me.idx) return;
  ahead = pickAhead;
  const e = g.edges[me.route[pick]];
  const made = sim.emergency.trigger(null, "Serious", { edgeId: e.id, d: e.len / 2 });
  if (!made) { notice = { text: "A crash is already being handled", why: "Wait for it to clear, then try again.", until: sim.t + 8 }; render(true); return; }
  shareIncident(made.at, made.road, "user");
  sim.updatePlan();
  const who = (people && people.witness(made.at, "Ravi", placeLabel(made.road))) || "A rider";
  const where = placeLabel(made.road);
  // take a new route that avoids the crash, straight away: nothing to tap while driving
  const cost = sim.costFor(me.type, "pred");
  const stretch = new Set(made.blocked);
  for (const x of g.edges) if (x.name === made.road && !x.name.startsWith("Unnamed") && haversine(g.pointAt(x, x.len / 2), made.at) < 350) stretch.add(x.id);
  const avoid = (x) => cost(x) * (stretch.has(x.id) ? 50 : 1);
  const rest = g.route(g.edges[me.route[me.idx]].to, me.dest, avoid);
  const clear = rest && !rest.some((id) => made.blocked.includes(id));
  if (clear) {
    oldRoute = { path: me.route.slice(me.idx), until: sim.t + 90 };
    me.route = [...me.route.slice(0, me.idx + 1), ...rest];
    drawRoutes();
    // zoom out for a moment so the old route, the crash and the new route are all in view
    const pts = [...oldRoute.path, ...rest].flatMap((id) => g.edges[id].geom);
    map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 16 });
    overview = sim.t + 20;
  }
  notice = clear
    ? { text: `${who} reported a crash ahead on ${where}`, why: `New route taken to avoid it. Ambulance and police are on the way.`, until: sim.t + 30 }
    : { text: `${who} reported a crash ahead on ${where}`, why: `There's no way around it. Slow down and follow police directions.`, until: sim.t + 30 };
  voice.say(clear ? `${who} reported a crash ahead on ${where}. Taking a new route to avoid it.` : `${who} reported a crash ahead on ${where}. Slow down.`, { key: "witness" + made.t0, urgent: true });
  render(true);
});

// Demo: a car near me gets a flat tyre and the community (me included) is asked to help.
$("d-flat").addEventListener("click", () => {
  const from = myPos();
  const mine = new Set((me.route || me.suggestion.path).slice(me.idx || 0));
  let best = null, bd = Infinity;
  for (const v of sim.vehicles) {
    if (v.isMe || v.state !== "driving" || v.stopped || v.type !== "car") continue;
    if (mine.has(v.route[v.idx])) continue;
    // prefer a car on a main road ("highway") around 300-800 m away
    const main = MAJOR.has(g.edges[v.route[v.idx]].type) ? 0 : 400;
    const d = haversine(sim.vehiclePosition(v), from);
    const score = Math.abs(d - 500) + main;
    if (d > 150 && score < bd) { bd = score; best = v; }
  }
  const req = best && sim.community.ask(best, "puncture");
  if (!req) { notice = { text: "No nearby car found", why: "Start a trip or try again in a moment.", until: sim.t + 8 }; render(true); return; }
  shareIncident(req.at, req.road, "user", "help", "puncture");
  askMeToHelp(req);
});

$("d-ambulance").addEventListener("click", () => {
  if (me.state !== "driving" || me.stopped) { notice = { text: "Start driving first", why: "Then an ambulance will approach behind you.", until: sim.t + 8 }; render(true); return; }
  // crash ~700 m ahead on my route; ambulance starts ~300 m behind me on the same road
  let ahead = g.edges[me.route[me.idx]].len - me.pos, k = me.idx + 1;
  while (k < me.route.length - 1 && ahead < 700) { ahead += g.edges[me.route[k]].len; k++; }
  if (k >= me.route.length) k = me.route.length - 1;
  if (k === me.idx) { notice = { text: "Too close to destination", why: "Start a new trip to test the ambulance alert.", until: sim.t + 8 }; render(true); return; }
  let idx = me.idx, pos = me.pos - 300;
  while (pos < 0 && idx > 0) { idx--; pos += g.edges[me.route[idx]].len; }
  pos = Math.max(0, pos);
  const crashEdge = g.edges[me.route[k]];
  const made = sim.emergency.trigger(null, "Serious", {
    edgeId: crashEdge.id, d: crashEdge.len / 2,
    ambulancePlan: { path: me.route.slice(idx, k + 1), pos },
  });
  if (!made) { notice = { text: "A crash is already being handled", why: "Wait for it to clear, then try again.", until: sim.t + 8 }; render(true); return; }
  shareIncident(made.at, made.road, "user");
  render(true);
});

$("d-help").addEventListener("click", () => {
  const from = me.state === "driving" ? sim.vehiclePosition(me) : g.nodes[me.origin];
  const onRoute = new Set((me.route || me.suggestion.path).flatMap((id) => [g.edges[id].from, g.edges[id].to]));
  let spot = null;
  for (let i = 0; i < g.nodes.length && !spot; i++) {
    const d = haversine(from, g.nodes[i]);
    if (d > 350 && d < 550 && !onRoute.has(i) && majorNode(i)) spot = g.nodes[i];
  }
  if (!spot) { notice = { text: "No nearby junction found", why: "Move along your route and try again.", until: sim.t + 8 }; render(true); return; }
  const made = sim.emergency.trigger(spot, "Serious");
  if (!made) { notice = { text: "A crash is already being handled", why: "Wait for it to clear, then try again.", until: sim.t + 8 }; render(true); return; }
  shareIncident(made.at, made.road, "user");
  helpState = { step: "ask", dist: haversine(from, made.at) };
  render(true);
});

$("d-volunteer").addEventListener("change", () => render(true));
document.querySelectorAll(".speed button").forEach((b) => b.addEventListener("click", () => {
  speed = +b.dataset.speed;
  document.querySelectorAll(".speed button").forEach((x) => x.classList.toggle("on", x === b));
}));

// ---------------- the real community (team members' phones) ----------------
const myLatLng = () => (me.state === "driving" ? sim.vehiclePosition(me) : me.state === "done" ? WORK.at : g.nodes[me.origin]);
people = initPeople({
  map, $, voice, myLatLng,
  getPresence: () => {
    const p = myLatLng();
    const e = me.state === "driving" ? g.edges[me.route[me.idx]] : null;
    return { lat: p[0], lon: p[1], road: e ? (e.name.startsWith("Unnamed") ? "a side road" : e.name) : me.state === "done" ? WORK.area : HOME.area, vehicle: me.type,
      status: me.stopped ? "stranded" : me.state === "driving" ? "riding" : me.state === "done" ? "arrived" : "about to ride" };
  },
  shopFor: (problem) => sim.community.shopFor(problem, me.type, myLatLng()),
  stop: () => {
    if (me.state !== "driving" || me.stopped) return;
    me.stopped = true; me.sideTarget = 2.5;
    sim.setBlock(me.route[me.idx], 0.6, `A ${VEHICLE_TYPES[me.type].label.toLowerCase()} waiting for help`);
  },
  resume: () => {
    if (!me.stopped) return;
    me.stopped = false;
    sim.setBlock(me.route[me.idx], 1);
  },
  routeLine: (from, to) => {
    const path = g.route(g.nearestNode(from), g.nearestNode(to), (e) => e.len) || [];
    return [from, ...path.flatMap((id) => g.edges[id].geom), to];
  },
  // a road point between min and max metres from p (for sample community members)
  pointNear: (p, min, max) => {
    const n = g.nodes.length;
    for (let k = 0; k < 400; k++) {
      const i = Math.floor(Math.random() * n);
      if (!g.out[i].length || !g.inc[i].length) continue;
      const d = haversine(p, g.nodes[i]);
      if (d >= min && d <= max) return g.nodes[i];
    }
    return null;
  },
  vehicleSvg: (type) => (VEHICLE_SVG[type] || VEHICLE_SVG.car).svg,
  render: () => render(true),
  setNotice: (n) => { notice = { text: n.text, why: n.why || "", until: sim.t + (n.until || 8) * Math.max(1, speed) }; },
  otherSheetOpen: () => !!(roadside || helpState || reporting || confirmFor || picking),
});

// ---------------- loop ----------------
newWorld();
listenForIncidents(onRemote);
$("loading").hidden = true;
let last = performance.now(), acc = 0, lastRoute = 0, lastUi = 0;
function frame(now) {
  const real = Math.min(0.1, (now - last) / 1000);
  last = now;
  // the user's own decision pauses nothing: the city keeps moving while they read
  // Finer step size (0.05 s) eliminates jerky jumps at 1x, 3x, and 6x speeds
  acc += real * speed;
  let n = 0;
  while (acc >= 0.05 && n < 24) { sim.step(0.05); acc -= 0.05; n++; }
  if (acc > 0.25) acc = 0.25;
  try {
    drawWorld(real);
    if (now - lastRoute > 1000) { drawRoutes(); drawReports(); lastRoute = now; }
    if (now - lastUi > 250) { render(false); lastUi = now; }
  } catch (err) {
    console.error(err.stack);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.debugSim = () => ({ sim, me, map, drawWorld, voice, cameras });

// Auto-crash detection (DeviceMotion impact > 28 m/s^2 or demo button) with 10s cancel countdown
let _impactTimer = null;
function cancelImpactCountdown() {
  if (_impactTimer) { clearInterval(_impactTimer); _impactTimer = null; }
  const b = document.getElementById("impact-sos-banner");
  if (b) b.remove();
}
function triggerImpactCountdown() {
  if (_impactTimer) return;
  if (me.state !== "driving" || me.stopped) {
    notice = { text: "Start driving first", why: "Then simulate an impact for the 10-second Auto-SOS.", until: sim.t + 8 };
    render(true);
    return;
  }
  if (sim.emergency.incident && !sim.emergency.incident.closed) {
    notice = { text: "A crash is already being handled", why: "Wait for it to clear, then try again.", until: sim.t + 8 };
    render(true);
    return;
  }
  let sec = 10;
  const banner = document.createElement("button");
  banner.id = "impact-sos-banner";
  banner.style.cssText = "position:fixed;bottom:76px;left:50%;transform:translateX(-50%);z-index:9999;background:#dc2626;color:#fff;border:2px solid #fca5a5;border-radius:12px;padding:12px 18px;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,.45);cursor:pointer;";
  document.body.appendChild(banner);
  banner.onclick = cancelImpactCountdown;
  voice.say("Impact detected. Sending emergency SOS in 10 seconds. Tap to cancel.", { key: "impact-sos" + Math.floor(Date.now() / 15000), urgent: true });
  const update = () => {
    banner.textContent = `Impact detected! Auto-SOS in ${sec}s — Tap to Cancel`;
    if (sec <= 0) {
      cancelImpactCountdown();
      $("d-crash").click();
    }
    sec -= 1;
  };
  update();
  _impactTimer = setInterval(update, 1000);
}
if ($("d-impact")) $("d-impact").addEventListener("click", triggerImpactCountdown);
if (typeof window !== "undefined" && "DeviceMotionEvent" in window) {
  window.addEventListener("devicemotion", (e) => {
    const a = e.accelerationIncludingGravity;
    if (!a) return;
    const mag = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
    if (mag > 28) triggerImpactCountdown();
  });
}
