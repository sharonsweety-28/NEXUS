// Downloads the Gandhipuram road network, hospitals and police stations from
// OpenStreetMap (Overpass API) and turns them into a compact road graph that the
// simulator loads from data/roads.json and data/places.json.
//
// Run once:  node tools/fetch-map-data.mjs

import { writeFile, mkdir } from "node:fs/promises";

const BBOX = { s: 10.998, w: 76.944, n: 11.038, e: 76.990 }; // around Gandhipuram, Coimbatore
const OVERPASS_SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const ROAD_TYPES =
  "trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street";

async function overpass(query) {
  let wait = 10;
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      return await overpassOnce(query);
    } catch (err) {
      console.warn(`  attempt ${attempt} failed; retrying in ${wait}s`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      wait = Math.min(wait * 2, 120);
    }
  }
  throw new Error("All Overpass servers are busy. Try again later.");
}

async function overpassOnce(query) {
  let lastError;
  for (const url of OVERPASS_SERVERS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          "User-Agent": "city-traffic-simulator/0.1 (educational demo)",
        },
        body: "data=" + encodeURIComponent(query),
      });
      if (!res.ok) throw new Error(`${url} returned ${res.status}`);
      const text = await res.text();
      if (!text.trimStart().startsWith("{")) throw new Error(`${url} returned an error page`);
      return JSON.parse(text);
    } catch (err) {
      console.warn(`  ${url} failed: ${err.message}`);
      lastError = err;
    }
  }
  throw lastError;
}

const bbox = `${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}`;

import { readdir, readFile } from "node:fs/promises";

// If OpenStreetMap API tiles were downloaded to data/raw/tile_*.xml, build from those
// (Overpass servers are often overloaded); otherwise ask Overpass.
async function fromXmlTiles() {
  const dir = new URL("../data/raw/", import.meta.url);
  let files = [];
  try { files = (await readdir(dir)).filter((f) => /^tile_.*\.xml$/.test(f)); } catch { return null; }
  if (!files.length) return null;
  const nodes = new Map(), ways = new Map(), rels = [];
  const attr = (s, k) => { const m = s.match(new RegExp(`\\s${k}="([^"]*)"`)); return m ? m[1] : undefined; };
  const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const tagsOf = (body) => {
    const t = {};
    for (const m of body.matchAll(/<tag k="([^"]*)" v="([^"]*)"\s*\/>/g)) t[unesc(m[1])] = unesc(m[2]);
    return t;
  };
  for (const f of files) {
    const xml = await readFile(new URL(f, dir), "utf8");
    if (!xml.includes("<osm")) throw new Error(`${f} is not OSM data: ${xml.slice(0, 120)}`);
    for (const m of xml.matchAll(/<node\b([^>]*?)(\/>|>([\s\S]*?)<\/node>)/g)) {
      const id = +attr(m[1], "id");
      nodes.set(id, { type: "node", id, lat: +attr(m[1], "lat"), lon: +attr(m[1], "lon"), tags: m[3] ? tagsOf(m[3]) : {} });
    }
    for (const m of xml.matchAll(/<way\b([^>]*?)>([\s\S]*?)<\/way>/g)) {
      const id = +attr(m[1], "id");
      const nds = [...m[2].matchAll(/<nd ref="(\d+)"/g)].map((x) => +x[1]);
      ways.set(id, { type: "way", id, nodes: nds, tags: tagsOf(m[2]) });
    }
  }
  const roadRe = new RegExp(`^(${ROAD_TYPES})$`);
  const roadWays = [...ways.values()].filter((w) => w.tags.highway && roadRe.test(w.tags.highway));
  const roadsRaw = { elements: [...nodes.values(), ...roadWays] };
  const placeEls = [];
  for (const n of nodes.values()) if (/^(hospital|police)$/.test(n.tags.amenity || "")) placeEls.push(n);
  for (const w of ways.values()) {
    if (!/^(hospital|police)$/.test(w.tags.amenity || "")) continue;
    const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean);
    if (!pts.length) continue;
    placeEls.push({ type: "way", tags: w.tags, center: {
      lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length,
      lon: pts.reduce((s, p) => s + p.lon, 0) / pts.length,
    } });
  }
  console.log(`Read ${files.length} OSM tiles.`);
  return { roadsRaw, placesRaw: { elements: placeEls } };
}

let roadsRaw, placesRaw;
const local = await fromXmlTiles();
if (local) {
  ({ roadsRaw, placesRaw } = local);
} else {
  console.log("Downloading roads…");
  roadsRaw = await overpass(
    `[out:json][timeout:90];way["highway"~"^(${ROAD_TYPES})$"](${bbox});(._;>;);out body;`
  );
  console.log("Downloading hospitals and police stations…");
  placesRaw = await overpass(
    `[out:json][timeout:60];nwr["amenity"~"^(hospital|police)$"](${bbox});out center tags;`
  );
}

// ---------- Build the graph ----------
const nodeCoord = new Map();
const ways = [];
for (const el of roadsRaw.elements) {
  if (el.type === "node") nodeCoord.set(el.id, [el.lat, el.lon]);
  else if (el.type === "way") ways.push(el);
}

// A node is a graph node if it is a way endpoint or shared by two or more ways.
const useCount = new Map();
for (const w of ways) {
  w.nodes.forEach((id, i) => {
    const extra = i === 0 || i === w.nodes.length - 1 ? 2 : 1;
    useCount.set(id, (useCount.get(id) || 0) + extra);
  });
}

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function dist(a, b) {
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const names = [];
const nameIdx = new Map();
function nameId(n) {
  if (!nameIdx.has(n)) {
    nameIdx.set(n, names.length);
    names.push(n);
  }
  return nameIdx.get(n);
}

const graphNodeIndex = new Map(); // osm id -> index
const nodes = [];
function gnode(osmId) {
  if (!graphNodeIndex.has(osmId)) {
    graphNodeIndex.set(osmId, nodes.length);
    nodes.push(nodeCoord.get(osmId));
  }
  return graphNodeIndex.get(osmId);
}

const TYPE_LABEL = {
  residential: "residential street",
  living_street: "residential street",
  unclassified: "local road",
};

let edges = [];
for (const w of ways) {
  const t = w.tags || {};
  const type = t.highway.replace("_link", "");
  let oneway = 0;
  if (["yes", "1", "true"].includes(t.oneway) || t.junction === "roundabout") oneway = 1;
  if (t.oneway === "-1") oneway = -1;
  const lanes = Math.max(1, Math.min(4, parseInt(t.lanes, 10) || (["trunk", "primary"].includes(type) ? 2 : 1)));
  const name = t.name || t.ref || `Unnamed ${TYPE_LABEL[type] || type + " road"}`;

  let ids = w.nodes.filter((id) => nodeCoord.has(id));
  if (oneway === -1) ids = ids.slice().reverse();
  let start = 0;
  for (let i = 1; i < ids.length; i++) {
    if (useCount.get(ids[i]) >= 2 || i === ids.length - 1) {
      const seg = ids.slice(start, i + 1);
      const geom = seg.map((id) => nodeCoord.get(id));
      let len = 0;
      for (let k = 1; k < geom.length; k++) len += dist(geom[k - 1], geom[k]);
      if (len > 0.5 && seg[0] !== seg[seg.length - 1]) {
        edges.push({ a: seg[0], b: seg[seg.length - 1], type, oneway: oneway ? 1 : 0, lanes, len, name, geom });
      }
      start = i;
    }
  }
}

// Keep only the largest connected component (ignoring direction).
const adj = new Map();
for (const e of edges) {
  if (!adj.has(e.a)) adj.set(e.a, []);
  if (!adj.has(e.b)) adj.set(e.b, []);
  adj.get(e.a).push(e.b);
  adj.get(e.b).push(e.a);
}
const comp = new Map();
let best = -1, bestSize = 0, c = 0;
for (const start of adj.keys()) {
  if (comp.has(start)) continue;
  let size = 0;
  const stack = [start];
  comp.set(start, c);
  while (stack.length) {
    const n = stack.pop();
    size++;
    for (const m of adj.get(n)) if (!comp.has(m)) { comp.set(m, c); stack.push(m); }
  }
  if (size > bestSize) { bestSize = size; best = c; }
  c++;
}
edges = edges.filter((e) => comp.get(e.a) === best);

const round = (x) => Math.round(x * 1e6) / 1e6;
const outEdges = edges.map((e) => [
  gnode(e.a),
  gnode(e.b),
  e.type,
  e.oneway,
  e.lanes,
  Math.round(e.len * 10) / 10,
  nameId(e.name),
  e.geom.flatMap(([la, lo]) => [round(la), round(lo)]),
]);

const roads = {
  source: "© OpenStreetMap contributors (ODbL)",
  bbox: BBOX,
  nodes: nodes.map(([la, lo]) => [round(la), round(lo)]),
  names,
  edges: outEdges,
};

// ---------- Places ----------
const places = placesRaw.elements
  .map((el) => {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    const t = el.tags || {};
    return { kind: t.amenity, name: t.name || t["name:en"], lat, lon };
  })
  .filter((p) => p.name && p.lat && p.lon);

await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(new URL("../data/roads.json", import.meta.url), JSON.stringify(roads));
await writeFile(new URL("../data/places.json", import.meta.url), JSON.stringify(places, null, 1));

console.log(
  `Roads: ${outEdges.length} segments, ${nodes.length} junctions. ` +
    `Hospitals: ${places.filter((p) => p.kind === "hospital").length}, ` +
    `police: ${places.filter((p) => p.kind === "police").length}.`
);
