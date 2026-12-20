// Google Maps for Nexus: directions links (no key needed) and, optionally, Google's map as the base map.
//
// 1. Directions: "Open in Google Maps" links that start turn-by-turn navigation in the Google Maps
//    app (or the website) to a stranded person, a repair shop or an incident. These need no key.
// 2. Base map: put a Google Maps Platform API key with the "Map Tiles API" enabled in js/config.js
//    (googleMapsKey). Then both maps use Google's road map; without a key they use Esri.
//    The key is read from that file only; it is never put in a URL bar or committed by us.

// travelmode: driving | walking | bicycling | two-wheeler (two-wheeler works in India)
export function directionsUrl(lat, lon, mode = "driving") {
  return `https://www.google.com/maps/dir/?api=1&destination=${(+lat).toFixed(6)},${(+lon).toFixed(6)}&travelmode=${mode}`;
}
export function placeUrl(lat, lon) {
  return `https://www.google.com/maps/search/?api=1&query=${(+lat).toFixed(6)},${(+lon).toFixed(6)}`;
}
export function searchUrl(text) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`;
}
export const travelMode = (vehicle) => (vehicle === "two" ? "two-wheeler" : vehicle === "cycle" ? "bicycling" : "driving");
export function mapsLink(url, label = "Open in Google Maps") {
  return `<a class="gmaps-link" href="${url}" target="_blank" rel="noopener">${label}</a>`;
}

async function loadKey() {
  try {
    const cfg = await import("./config.js");
    return (cfg.default && cfg.default.googleMapsKey) || "";
  } catch {
    return ""; // no js/config.js: use the free Esri map
  }
}

// A dark style for the control room (Map Tiles API "styles", same format as Maps JavaScript styles).
const DARK = [
  { stylers: [{ saturation: -60 }, { lightness: -10 }] },
  { elementType: "geometry", stylers: [{ color: "#1d2430" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#9aa6b8" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#11161f" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#2c3546" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0e1a2b" }] },
  { featureType: "poi", elementType: "geometry", stylers: [{ color: "#222b39" }] },
];

// Adds the base map. Returns "google" or "esri". `fallback` adds the Esri layers.
export async function addBaseMap(map, { dark = false, fallback }) {
  const key = await loadKey();
  if (key) {
    try {
      const res = await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mapType: "roadmap", language: "en-IN", region: "IN", ...(dark ? { styles: DARK } : {}) }),
      });
      if (!res.ok) throw new Error(`Map Tiles API ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const { session } = await res.json();
      L.tileLayer(`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${session}&key=${encodeURIComponent(key)}`, {
        maxZoom: 21, tileSize: 256,
        attribution: "Map data &copy; Google · Roads: &copy; OpenStreetMap contributors",
      }).addTo(map);
      return "google";
    } catch (err) {
      console.warn("Google map couldn't load, using Esri instead.", err);
    }
  }
  fallback();
  return "esri";
}
