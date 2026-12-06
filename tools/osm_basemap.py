"""Download OpenStreetMap features for each bbox in basemap/requests.json (Overpass API)
and write compact basemap/<name>.json files plus basemap/index.json.
Data (c) OpenStreetMap contributors, ODbL 1.0."""
import json, os, sys, time, urllib.request, urllib.parse

ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
Q = """[out:json][timeout:180];
(
  way["highway"]({b});
  way["building"]({b});
  way["waterway"]({b});
  way["natural"~"water|wood|scrub|wetland|grassland"]({b});
  way["landuse"]({b});
  way["leisure"~"park|pitch|playground"]({b});
  way["amenity"~"school|place_of_worship|hospital|marketplace"]({b});
  way["railway"]({b});
  node["place"]({b});
  node["amenity"~"school|place_of_worship|hospital|police|post_office|fuel|bank"]({b});
);
out geom;"""

def fetch(q):
    data = urllib.parse.urlencode({"data": q}).encode()
    last = None
    for attempt in range(4):
        for ep in ENDPOINTS:
            try:
                req = urllib.request.Request(ep, data=data, headers={"User-Agent": "pipeline-asbuilt-drawing basemap (GitHub Actions)"})
                with urllib.request.urlopen(req, timeout=240) as r:
                    return json.load(r)
            except Exception as e:
                last = e; print("retry", ep, e, file=sys.stderr); time.sleep(15)
    raise last

def classify(t):
    if "highway" in t: return "road", t["highway"]
    if "railway" in t: return "rail", t["railway"]
    if "waterway" in t: return "waterway", t["waterway"]
    if "building" in t: return "building", t["building"]
    if t.get("natural") == "water" or t.get("landuse") in ("reservoir", "basin"): return "water", t.get("water", "water")
    if "natural" in t: return "natural", t["natural"]
    if "leisure" in t: return "leisure", t["leisure"]
    if "amenity" in t: return "amenity", t["amenity"]
    if "landuse" in t: return "landuse", t["landuse"]
    return None, None

def main():
    reqs = json.load(open("basemap/requests.json"))
    index = []
    for rq in reqs:
        s, w, n, e = rq["bbox"]
        js = fetch(Q.replace("{b}", f"{s},{w},{n},{e}"))
        feats, pts = [], []
        for el in js.get("elements", []):
            t = el.get("tags", {})
            if el["type"] == "node":
                name = t.get("name:en") or t.get("name")
                if name: pts.append({"k": t.get("place") or t.get("amenity"), "n": name, "p": [round(el["lat"], 6), round(el["lon"], 6)]})
                continue
            k, v = classify(t)
            if not k or "geometry" not in el: continue
            g = [[round(p["lat"], 6), round(p["lon"], 6)] for p in el["geometry"] if p]
            if len(g) < 2: continue
            closed = g[0] == g[-1] and len(g) > 3
            f = {"k": k, "v": v, "g": g}
            if closed and k not in ("road", "rail", "waterway"): f["a"] = 1
            name = t.get("name:en") or t.get("name")
            if name: f["n"] = name
            feats.append(f)
        out = {"name": rq["name"], "title": rq.get("title", rq["name"]), "bbox": rq["bbox"],
               "attribution": "© OpenStreetMap contributors (ODbL)", "generated": time.strftime("%Y-%m-%d"), "features": feats, "points": pts}
        json.dump(out, open(f"basemap/{rq['name']}.json", "w"), separators=(",", ":"))
        index.append({"name": rq["name"], "title": out["title"], "bbox": rq["bbox"], "file": f"basemap/{rq['name']}.json", "features": len(feats), "generated": out["generated"]})
        print(rq["name"], len(feats), "features", len(pts), "points")
        time.sleep(5)
    json.dump(index, open("basemap/index.json", "w"), indent=1)

if __name__ == "__main__":
    main()
