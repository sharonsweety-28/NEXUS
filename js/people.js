// The real community: people's phones see each other, ask for help and message each other.
//
// There is no group to join. Anyone with the app (a name, and optionally what they can help with)
// can be reached in two ways:
//   - Nearby now: everyone within 2 km of where they are right now, wherever they live.
//     Someone from Race Course who is in Peelamedu today helps, and is helped, in Peelamedu.
//   - My people: people you added (team, family, friends). They get your help request wherever
//     they are in the city, and you get theirs. Adding someone works both ways.
// Someone who is stranded (flat tyre, breakdown, out of fuel...) taps "Ask for help": those phones
// buzz, beep and show the request. Anyone can reply "I'm coming" (and gets a line to the person on
// their map), say they can't, or message them.
//
// It runs through the local server (tools/serve.py, /api/community): all phones on the same Wi-Fi.
// Positions are each phone's position in the simulation. Real GPS and system notifications need
// an https page, which a phone on plain Wi-Fi doesn't get.

import { haversine } from "./graph.js";
import { directionsUrl, searchUrl, travelMode, mapsLink } from "./gmaps.js";

const STORE = "sangam-person";
const POLL_MS = 1500;
export const NEAR = 2000; // metres: "nearby now"
export const SKILLS = {
  tyre: "Can change a tyre",
  mechanic: "Mechanic",
  shops: "Knows the repair shops here",
  firstaid: "First aid",
  fuel: "Can bring fuel",
};
export const NEEDS = {
  puncture: { label: "Flat tyre", icon: "🛞", shop: "puncture" },
  breakdown: { label: "Breakdown", icon: "🔧", shop: "breakdown" },
  fuel: { label: "Out of fuel", icon: "⛽", shop: "fuel" },
  accident: { label: "Accident", icon: "🚑", shop: null },
  other: { label: "Need a hand", icon: "🙋", shop: null },
};
const QUICK = {
  helper: ["On my way", "Where exactly are you?", "Stay safe, off the road", "Can't come, sorry"],
  stranded: ["Thank you!", "Where are you now?", "I'm by the side of the road", "Please hurry"],
  chat: ["Hi, are you nearby?", "Can you help?", "Thanks!", "On my way"],
};

// Sample community members, so the demo works with one phone. They ride around near you,
// and when you ask for help the nearest one comes to you.
const SAMPLES = [
  { name: "Ravi", vehicle: "two", skills: ["tyre", "mechanic"] },
  { name: "Priya", vehicle: "car", skills: ["firstaid", "shops"] },
  { name: "Karthik", vehicle: "auto", skills: ["fuel", "shops"] },
  { name: "Meena", vehicle: "two", skills: ["tyre"] },
];
const along = (pts, d) => {
  for (let i = 1; i < pts.length; i++) {
    const seg = haversine(pts[i - 1], pts[i]);
    if (d <= seg && seg > 0) { const f = d / seg; return { p: [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f], a: pts[i - 1], b: pts[i] }; }
    d -= seg;
  }
  const n = pts.length; return { p: pts[n - 1], a: pts[Math.max(0, n - 2)], b: pts[n - 1], end: true };
};
const lineLen = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += haversine(pts[i - 1], pts[i]); return s; };
const bearing = (a, b) => (Math.atan2((b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180), b[0] - a[0]) * 180) / Math.PI;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmtDist = (m) => (m == null ? "" : m < 30 ? "right here" : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);
const away = (m) => (m != null && m < 30 ? "right next to you" : `${fmtDist(m)} from you`);
const initial = (n) => (String(n || "?").trim()[0] || "?").toUpperCase();
const COLORS = ["#1a73e8", "#0f9d58", "#f4511e", "#8e24aa", "#00897b", "#c0ca33", "#6d4c41", "#3949ab"];
const colorOf = (id) => COLORS[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const ago = (t) => { const s = Math.max(0, Math.round(Date.now() / 1000 - t)); return s < 10 ? "just now" : s < 60 ? `${s} s ago` : `${Math.floor(s / 60)} min ago`; };

// One person per phone. To try several "phones" on one laptop, open user.html?member=2, ?member=3...
const slot = typeof location !== "undefined" ? new URLSearchParams(location.search).get("member") : null;
const KEY = slot ? `${STORE}:${slot.slice(0, 12)}` : STORE;
function loadMe() {
  try { const p = JSON.parse(localStorage.getItem(KEY)); if (p && p.id) return { circle: [], ...p }; } catch { /* ignore */ }
  return { id: "p" + Math.random().toString(36).slice(2, 10), name: "", skills: [], circle: [] };
}

// ---------------- the connection (shared by the phone and the control room) ----------------
export class PeopleLink {
  constructor({ getPresence, onEvents }) {
    this.me = loadMe();
    this.getPresence = getPresence;
    this.onEvents = onEvents;
    this.members = new Map();
    this.since = 0;
    this.first = true;
    this.online = false;
    this.lastOk = 0;
    this.timer = null;
  }
  get joined() { return !!this.me.name; }
  save(p) { Object.assign(this.me, p); localStorage.setItem(KEY, JSON.stringify(this.me)); }
  start() { if (!this.timer) { this.sync(); this.timer = setInterval(() => this.sync(), POLL_MS); } }

  async sync() {
    if (!this.joined && !this.me.watcher) return;
    try {
      const res = await fetch("api/community/sync", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ me: { ...this.me, ...this.getPresence() }, since: this.since }),
      });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      this.online = true; this.lastOk = Date.now();
      this.members = new Map(data.members.filter((m) => m.id !== this.me.id && m.status !== "control room").map((m) => [m.id, m]));
      const evs = data.events || [];
      for (const e of evs) this.since = Math.max(this.since, e.id);
      if (evs.length || this.first) this.onEvents(evs, this.first);
      this.first = false;
    } catch {
      this.online = Date.now() - this.lastOk < 6000;
    }
  }

  async send(type, data = {}) {
    const body = { type, from: this.me.id, fromName: this.me.name, ...data };
    try {
      const res = await fetch("api/community/event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(res.status);
      const e = await res.json();
      this.sync();
      return e;
    } catch {
      return null;
    }
  }
}

// Turns the event stream into help requests and private conversations.
export class PeopleState {
  constructor(myId) { this.myId = myId; this.requests = new Map(); this.dms = new Map(); this.all = []; this.allUnread = 0; this.seen = new Set(); }
  apply(e) {
    if (!e || this.seen.has(e.id)) return; // the same event can arrive twice (sent here, then synced)
    this.seen.add(e.id);
    if (e.type === "help") {
      this.requests.set(String(e.id), { id: String(e.id), from: e.from, fromName: e.fromName, problem: e.problem, text: e.text, lat: e.lat, lon: e.lon, road: e.road, shop: e.shop, time: e.time, status: "open", circle: e.circle || [], coming: new Map(), cant: new Map(), msgs: [] });
      return;
    }
    if (e.type === "msg" && e.all) {
      this.all.push(e);
      if (e.from !== this.myId) this.allUnread++;
      return;
    }
    if (e.type === "msg" && e.to) {
      const peer = e.from === this.myId ? e.to : e.from;
      if (!this.dms.has(peer)) this.dms.set(peer, { peer, name: e.from === this.myId ? "" : e.fromName, msgs: [], unread: 0 });
      const t = this.dms.get(peer);
      if (e.from !== this.myId) t.name = e.fromName;
      t.msgs.push(e);
      if (e.from !== this.myId) t.unread++;
      return;
    }
    const q = this.requests.get(e.request);
    if (!q) return;
    if (e.type === "coming") { q.coming.set(e.from, { name: e.fromName, time: e.time, reached: e.text === "reached" }); q.cant.delete(e.from); }
    else if (e.type === "cantcome") { q.cant.set(e.from, e.fromName); q.coming.delete(e.from); }
    else if (e.type === "msg") q.msgs.push(e);
    else if (e.type === "resolved") q.status = "resolved";
    else if (e.type === "cancel") q.status = "cancelled";
  }
  summary(members = []) {
    return [...this.requests.values()].reverse().slice(0, 6).map((q) => {
      const who = audience(q, members);
      return {
        fromName: q.fromName, problemLabel: (NEEDS[q.problem] || NEEDS.other).label, road: q.road, time: q.time, status: q.status,
        coming: [...q.coming.values()].map((c) => c.name), msgs: q.msgs.length, circleN: who.circle.length, nearN: who.near.length, lat: q.lat, lon: q.lon,
      };
    });
  }
}

// Two people are each other's "people" if either added the other.
export const linked = (a, b) => (a.circle || []).includes(b.id) || (b.circle || []).includes(a.id);
// Who a help request reaches among the members online: their people (anywhere) and anyone near the spot.
export function audience(q, members) {
  const from = { id: q.from, circle: q.circle };
  const circle = [], near = [];
  for (const m of members) {
    if (m.id === q.from) continue;
    if (linked(from, m)) circle.push(m);
    else if (m.lat != null && q.lat != null && haversine([m.lat, m.lon], [q.lat, q.lon]) <= NEAR) near.push(m);
  }
  return { circle, near };
}

// Control room: watch the community without being a member.
export function watchCommunity() {
  const link = new PeopleLink({ getPresence: () => ({ status: "control room" }), onEvents: (evs) => evs.forEach((e) => state.apply(e)) });
  link.me = { id: "control-room", name: "Control room", skills: [], watcher: true };
  const state = new PeopleState(link.me.id);
  link.start();
  return () => { const members = [...link.members.values()]; return { members, requests: state.summary(members) }; };
}

// ---------------- the phone UI ----------------
// ctx: { map, $, voice, getPresence, myLatLng, shopFor(problem), stop(problem), resume(), routeLine(from, to), render, setNotice }
export function initPeople(ctx) {
  const { map, $ } = ctx;
  const link = new PeopleLink({ getPresence: ctx.getPresence, onEvents });
  let state = new PeopleState(link.me.id);
  let view = null; // null | "join" | "list" | "ask" | "request" | "chat"
  let openReq = null, openPeer = null, askNeed = null, afterName = null;
  const audienceNow = (q) => (q ? audience(q, allMembers()) : { circle: [], near: [] });
  let sos = null; // incoming request shown full-screen
  let myReq = null; // my open request id
  let going = null; // request id I'm going to
  let unseen = 0;
  const seenAlerts = new Set();
  const layer = L.layerGroup().addTo(map);
  const markers = new Map();
  let goLine = null, reqMarker = null;
  let audio = null;
  const samples = new Map();
  let lastTick = Date.now(), fakeId = 0;
  const allMembers = () => [...link.members.values(), ...samples.values()];
  const getMember = (id) => link.members.get(id) || samples.get(id);
  function seedSamples() {
    if (samples.size || !ctx.pointNear) return;
    const me = myPos();
    SAMPLES.forEach((s, i) => {
      const at = ctx.pointNear(me, 300 + i * 250, 700 + i * 300);
      if (!at) return;
      const m = { id: "sample-" + (i + 1), ...s, sample: true, status: "riding nearby", lat: at[0], lon: at[1], deg: 0, mode: "roam", path: null, d: 0 };
      samples.set(m.id, m);
      roam(m);
    });
  }
  function roam(m) {
    const to = ctx.pointNear([m.lat, m.lon], 250, 700) || myPos();
    m.path = ctx.routeLine([m.lat, m.lon], to); m.d = 0; m.mode = "roam";
  }
  function tickSamples() {
    const now = Date.now(), dt = Math.min(1, (now - lastTick) / 1000); lastTick = now;
    seedSamples();
    for (const m of samples.values()) {
      if (m.mode === "there" || !m.path || m.path.length < 2) continue;
      m.d += (m.mode === "coming" ? 14 : 7) * dt;
      const r = along(m.path, m.d);
      m.lat = r.p[0]; m.lon = r.p[1];
      if (haversine(r.a, r.b) > 1) m.deg = bearing(r.a, r.b);
      if (r.end) {
        if (m.mode === "coming") arrive(m);
        else { if (haversine([m.lat, m.lon], myPos()) > 2200) { const at = ctx.pointNear(myPos(), 300, 1200); if (at) { m.lat = at[0]; m.lon = at[1]; } } roam(m); }
      }
    }
  }
  const fake = (e) => ({ id: "f" + ++fakeId, time: Date.now() / 1000, ...e });
  function samplesRespond(rid) {
    const q = state.requests.get(rid);
    if (!q) return;
    const fits = { puncture: "tyre", breakdown: "mechanic", fuel: "fuel", accident: "firstaid" }[q.problem];
    const list = [...samples.values()].map((m) => ({ m, d: haversine([m.lat, m.lon], myPos()) - (m.skills.includes(fits) ? 600 : 0) })).sort((a, b) => a.d - b.d);
    if (!list.length) return;
    const helper = list[0].m, busy = list[1] && list[1].m;
    setTimeout(() => {
      const cur = state.requests.get(rid);
      if (!cur || cur.status !== "open" || myReq !== rid) return;
      helper.mode = "coming"; helper.status = "coming to help"; helper.req = rid;
      helper.path = ctx.routeLine([helper.lat, helper.lon], myPos()); helper.d = 0;
      onEvents([fake({ type: "coming", request: rid, from: helper.id, fromName: helper.name })], false);
    }, 4000);
    if (busy) setTimeout(() => { if (myReq === rid) onEvents([fake({ type: "cantcome", request: rid, from: busy.id, fromName: busy.name })], false); }, 7000);
  }
  function arrive(m) {
    m.mode = "there"; m.status = "with you";
    onEvents([fake({ type: "coming", request: m.req, from: m.id, fromName: m.name, text: "reached" })], false);
  }
  function samplesRelease() { for (const m of samples.values()) if (m.mode !== "roam") { m.req = null; m.status = "riding nearby"; roam(m); } }

  function sendAll(text) {
    send("msg", { all: true, text });
    const s = [...samples.values()].sort((a, b) => haversine([a.lat, a.lon], myPos()) - haversine([b.lat, b.lon], myPos()))[0];
    if (s) setTimeout(() => onEvents([fake({ type: "msg", all: true, from: s.id, fromName: s.name, text: "Seen it. I'm nearby if anyone needs me." })], false), 3500);
  }

  // ---- events ----
  function onEvents(evs, first) {
    for (const e of evs) {
      state.apply(e);
      if (first || e.from === link.me.id) continue;
      const fresh = Date.now() / 1000 - e.time < 120;
      if (!fresh) continue;
      if (e.type === "help") { /* shown from render(), only if it's meant for me */ }
      else if (e.type === "msg" && e.all) {
        if (view !== "all") { unseen++; ping(1); ctx.setNotice({ text: `📣 ${e.fromName} to everyone`, why: e.text, until: 10 }); }
        ctx.voice.say(`${e.fromName} to everyone: ${e.text}`, { key: "all" + e.id });
      }
      else if (e.type === "msg" && e.to === link.me.id) {
        if (!(view === "chat" && openPeer === e.from)) { unseen++; ping(1); ctx.setNotice({ text: `💬 ${e.fromName}`, why: e.text, until: 10, open: { peer: e.from } }); }
        ctx.voice.say(`Message from ${e.fromName}. ${e.text}`, { key: "dm" + e.id });
      } else if (e.request && e.request === myReq) {
        if (e.type === "coming") { ping(2); ctx.setNotice({ text: `${e.fromName} ${e.text === "reached" ? "has reached you" : "is coming to help"}`, why: e.text === "reached" ? "" : "You can message them from the Community screen.", until: 12 }); ctx.voice.say(`${e.fromName} ${e.text === "reached" ? "has reached you" : "is coming to help you"}.`, { key: "coming" + e.id, urgent: true }); }
        else if (e.type === "msg") { if (!(view === "request" && openReq === myReq)) { unseen++; ping(1); } ctx.voice.say(`${e.fromName} says: ${e.text}`, { key: "rm" + e.id }); }
      } else if (e.type === "msg" && e.request && e.request === going && !(view === "request" && openReq === going)) {
        unseen++; ping(1); ctx.voice.say(`${e.fromName} says: ${e.text}`, { key: "rm" + e.id });
      } else if ((e.type === "resolved" || e.type === "cancel") && e.request !== myReq) {
        const q = state.requests.get(e.request);
        if (q && (sos && sos.id === q.id)) sos = null;
        if (going === e.request) { going = null; clearGo(); }
        if (q) ctx.setNotice({ text: e.type === "resolved" ? `${q.fromName} is sorted` : `${q.fromName} cancelled the request`, why: e.type === "resolved" ? "Thanks to everyone who helped." : "", until: 8 });
      }
    }
    if (first) {
      // reopen my own unfinished request after a reload
      for (const q of state.requests.values()) {
        if (q.from === link.me.id && q.status === "open") myReq = q.id;
        if (q.status === "open" && q.coming.has(link.me.id)) going = q.id;
      }
    }
    ctx.render();
  }

  // ---- alerts ----
  function ping(n = 3) {
    try { navigator.vibrate && navigator.vibrate(n >= 3 ? [300, 120, 300, 120, 300] : [120]); } catch { /* not allowed */ }
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      for (let i = 0; i < n; i++) {
        const o = audio.createOscillator(), gn = audio.createGain();
        o.frequency.value = n >= 3 ? 880 : 660;
        gn.gain.setValueAtTime(0.0001, audio.currentTime + i * 0.28);
        gn.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + i * 0.28 + 0.02);
        gn.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + i * 0.28 + 0.22);
        o.connect(gn).connect(audio.destination);
        o.start(audio.currentTime + i * 0.28); o.stop(audio.currentTime + i * 0.28 + 0.24);
      }
    } catch { /* no sound */ }
  }
  function alertHelp(q) {
    if (!q || seenAlerts.has(q.id)) return;
    seenAlerts.add(q.id);
    sos = q;
    ping(3);
    const need = NEEDS[q.problem] || NEEDS.other;
    const d = distTo(q);
    ctx.voice.say(`${q.fromName} needs help. ${need.label}${q.road ? ` on ${q.road}` : ""}, ${away(d)}.`, { key: "sos" + q.id, urgent: true });
    if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
      try { new Notification(`${q.fromName} needs help`, { body: `${need.label}${q.road ? ` on ${q.road}` : ""}` }); } catch { /* ignore */ }
    }
  }

  // ---- helpers ----
  const myPos = () => ctx.myLatLng();
  const distTo = (x) => (x && x.lat != null ? haversine(myPos(), [x.lat, x.lon]) : null);
  const members = () => allMembers().map((m) => ({ ...m, d: m.lat != null ? haversine(myPos(), [m.lat, m.lon]) : null })).sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
  const mine = (m) => linked(link.me, m); // one of my people
  const forMe = (q) => q.from === link.me.id || q.coming.has(link.me.id) || linked({ id: q.from, circle: q.circle }, link.me) || (distTo(q) ?? Infinity) <= NEAR;
  const openRequests = () => [...state.requests.values()].filter((q) => q.status === "open" && q.from !== link.me.id && forMe(q)).reverse();
  const whyMe = (q) => (linked({ id: q.from, circle: q.circle }, link.me) ? "one of your people" : "near you");
  function toggleCircle(id) {
    const c = new Set(link.me.circle || []);
    if (c.has(id)) c.delete(id); else c.add(id);
    link.save({ circle: [...c] });
    link.sync();
  }
  function clearGo() { if (goLine) { layer.removeLayer(goLine); goLine = null; } }
  function drawGo() {
    clearGo();
    const q = state.requests.get(going);
    if (!q || q.lat == null) return;
    const pts = ctx.routeLine(myPos(), [q.lat, q.lon]);
    goLine = L.polyline(pts, { color: "#c2185b", weight: 5, dashArray: "2 9", lineCap: "round" }).addTo(layer);
    map.fitBounds(L.latLngBounds(pts).pad(0.3));
  }

  // ---- map: members near me, and anyone asking for help ----
  function drawMap() {
    const seen = new Set();
    for (const m of allMembers()) {
      if (m.lat == null) continue;
      seen.add(m.id);
      const q = [...state.requests.values()].find((x) => x.from === m.id && x.status === "open");
      const stuck = !!q || m.status === "stranded";
      const svg = ctx.vehicleSvg ? ctx.vehicleSvg(m.vehicle || "two") : "";
      const label = stuck ? `⚠ ${esc(m.name)} needs help` : m.mode === "coming" ? `${esc(m.name)} · coming` : m.status === "reported a crash here" ? `📣 ${esc(m.name)} reported this crash` : esc(m.name);
      const html = `<div class="pp-veh${stuck ? " stuck" : ""}" style="--c:${colorOf(m.id)}"><span class="pp-rot" style="transform:rotate(${Math.round(stuck ? 0 : m.deg || 0)}deg)">${svg}</span><b>${label}</b></div>`;
      let mk = markers.get(m.id);
      const icon = () => L.divIcon({ className: "", html, iconSize: [34, 34], iconAnchor: [17, 17] });
      if (!mk) { mk = L.marker([m.lat, m.lon], { icon: icon(), zIndexOffset: 1800, keyboard: false }).addTo(layer); mk.html = html; markers.set(m.id, mk); mk.on("click", () => { const r = [...state.requests.values()].find((x) => x.from === m.id && x.status === "open"); if (r) { openReq = r.id; view = "request"; } else { openPeer = m.id; view = "chat"; } ctx.render(); }); }
      else { mk.setLatLng([m.lat, m.lon]); if (mk.html !== html) { mk.setIcon(icon()); mk.html = html; } }
    }
    for (const [id, mk] of markers) if (!seen.has(id)) { layer.removeLayer(mk); markers.delete(id); }
    if (going && goLine) {
      const q = state.requests.get(going);
      if (q) { const pts = goLine.getLatLngs(); if (pts.length) { pts[0] = L.latLng(myPos()); goLine.setLatLngs(pts); } }
    }
  }

  // ---- rendering ----
  const avatar = (id, name) => `<i class="pp-av" style="--c:${colorOf(id)}">${esc(initial(name))}</i>`;
  const skillText = (sk) => (sk || []).map((k) => SKILLS[k] || k).join(" · ");
  function msgList(msgs) {
    if (!msgs.length) return `<p class="pp-empty">No messages yet.</p>`;
    return `<ol class="pp-msgs">${msgs.slice(-30).map((m) => `<li class="${m.from === link.me.id ? "mine" : ""}"><b>${m.from === link.me.id ? "You" : esc(m.fromName)}</b>${esc(m.text)}<time>${ago(m.time)}</time></li>`).join("")}</ol>`;
  }
  const composer = (act, who = "chat") => `<form class="pp-send" data-form="${act}"><input name="t" maxlength="300" placeholder="Write a message…" autocomplete="off" aria-label="Message" /><button class="go" type="submit">Send</button></form>
    <div class="pp-quick">${QUICK[who].map((q) => `<button type="button" data-act="${act}" data-q="${esc(q)}">${esc(q)}</button>`).join("")}</div>`;

  function renderSheet() {
    const el = $("people");
    if (!view) { el.hidden = true; el.dataset.key = ""; return; }
    el.hidden = false;
    let html = "", key = view;
    if (view === "join") {
      const sk = link.me.skills || [];
      if (afterName === "ask") {
        // breakdown: only the name, then straight to "What's wrong?"
        html = `<div class="small">🆘 Breakdown help</div><div class="big">Who's asking?</div>
          <div class="why">Your name goes with the request so helpers know who to look for. Next, you pick what's wrong.</div>
          <form class="pp-join" data-form="pp-join">
            <label>Your name <input name="name" maxlength="30" required value="${esc(link.me.name)}" placeholder="e.g. Priya" autocomplete="off" /></label>
            <div class="choices"><button class="go sosbtn" type="submit">Next</button><button class="ghost" type="button" data-act="pp-close">Cancel</button></div>
          </form>`;
        key += "ask" + link.me.name;
        if (el.dataset.key === key) return;
      } else
      html = `<div class="small">👥 People who can help</div><div class="big">${link.joined ? "Your profile" : "Your name"}</div>
        <div class="why">No group to join. Anyone near you can help, wherever they live, and the people you add can help from wherever they are.</div>
        <form class="pp-join" data-form="pp-join">
          <label>Your name <input name="name" maxlength="30" required value="${esc(link.me.name)}" placeholder="e.g. Priya" autocomplete="off" /></label>
          <fieldset><legend>I can help with</legend>${Object.entries(SKILLS).map(([k, v]) => `<label class="ck"><input type="checkbox" name="sk" value="${k}" ${sk.includes(k) ? "checked" : ""} /> ${v}</label>`).join("")}</fieldset>
          <div class="choices"><button class="go" type="submit">${link.joined ? "Save" : "Continue"}</button><button class="ghost" type="button" data-act="pp-close">Not now</button></div>
        </form>`;
      key += link.me.name;
      if (el.dataset.key === key) return; // don't wipe what they're typing
    } else if (view === "list") {
      const ms = members(), reqs = openRequests();
      const mineQ = myReq && state.requests.get(myReq);
      const myPeople = ms.filter(mine), near = ms.filter((m) => !mine(m) && m.d != null && m.d <= NEAR), far = ms.filter((m) => !mine(m) && !(m.d != null && m.d <= NEAR));
      key += JSON.stringify(ms.map((m) => [m.id, Math.round((m.d ?? 0) / 50), m.status, mine(m)])) + reqs.map((q) => q.id + q.coming.size).join() + myReq + [...state.dms.values()].map((t) => t.msgs.length + ":" + t.unread).join() + link.online + (link.me.circle || []).join() + state.all.length + ":" + state.allUnread;
      const row = (m) => {
        const t = state.dms.get(m.id);
        const iAdded = (link.me.circle || []).includes(m.id);
        return `<li>${avatar(m.id, m.name)}<div><b>${esc(m.name)}</b><span>${fmtDist(m.d)}${m.status ? ` · ${esc(m.status)}` : ""}${m.road ? ` on ${esc(m.road)}` : ""}</span>${m.skills.length ? `<em>${esc(skillText(m.skills))}</em>` : ""}${mine(m) && !iAdded ? `<em>Added you</em>` : ""}</div>
          <div class="pp-acts"><button data-act="pp-chat" data-id="${m.id}">Message${t && t.unread ? ` <i class="pp-dot">${t.unread}</i>` : ""}</button>${mine(m) ? (iAdded ? `<button class="pp-rm" data-act="pp-circle" data-id="${m.id}" aria-label="Remove ${esc(m.name)} from my people">✕</button>` : "") : `<button class="pp-add" data-act="pp-circle" data-id="${m.id}">+ Add</button>`}</div></li>`;
      };
      const sent = mineQ ? audienceNow(mineQ) : null;
      html = `<div class="small">👥 People who can help ${link.online ? `· <span class="pp-on">${ms.length} online</span>` : "· <span class='pp-off'>connecting…</span>"}</div>
        ${mineQ ? `<button class="pp-mine" data-act="pp-req" data-id="${mineQ.id}">🆘 Your help request · ${mineQ.coming.size ? `${[...mineQ.coming.values()].map((c) => esc(c.name)).join(", ")} coming` : `sent to ${sent.circle.length} of your people and ${sent.near.length} nearby`} ›</button>`
          : `<button class="pp-sos" data-act="pp-ask">🆘 Ask for help</button>`}
        <button class="pp-other" data-act="pp-all">📣 <b>Message all</b> · your people and everyone within ${NEAR / 1000} km${state.allUnread ? ` <i class="pp-dot">${state.allUnread}</i>` : ""} ›</button>
        ${reqs.map((q) => `<button class="pp-other" data-act="pp-req" data-id="${q.id}">${(NEEDS[q.problem] || NEEDS.other).icon} <b>${esc(q.fromName)}</b> needs help · ${esc((NEEDS[q.problem] || NEEDS.other).label.toLowerCase())} · ${fmtDist(distTo(q))} · ${whyMe(q)} ›</button>`).join("")}
        <h4 class="pp-h">My people <span>get your requests wherever they are</span></h4>
        <ul class="pp-list">${myPeople.length ? myPeople.map(row).join("") : `<li class="pp-none">Nobody added yet. Tap <b>+ Add</b> next to someone you know: your team, family or friends.</li>`}</ul>
        <h4 class="pp-h">Nearby now <span>within ${NEAR / 1000} km of you, wherever they live</span></h4>
        <ul class="pp-list">${near.length ? near.map(row).join("") : `<li class="pp-none">Nobody else with the app is within ${NEAR / 1000} km right now.</li>`}</ul>
        ${far.length ? `<h4 class="pp-h">Farther away <span>add the ones you know</span></h4><ul class="pp-list">${far.map(row).join("")}</ul>` : ""}
        ${!ms.length ? `<p class="pp-empty">Nobody else is online yet. Ask your team to open this app on their phones.</p>` : ""}
        <div class="choices"><button class="ghost" data-act="pp-profile">Edit my profile</button><button class="ghost" data-act="pp-close">Close</button></div>`;
    } else if (view === "ask") {
      const ms = members();
      const nPeople = ms.filter(mine).length, nNear = ms.filter((m) => !mine(m) && m.d != null && m.d <= NEAR).length;
      if (!askNeed) {
        html = `<div class="small">🆘 Ask for help</div><div class="big">What's wrong?</div>
          <div class="pp-needs">${Object.entries(NEEDS).map(([k, v]) => `<button data-act="pp-need" data-id="${k}"><span>${v.icon}</span>${v.label}</button>`).join("")}</div>
          <div class="choices one"><button class="ghost" data-act="pp-list">Back</button></div>`;
        key += "pick";
      } else {
        const need = NEEDS[askNeed], shop = need.shop ? ctx.shopFor(need.shop) : null;
        html = `<div class="small">🆘 Ask for help</div><div class="big">${need.icon} ${need.label}</div>
          <div class="why">Goes to your people wherever they are (${nPeople} online) and to everyone within ${NEAR / 1000} km of you (${nNear} now), with where you are${shop ? `, and that the nearest help is ${esc(shop.label)} (${fmtDist(shop.dist)})` : ""}.</div>
          <form class="pp-send big" data-form="pp-sendhelp"><input name="t" maxlength="300" placeholder="Add a note (optional): e.g. front tyre, near the bus stop" autocomplete="off" aria-label="Note" />
          <div class="choices"><button class="go sosbtn" type="submit">Send help request</button><button class="ghost" type="button" data-act="pp-ask">Back</button></div></form>`;
        key += askNeed;
        if (el.dataset.key === key) return;
      }
    } else if (view === "request") {
      const q = state.requests.get(openReq);
      if (!q) { view = "list"; return renderSheet(); }
      const need = NEEDS[q.problem] || NEEDS.other;
      const mineQ = q.from === link.me.id;
      const coming = [...q.coming.entries()];
      key += q.id + q.status + q.msgs.length + coming.map(([id, c]) => id + c.reached).join() + q.cant.size + going;
      if (el.dataset.key === key) return;
      html = `<div class="small">${need.icon} ${mineQ ? "Your help request" : `${esc(q.fromName)} needs help`} · ${ago(q.time)}</div>
        <div class="big">${need.label}${q.road ? ` on ${esc(q.road)}` : ""}</div>
        <div class="why">${q.text ? `“${esc(q.text)}” ` : ""}${mineQ ? (() => { const a = audienceNow(q); return `Sent to ${a.circle.length} of your people and ${a.near.length} nearby.`; })() : `${away(distTo(q))} · ${whyMe(q)}.`}${q.shop ? ` Nearest help: ${esc(q.shop)}.` : ""}</div>
        ${q.status === "open" ? (mineQ
          ? (q.shop ? mapsLink(searchUrl(q.shop.replace(/, [\d.]+ k?m$/, "") + ", Coimbatore"), "Find the shop in Google Maps") : "")
          : q.lat != null ? mapsLink(directionsUrl(q.lat, q.lon, travelMode(ctx.getPresence().vehicle)), `Directions to ${esc(q.fromName)} in Google Maps`) : "") : ""}
        <ul class="pp-coming">${coming.length ? coming.map(([id, c]) => `<li>${avatar(id, c.name)} <b>${id === link.me.id ? "You" : esc(c.name)}</b> ${c.reached ? "reached them" : "is coming"}${!mineQ || id === link.me.id ? "" : getMember(id) && getMember(id).lat != null ? ` · ${fmtDist(haversine(myPos(), [getMember(id).lat, getMember(id).lon]))} away` : ""}</li>`).join("") : `<li class="pp-none">${q.status === "open" ? "Nobody has said they're coming yet." : ""}</li>`}
          ${q.cant.size ? `<li class="pp-none">Can't come: ${[...q.cant.values()].map(esc).join(", ")}</li>` : ""}</ul>
        ${q.status !== "open" ? `<p class="pp-done">${q.status === "resolved" ? "Sorted. Thanks, everyone." : "Request cancelled."}</p>` : ""}
        ${msgList(q.msgs)}
        ${q.status === "open" ? composer("pp-rmsg", mineQ ? "stranded" : "helper") : ""}
        <div class="choices">${q.status !== "open" ? `<button class="ghost" data-act="pp-list">Back</button>`
          : mineQ ? `<button class="go" data-act="pp-sorted">I'm sorted, thanks</button><button class="ghost" data-act="pp-cancel">Cancel request</button>`
          : going === q.id ? `<button class="go" data-act="pp-reached">I've reached them</button><button class="ghost" data-act="pp-list">Back</button>`
          : `<button class="go" data-act="pp-coming">I'm coming</button><button class="ghost" data-act="pp-cant">Can't come</button>`}</div>
        ${q.status === "open" && !mineQ ? `<button class="pp-back" data-act="pp-list">‹ Community</button>` : ""}`;
    } else if (view === "all") {
      state.allUnread = 0; unseen = 0;
      const ms = members(), reach = ms.filter((m) => mine(m) || (m.d != null && m.d <= NEAR)).length;
      key += state.all.length + ":" + reach;
      if (el.dataset.key === key) return;
      html = `<div class="small">📣 Message all</div>
        <div class="why">Goes to your people wherever they are and everyone within ${NEAR / 1000} km of you (${reach} now). Everyone hears it read out.</div>
        ${msgList(state.all)}
        ${composer("pp-all")}
        <div class="choices one"><button class="ghost" data-act="pp-list">‹ Community</button></div>`;
    } else if (view === "chat") {
      const m = getMember(openPeer);
      const t = state.dms.get(openPeer) || { msgs: [], name: m ? m.name : "", unread: 0 };
      t.unread = 0; unseen = 0;
      const name = (m && m.name) || t.name || "Member";
      key += openPeer + t.msgs.length + (m ? Math.round((distTo(m) ?? 0) / 50) : "off");
      if (el.dataset.key === key) return;
      html = `<div class="small">💬 Message</div>
        <div class="big pp-chathead">${avatar(openPeer, name)} ${esc(name)}</div>
        <div class="why">${m ? `${fmtDist(distTo(m))} from you${m.skills.length ? ` · ${esc(skillText(m.skills))}` : ""}` : "Offline right now. They'll see it when they're back."}</div>
        ${msgList(t.msgs)}
        ${composer("pp-dm")}
        <div class="choices one"><button class="ghost" data-act="pp-list">‹ Community</button></div>`;
    }
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.innerHTML = html;
    const list = el.querySelector(".pp-msgs"); if (list) list.scrollTop = list.scrollHeight;
  }

  function renderSos() {
    const el = $("sos");
    if (sos && (sos.status !== "open" || view === "request" && openReq === sos.id)) sos = null;
    if (!sos) { el.hidden = true; el.dataset.key = ""; return; }
    const q = sos, need = NEEDS[q.problem] || NEEDS.other;
    el.hidden = false;
    const key = q.id + q.coming.size;
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.innerHTML = `<div class="sos-head">🆘 Help request · ${whyMe(q)}</div>
      <div class="big">${esc(q.fromName)} needs help</div>
      <div class="why"><b>${need.icon} ${need.label}${q.road ? ` on ${esc(q.road)}` : ""}</b>, ${away(distTo(q))}.${q.text ? ` “${esc(q.text)}”` : ""}${q.coming.size ? ` ${[...q.coming.values()].map((c) => esc(c.name)).join(", ")} ${q.coming.size === 1 ? "is" : "are"} already going.` : ""}</div>
      ${q.lat != null ? mapsLink(directionsUrl(q.lat, q.lon, travelMode(ctx.getPresence().vehicle)), "See where in Google Maps") : ""}
      <div class="choices"><button class="go" data-act="pp-coming" data-id="${q.id}">I'm coming</button><button data-act="pp-req" data-id="${q.id}">Message</button></div>
      <div class="choices one"><button class="ghost" data-act="pp-sosno">Can't now</button></div>`;
  }

  function render() {
    link.start();
    tickSamples();
    for (const q of openRequests()) if (!seenAlerts.has(q.id) && Date.now() / 1000 - q.time < 300) alertHelp(q);
    drawMap();
    renderSheet();
    renderSos();
    const b = $("people-btn");
    const n = members().filter((m) => mine(m) || (m.d != null && m.d <= NEAR)).length;
    const open = openRequests().length;
    b.hidden = !!view || !!sos || ctx.otherSheetOpen();
    b.querySelector(".lb").textContent = link.joined && n ? `People · ${n}` : "People";
    const badge = b.querySelector(".act-badge");
    badge.hidden = !(open + unseen);
    badge.textContent = open + unseen;
    b.setAttribute("aria-label", `People who can help${n ? `, ${n} near you or yours` : ""}${open + unseen ? `, ${open + unseen} new` : ""}`);
    // someone needs help: one clear line above the trip, tap to see it
    const ban = $("help-banner");
    const q = openRequests()[0];
    ban.hidden = !q || b.hidden;
    if (q) {
      const need = NEEDS[q.problem] || NEEDS.other;
      ban.dataset.act = "pp-req"; ban.dataset.id = q.id;
      const html = `<i class="hb-dot" aria-hidden="true"></i><span><b>${esc(q.fromName)} needs help</b> · ${esc(need.label.toLowerCase())} · ${fmtDist(distTo(q))}${open > 1 ? ` · +${open - 1} more` : ""}</span><em>View</em>`;
      if (ban.dataset.html !== html) { ban.innerHTML = html; ban.dataset.html = html; }
    }
  }

  // ---- actions ----
  async function send(type, data) {
    const e = await link.send(type, data);
    if (e) { state.apply(e); ctx.render(); }
    return e;
  }
  async function sendHelp(text) {
    const need = NEEDS[askNeed] || NEEDS.other;
    const shop = need.shop ? ctx.shopFor(need.shop) : null;
    const p = ctx.getPresence();
    ctx.stop(askNeed);
    const e = await send("help", { problem: askNeed, text, lat: p.lat, lon: p.lon, road: p.road, shop: shop ? `${shop.label}, ${fmtDist(shop.dist)}` : "", circle: link.me.circle || [] });
    if (!e) { ctx.resume(); ctx.setNotice({ text: "Couldn't reach the community", why: "Check you're on the same Wi-Fi as the server, then try again.", until: 10 }); view = "list"; ctx.render(); return; }
    myReq = String(e.id); openReq = myReq; view = "request"; askNeed = null;
    samplesRespond(myReq);
    const a = audienceNow(state.requests.get(myReq));
    ctx.voice.say(`Help request sent to ${a.circle.length} of your people and ${a.near.length} people nearby.`, { key: "sent" + e.id, urgent: true });
    ctx.render();
  }
  function action(act, t) {
    const id = t && t.dataset.id;
    if (act === "pp-open") view = link.joined ? "list" : "join";
    else if (act === "pp-close") { view = null; afterName = null; }
    else if (act === "pp-list") view = "list";
    else if (act === "pp-all" && !t.dataset.q) view = "all";
    else if (act === "pp-all" && t.dataset.q) sendAll(t.dataset.q);
    else if (act === "pp-profile") view = "join";
    else if (act === "pp-ask") { askNeed = null; view = link.joined ? "ask" : "join"; afterName = link.joined ? null : "ask"; }
    else if (act === "pp-circle") toggleCircle(id);
    else if (act === "pp-need") { askNeed = id; view = "ask"; }
    else if (act === "pp-chat") { openPeer = id; view = "chat"; }
    else if (act === "pp-req") { openReq = id; view = "request"; sos = null; }
    else if (act === "pp-sosno") { if (sos) send("cantcome", { request: sos.id }); sos = null; }
    else if (act === "pp-coming") {
      const rid = id || openReq;
      send("coming", { request: rid });
      going = rid; openReq = rid; view = "request"; sos = null;
      drawGo();
      const q = state.requests.get(rid);
      if (q) ctx.voice.say(`Thanks. ${q.fromName} will see you're coming. Follow the pink line.`, { key: "go" + rid, urgent: true });
    }
    else if (act === "pp-cant") { send("cantcome", { request: openReq }); view = "list"; }
    else if (act === "pp-reached") { send("coming", { request: openReq, text: "reached" }); clearGo(); }
    else if (act === "pp-sorted" || act === "pp-cancel") { send(act === "pp-sorted" ? "resolved" : "cancel", { request: myReq }); myReq = null; ctx.resume(); samplesRelease(); view = "list"; }
    else if (act === "pp-rmsg" && t.dataset.q) send("msg", { request: openReq, text: t.dataset.q });
    else if (act === "pp-dm" && t.dataset.q) send("msg", { to: openPeer, text: t.dataset.q });
    ctx.render();
  }
  // forms (join, send a message, send help)
  document.addEventListener("submit", (e) => {
    const f = e.target.closest && e.target.closest("[data-form]");
    if (!f || !f.dataset.form.startsWith("pp-")) return;
    e.preventDefault();
    const kind = f.dataset.form;
    if (kind === "pp-join") {
      const name = f.elements.name.value.trim();
      if (!name) return;
      const boxes = f.querySelectorAll("input[name=sk]");
      link.save(boxes.length ? { name, skills: [...boxes].filter((x) => x.checked).map((x) => x.value) } : { name });
      state = rebuild();
      view = afterName || "list"; afterName = null;
      link.sync();
      if ("Notification" in window && window.isSecureContext && Notification.permission === "default") Notification.requestPermission().catch(() => {});
      try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); } catch { /* ignore */ }
    } else {
      const text = f.elements.t.value.trim();
      if (kind === "pp-sendhelp") { sendHelp(text); return; }
      if (!text) return;
      if (kind === "pp-rmsg") send("msg", { request: openReq, text });
      if (kind === "pp-dm") send("msg", { to: openPeer, text });
      if (kind === "pp-all") sendAll(text);
      f.elements.t.value = "";
    }
    ctx.render();
  });
  function rebuild() { const s = new PeopleState(link.me.id); link.since = 0; link.first = true; return s; }

  link.start();
  return {
    render,
    action,
    busy: () => !!view || !!sos,
    openChat: (peer) => { openPeer = peer; view = "chat"; ctx.render(); },
    // demo: a sample member stops beside a crash they've just reported
    // my crash: tell my people and everyone nearby, and the nearest first-aider comes
    crashAlert: async () => {
      const p = ctx.getPresence();
      const e = await send("help", { problem: "accident", text: "I've had an accident. Ambulance and police have been called.", lat: p.lat, lon: p.lon, road: p.road, shop: "", circle: link.me.circle || [], ...(link.me.name ? {} : { fromName: "A rider" }) });
      if (!e) return;
      myReq = String(e.id);
      samplesRespond(myReq);
      const a = audienceNow(state.requests.get(myReq));
      ctx.voice.say(`Your community has been told: ${a.circle.length} of your people and ${a.near.length} riders nearby.`, { key: "crashsent" + e.id });
      ctx.render();
    },
    witness: (at, name = "Ravi", road = "") => {
      seedSamples();
      const m = [...samples.values()].find((x) => x.name === name) || [...samples.values()][0];
      if (!m) return null;
      m.lat = at[0] + 0.00015; m.lon = at[1] - 0.0001; m.mode = "there"; m.status = "reported a crash here"; m.deg = 0;
      // their report goes to everyone in the community (shown in Message all)
      onEvents([fake({ type: "msg", all: true, from: m.id, fromName: m.name, text: `Crash on ${road || "the road here"}. Avoid it; ambulance and police are coming.` })], true);
      setTimeout(() => { if (m.mode === "there" && m.status === "reported a crash here") { m.status = "riding nearby"; roam(m); } }, 120000);
      return m.name;
    },
    debug: () => ({ link, state, view, sos, myReq, going }),
  };
}
