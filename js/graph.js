// Road network: directed edges built from data/roads.json, plus A* routing.

const FREE_SPEED_KMH = {
  trunk: 50, primary: 42, secondary: 36, tertiary: 30,
  unclassified: 25, residential: 20, living_street: 15,
};
// Jam density (vehicles per km per lane) and how many real vehicles one simulated car stands for.
export const JAM_DENSITY = 120;
export const CAR_SCALE = 3;

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
export function haversine(a, b) {
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export class RoadGraph {
  constructor(data) {
    this.names = data.names;
    this.nodes = data.nodes; // [lat, lon]
    this.edges = []; // directed edges
    this.out = this.nodes.map(() => []);
    this.inc = this.nodes.map(() => []);
    this.bbox = data.bbox;

    for (const [a, b, type, oneway, lanes, len, nameIdx, flat] of data.edges) {
      const geom = [];
      for (let i = 0; i < flat.length; i += 2) geom.push([flat[i], flat[i + 1]]);
      this.addEdge(a, b, type, lanes, len, nameIdx, geom, oneway);
      if (!oneway) this.addEdge(b, a, type, lanes, len, nameIdx, geom.slice().reverse(), oneway);
    }
    this.maxSpeed = 50 / 3.6;
  }

  addEdge(from, to, type, lanes, len, nameIdx, geom, oneway) {
    const cum = [0];
    for (let i = 1; i < geom.length; i++) cum.push(cum[i - 1] + haversine(geom[i - 1], geom[i]));
    const total = cum[cum.length - 1] || len;
    const e = {
      id: this.edges.length,
      from, to, type, lanes,
      len: total,
      name: this.names[nameIdx],
      geom, cum,
      oneway: !!oneway,
      residential: type === "residential" || type === "living_street",
      freeSpeed: (FREE_SPEED_KMH[type] || 25) / 3.6,
      // capacity in simulated cars before the segment is fully jammed
      capacity: Math.max(1.2, (Math.max(total, 60) / 1000) * lanes * JAM_DENSITY / CAR_SCALE),
    };
    this.edges.push(e);
    this.out[from].push(e.id);
    this.inc[to].push(e.id);
    return e;
  }

  // Point at distance d along an edge (+ optional sideways offset in metres; positive = left).
  pointAt(edge, d, sideOffset = 0) {
    const { geom, cum } = edge;
    d = Math.max(0, Math.min(d, edge.len));
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const seg = cum[i] - cum[i - 1] || 1;
    const t = (d - cum[i - 1]) / seg;
    const a = geom[i - 1], b = geom[i];
    let lat = a[0] + (b[0] - a[0]) * t;
    let lon = a[1] + (b[1] - a[1]) * t;
    if (sideOffset) {
      const mPerLat = 111320, mPerLon = 111320 * Math.cos(rad(lat));
      const dx = (b[1] - a[1]) * mPerLon, dy = (b[0] - a[0]) * mPerLat;
      const L = Math.hypot(dx, dy) || 1;
      // left normal of (dx, dy) is (-dy, dx)
      lon += ((-dy / L) * sideOffset) / mPerLon;
      lat += ((dx / L) * sideOffset) / mPerLat;
    }
    return [lat, lon];
  }

  nearestNode(latlng, filter) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < this.nodes.length; i++) {
      if (filter && !filter(i)) continue;
      const d = haversine(latlng, this.nodes[i]);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  // Nearest point on any edge: returns { edge, d (distance along edge), dist }
  nearestEdgePoint(latlng, filter) {
    let best = null;
    const mPerLat = 111320, mPerLon = 111320 * Math.cos(rad(latlng[0]));
    for (const e of this.edges) {
      if (filter && !filter(e)) continue;
      for (let i = 1; i < e.geom.length; i++) {
        const a = e.geom[i - 1], b = e.geom[i];
        const ax = (a[1] - latlng[1]) * mPerLon, ay = (a[0] - latlng[0]) * mPerLat;
        const bx = (b[1] - latlng[1]) * mPerLon, by = (b[0] - latlng[0]) * mPerLat;
        const vx = bx - ax, vy = by - ay;
        const L2 = vx * vx + vy * vy || 1;
        let t = -(ax * vx + ay * vy) / L2;
        t = Math.max(0, Math.min(1, t));
        const px = ax + vx * t, py = ay + vy * t;
        const dist = Math.hypot(px, py);
        if (!best || dist < best.dist) {
          best = { edge: e, d: e.cum[i - 1] + t * (e.cum[i] - e.cum[i - 1]), dist };
        }
      }
    }
    return best;
  }

  // A* from node s to node t. costFn(edge) -> seconds. Returns array of edge ids or null.
  route(s, t, costFn) {
    if (s === t) return [];
    const n = this.nodes.length;
    const g = new Float64Array(n).fill(Infinity);
    const via = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const target = this.nodes[t];
    const h = (i) => haversine(this.nodes[i], target) / this.maxSpeed;
    const heap = new MinHeap();
    g[s] = 0;
    heap.push(h(s), s);
    while (heap.size) {
      const u = heap.pop();
      if (u === t) break;
      if (closed[u]) continue;
      closed[u] = 1;
      for (const eid of this.out[u]) {
        const e = this.edges[eid];
        const c = costFn(e);
        if (!isFinite(c)) continue;
        const ng = g[u] + c;
        if (ng < g[e.to]) {
          g[e.to] = ng;
          via[e.to] = eid;
          heap.push(ng + h(e.to), e.to);
        }
      }
    }
    if (via[t] === -1) return null;
    const path = [];
    let cur = t;
    while (cur !== s) {
      const eid = via[cur];
      path.push(eid);
      cur = this.edges[eid].from;
    }
    return path.reverse();
  }

  // Shortest travel costs from s to every node (Dijkstra) — used for matching volunteers/hospitals.
  costsFrom(s, costFn) {
    const n = this.nodes.length;
    const g = new Float64Array(n).fill(Infinity);
    const heap = new MinHeap();
    g[s] = 0;
    heap.push(0, s);
    while (heap.size) {
      const [d, u] = heap.popWithKey();
      if (d > g[u]) continue;
      for (const eid of this.out[u]) {
        const e = this.edges[eid];
        const ng = d + costFn(e);
        if (ng < g[e.to]) { g[e.to] = ng; heap.push(ng, e.to); }
      }
    }
    return g;
  }

  routeLength(path) {
    return path.reduce((s, id) => s + this.edges[id].len, 0);
  }

  // The most-travelled named road on a path (by length), optionally excluding a set of names.
  mainRoadName(path, exclude = new Set()) {
    const byName = new Map();
    for (const id of path) {
      const e = this.edges[id];
      if (e.name.startsWith("Unnamed") || exclude.has(e.name)) continue;
      byName.set(e.name, (byName.get(e.name) || 0) + e.len);
    }
    let best = null, bl = 0;
    for (const [n, l] of byName) if (l > bl) { bl = l; best = n; }
    return best;
  }
}

class MinHeap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop() { return this.popWithKey()[1]; }
  popWithKey() {
    const k = this.k, v = this.v;
    const topK = k[0], topV = v[0];
    const lk = k.pop(), lv = v.pop();
    if (k.length) {
      let i = 0;
      const n = k.length;
      while (true) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return [topK, topV];
  }
}
