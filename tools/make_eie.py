"""Google Environmental Insights Explorer (EIE) transport data for Sligo -> data/eie.json.

Input: the EIE transportation CSV export for Sligo (mode, travel_bounds, trips, full/gpc distance km, full/gpc CO2e t, year).
Run: python make_eie.py sligo-transportation.csv <site dir>
EIE models trips from aggregated, anonymised Google location data, per year, for the whole of County Sligo (not the
model's circle). travel_bounds: IN-BOUNDARY (start and end inside), INBOUND (start outside, end inside), OUTBOUND, TOTAL.
GPC columns follow the Global Protocol for Community-Scale GHG inventories: half of each cross-boundary trip's distance
and emissions is counted to the city. Walking, cycling and rail are zero-emission in EIE.
"""
import sys, csv, json, os
src, site = sys.argv[1:3]
rows = list(csv.DictReader(open(src, newline="", encoding="utf-8-sig")))
out = {}
for r in rows:
    m, b, y = r["mode"].strip().upper(), r["travel_bounds"].strip().upper(), int(r["year"])
    out.setdefault(m, {}).setdefault(b, {})[str(y)] = {
        "trips": int(float(r["trips"])), "km": round(float(r["full_distance_km"])), "gpc_km": round(float(r["gpc_distance_km"])),
        "co2": round(float(r["full_co2e_tons"]), 1), "gpc_co2": round(float(r["gpc_co2e_tons"]), 1)}
years = sorted({int(r["year"]) for r in rows})
doc = {"source": "Google Environmental Insights Explorer (EIE), transportation, Sligo", "years": years, "latest": years[-1],
       "note": "Modelled from aggregated, anonymised location data for County Sligo (the whole county). Some modes are missing in some years.",
       "modes": out}
path = os.path.join(site, "data", "eie.json")
json.dump(doc, open(path, "w"), separators=(",", ":"))
print(path, os.path.getsize(path), "bytes;", ", ".join(f"{m} {len(v)}" for m, v in out.items()))
