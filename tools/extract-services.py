"""Pulls roadside-help places (tyre shops, mechanics, two-wheeler repair, fuel) out of the
downloaded OpenStreetMap tiles in data/raw into data/services.json.
Usage: python tools/extract-services.py"""
import glob
import json
import os
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KINDS = {
    ("shop", "tyres"): ("tyres", "Tyre shop"),
    ("shop", "car_repair"): ("mechanic", "Car mechanic"),
    ("shop", "motorcycle_repair"): ("bike", "Two-wheeler repair"),
    ("shop", "motorcycle"): ("bike", "Two-wheeler shop and service"),
    ("shop", "car"): ("mechanic", "Car dealer and service"),
    ("shop", "car_parts"): ("parts", "Car parts"),
    ("shop", "bicycle"): ("cycle", "Cycle shop"),
    ("amenity", "fuel"): ("fuel", "Fuel station"),
}

nodes, found = {}, {}
for path in sorted(glob.glob(os.path.join(ROOT, "data", "raw", "tile_*.xml"))):
    root = ET.parse(path).getroot()
    for n in root.iter("node"):
        nodes[n.get("id")] = (float(n.get("lat")), float(n.get("lon")))
    for el in list(root.iter("node")) + list(root.iter("way")):
        tags = {t.get("k"): t.get("v") for t in el.iter("tag")}
        kind = next((KINDS[(k, v)] for k, v in tags.items() if (k, v) in KINDS), None)
        if not kind:
            continue
        if el.tag == "node":
            at = (float(el.get("lat")), float(el.get("lon")))
        else:
            pts = [nodes[nd.get("ref")] for nd in el.iter("nd") if nd.get("ref") in nodes]
            if not pts:
                continue
            at = (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
        key = f"{el.tag}/{el.get('id')}"
        found[key] = {
            "kind": kind[0],
            "what": kind[1],
            "name": tags.get("name") or tags.get("brand") or kind[1],
            "lat": round(at[0], 6),
            "lon": round(at[1], 6),
        }

out = sorted(found.values(), key=lambda p: (p["kind"], p["name"]))
with open(os.path.join(ROOT, "data", "services.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
print(len(out), "places:", {k: sum(1 for p in out if p["kind"] == k) for k in sorted({p["kind"] for p in out})})
