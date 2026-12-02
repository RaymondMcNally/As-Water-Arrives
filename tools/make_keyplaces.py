"""Key buildings from OpenStreetMap -> data/keyplaces.json, and the fields kc / kn on data/buildings.json.

Input: an Overpass Turbo export (GeoJSON) of amenities around Lady Erin (tools/osm/key_places_overpass_*.geojson;
the query is in claude/key-buildings notes and below). OpenStreetMap data © OpenStreetMap contributors, ODbL.
Each place inside the model's circle is classified, merged with duplicates of the same name nearby, and linked to
the model's buildings: buildings inside its outline, or the nearest building within 25 m of a point. The place's
flood exposure is the worst of its buildings' flood fields (sea fs, lake fl, OPW river op/om/oh, coast cf2/cf20/cf100).

Run: python make_keyplaces.py tools/osm/key_places_overpass_2026-12-02.geojson .
"""
import sys, os, json, math
from shapely.geometry import shape, Point
from shapely.ops import transform as st
from shapely.strtree import STRtree
from pyproj import Transformer

CATS = {  # key: (label, colour)
    "school": ("Schools", "#ffd24a"), "college": ("Colleges and university", "#ffb000"), "childcare": ("Childcare and preschools", "#ffe7a3"),
    "hospital": ("Hospitals", "#ff4f7b"), "health": ("GPs, clinics and dentists", "#ff8fb1"), "pharmacy": ("Pharmacies", "#c58bff"),
    "care": ("Nursing homes and care", "#e07bff"), "emergency": ("Garda and fire stations", "#ff3b30"),
    "civic": ("Council, courts and offices", "#4fc3f7"), "transport": ("Bus and rail stations", "#62d39a"),
    "community": ("Libraries, theatres and community centres", "#9be7ff"), "worship": ("Churches and places of worship", "#b8c4c8")}

def classify(p):
    a, h, sf = p.get("amenity"), p.get("healthcare"), p.get("social_facility")
    if a in ("school",): return "school", ("Special school" if "Special" in p.get("name", "") else {"primary": "Primary school", "secondary": "Secondary school"}.get(p.get("school"), "School"))
    if a in ("university", "college"): return "college", "University" if a == "university" else "College"
    if a in ("kindergarten", "childcare"): return "childcare", "Childcare" if a == "childcare" else "Preschool"
    if a == "hospital" or h == "hospital": return "hospital", "Hospital with emergency department" if p.get("emergency") == "yes" else "Hospital"
    if a == "pharmacy" or h == "pharmacy": return "pharmacy", "Pharmacy"
    if a in ("clinic", "doctors") or h in ("clinic", "doctor"): return "health", "GP practice" if a == "doctors" else "Clinic"
    if a == "dentist" or h == "dentist": return "health", "Dentist"
    if a == "social_facility" or sf:
        if sf in ("nursing_home",): return "care", "Nursing home"
        if sf in ("assisted_living", "group_home"): return "care", "Assisted living"
        if sf == "shelter": return "care", "Homeless shelter"
        return "care", "Social services"
    if a in ("police",): return "emergency", "Garda station"
    if a in ("fire_station",): return "emergency", "Fire station"
    if a in ("ambulance_station",) or p.get("emergency") == "ambulance_station": return "emergency", "Ambulance station"
    if a in ("townhall",): return "civic", "Council offices"
    if a in ("courthouse",): return "civic", "Courthouse"
    if p.get("office") == "government": return "civic", "Government offices"
    if a in ("post_office",): return "civic", "Post office"
    if a in ("bus_station",): return "transport", "Bus station"
    if p.get("railway") == "station": return "transport", "Railway station"
    if a in ("library",): return "community", "Library"
    if a in ("theatre", "arts_centre", "cinema"): return "community", {"cinema": "Cinema", "arts_centre": "Arts centre"}.get(a, "Theatre or gallery")
    if a in ("community_centre",): return "community", "Community centre"
    if a in ("place_of_worship",): return "worship", "Church" if p.get("religion") == "christian" else "Place of worship"
    return None, None   # chiropractors, acupuncture, audiologists, podiatrists: left out

def main(src, site):
    t = Transformer.from_crs(4326, 2157, always_xy=True).transform
    back = Transformer.from_crs(2157, 4326, always_xy=True).transform
    M = json.load(open(f"{site}/data/model.json")); C = Point(*M["centre"]); R = M["radius"]
    BJ = json.load(open(f"{site}/data/buildings.json")); BF = BJ["features"]
    BG = [st(t, shape(f["geometry"])) for f in BF]; tree = STRtree(BG)
    places = []
    for f in json.load(open(src))["features"]:
        p = f["properties"]; cat, sub = classify(p)
        if not cat: continue
        g = st(t, shape(f["geometry"]))
        if g.distance(C) > R: continue
        op = p.get("operator:short") or p.get("operator") or ""
        name = p.get("name") or (sub + (f", {p['addr:street']}" if p.get("addr:street") else "") + (f" ({op})" if op and len(op) < 60 else "") + (" (name not in OpenStreetMap)" if cat == "school" else ""))
        places.append({"osm": f["id"], "name": name, "cat": cat, "sub": sub, "g": g, "named": bool(p.get("name")),
                       "web": p.get("website") or p.get("contact:website") or "", "street": p.get("addr:street", "")})
    # merge the same name within 150 m (one site drawn twice in OSM), keeping the larger outline
    keep = []
    for pl in sorted(places, key=lambda x: -x["g"].area):
        if any(k["name"] == pl["name"] and k["g"].distance(pl["g"]) < (150 if pl["named"] else 40) for k in keep): continue
        keep.append(pl)
    for pl in keep:
        g = pl["g"]
        if g.geom_type in ("Polygon", "MultiPolygon"):
            ids = [int(i) for i in tree.query(g, predicate="intersects") if BG[i].intersection(g).area > 0.4 * BG[i].area or BG[i].contains(g.representative_point())]
        else: ids = []
        if not ids:
            near = tree.query_nearest(g.representative_point() if g.geom_type != "Point" else g, max_distance=25)
            ids = [int(i) for i in near][:1]
        pl["ids"] = sorted(ids)
        rp = g.representative_point() if g.geom_type != "Point" else g
        if ids:  # put the marker on the biggest linked building, so it sits on the model
            big = max(ids, key=lambda i: BG[i].area); rp = BG[big].representative_point() if not g.contains(BG[big].representative_point()) or True else rp
        pl["E"], pl["N"] = round(rp.x, 1), round(rp.y, 1)
        props = [BF[i]["properties"] for i in ids]
        mn = lambda k: min([q[k] for q in props if q.get(k) is not None], default=None)
        mx = lambda k: max([q[k] for q in props if q.get(k) is not None], default=None)
        pl.update(fs=mn("fs"), fl=mn("fl"), cf2=mn("cf2"), cf20=mn("cf20"), cf100=mn("cf100"), op=mx("op"), om=mx("om"), oh=mx("oh"), dw=mn("dw"), nhr=mx("nhr"))
    keep.sort(key=lambda x: (list(CATS).index(x["cat"]), x["name"]))
    out = {"source": "OpenStreetMap contributors (ODbL), via Overpass Turbo, 2 December 2026", "cats": {k: {"n": v[0], "col": v[1]} for k, v in CATS.items()},
           "places": [{k: pl[k] for k in ("name", "cat", "sub", "E", "N", "ids", "fs", "fl", "cf2", "cf20", "cf100", "op", "om", "oh", "dw", "nhr", "web", "street", "osm")} for pl in keep]}
    for pl in out["places"]: pl["lonlat"] = [round(v, 6) for v in back(pl["E"], pl["N"])]
    json.dump(out, open(f"{site}/data/keyplaces.json", "w"), separators=(",", ":"), ensure_ascii=False)
    # tag the buildings: kc = key-building category label, kn = the place's name (first place wins)
    for f in BF: f["properties"].pop("kc", None); f["properties"].pop("kn", None)
    for pl in out["places"]:
        for i in pl["ids"]:
            q = BF[i]["properties"]
            if "kc" not in q: q["kc"] = CATS[pl["cat"]][0]; q["kn"] = pl["name"]
    json.dump(BJ, open(f"{site}/data/buildings.json", "w"), separators=(",", ":"), ensure_ascii=False)
    from collections import Counter
    print(len(keep), "places;", dict(Counter(p["cat"] for p in keep)), "; no building:", [p["name"] for p in keep if not p["ids"]])

if __name__ == "__main__": main(sys.argv[1], sys.argv[2])
