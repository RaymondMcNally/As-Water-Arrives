"""TII traffic counters on the roads into Sligo -> data/tii.json ("Arriving by road" on the kiosk and projector).

Two TII sources, both CC BY 4.0 (Transport Infrastructure Ireland):
  1. per-vehicle records from the TII open-data portal for one ordinary week, 4-10 March 2019 (the last full pre-Covid
     March: the bulk files stop in 2021). They give the hour, the direction and the vehicle class of every vehicle.
  2. the annual average daily traffic (AADT, both directions) and the HGV share per year for each counter, as shown on
     the public TII traffic data map (trafficdata.tii.ie, "summary/yearly"), saved in tools/tii/yearly_aadt_*.json.
The 2019 week gives the shape of each day (hour by hour, in and out, cars and heavy vehicles); it is scaled to the latest
AADT where the counter is still running. The N16 counter at Barroe stopped in 2021, so its numbers stay as counted in 2019.

Run:  python make_tii.py fetch <workdir>          stream the week's national files and keep the Sligo counters (~1 GB a day)
      python make_tii.py build <workdir> <site>   write data/tii.json
"""
import sys, os, csv, json, glob, math, subprocess, datetime as dt
DAYS = [f"2019-03-{d:02d}" for d in range(4, 11)]
GATES = [  # counter, road, where it is counted, the direction into Sligo, and the road's ref in data/roads.json
    {"id": "N4", "cosit": "1041", "ref": "N4", "inDir": "Northbound", "name": "N4 from the south",
     "via": "Dublin, Collooney, and the N17 and N59, which join it before Sligo", "where": "at Belladrihid, 4 km south of Lady Erin", "scale": True},
    {"id": "N16", "cosit": "1169", "ref": "N16", "inDir": "Westbound", "name": "N16 from the east",
     "via": "Enniskillen, Manorhamilton and Glencar", "where": "at Barroe, 2 km east, on the edge of the model", "scale": False},
    {"id": "N15", "cosit": "20153", "ref": "N15", "inDir": "Southbound", "name": "N15 from the north",
     "via": "Donegal, Bundoran and Drumcliff", "where": "at Tullaghan, Co. Leitrim, 22 km north: traffic near the town is higher", "scale": True},
]
HEAVY = {"HGV_RIG", "HGV_ART", "BUS"}

def fetch(work):
    os.makedirs(work, exist_ok=True)
    pat = "|".join(g["cosit"] for g in GATES)
    for d in DAYS:
        y, m, dd = d.split("-"); out = f"{work}/pv-{d}.csv"
        url = f"https://data.tii.ie/Datasets/TrafficCountData/{y}/{m}/{dd}/per-vehicle-records-{d}.csv"
        subprocess.run(f"curl -s '{url}' | awk -F, 'NR==1 || $1 ~ /^\"?0*({pat})\"?$/' > '{out}'", shell=True, check=True)
        print(out, sum(1 for _ in open(out)) - 1)

def rim_path(site, ref, length=900.0):
    """The road's first `length` metres inside the circle, from where it crosses the rim, in ITM.
    Segments of the road (ref) are chained end to end, each time taking the piece that heads most towards the centre."""
    from shapely.geometry import shape, Point, LineString
    from shapely.ops import transform as st, unary_union, substring
    from pyproj import Transformer
    t = Transformer.from_crs(4326, 2157, always_xy=True).transform
    M = json.load(open(f"{site}/data/model.json")); C = Point(*M["centre"]); R = M["radius"]
    R0 = json.load(open(f"{site}/data/roads.json"))
    segs = []
    for f in R0["features"]:
        if f["properties"].get("ref") != ref: continue
        g = st(t, shape(f["geometry"])); segs += [list(x.coords) for x in getattr(g, "geoms", [g])]
    best = None                                          # the segment end nearest the rim, oriented inward
    for i, c in enumerate(segs):
        for rev in (False, True):
            cc = c[::-1] if rev else c; gap = abs(Point(cc[0]).distance(C) - R)
            if Point(cc[-1]).distance(C) < Point(cc[0]).distance(C) and (best is None or gap < best[0]): best = (gap, i, cc)
    _, i, pts = best; used = {i}; line = list(pts)
    while LineString(line).length < length + 400:
        end = Point(line[-1]); nxt = None
        for j, c in enumerate(segs):
            if j in used: continue
            for cc in (c, c[::-1]):
                if Point(cc[0]).distance(end) < 20:
                    gain = end.distance(C) - Point(cc[-1]).distance(C)
                    if nxt is None or gain > nxt[0]: nxt = (gain, j, cc)
        if not nxt or nxt[0] < -50: break
        used.add(nxt[1]); line += nxt[2][1:]
    ln = LineString(line)
    a = ln.project(ln.interpolate(0))                     # start at the rim crossing
    for d in range(0, int(ln.length), 5):
        if ln.interpolate(d).distance(C) <= R: a = d; break
    s = substring(ln, a, min(a + length, ln.length)).simplify(2)
    return [[round(x, 1), round(y, 1)] for x, y in s.coords]

def build(work, site):
    Y = json.load(open(sorted(glob.glob(os.path.join(os.path.dirname(__file__), "tii", "yearly_aadt_*.json")))[-1]))
    gates = []
    for G in GATES:
        cnt = {k: {d: [[0] * 24 for _ in range(4)] for d in DAYS} for k in ("x",)}["x"]   # per day: in, out, in heavy, out heavy
        for d in DAYS:
            for r in csv.DictReader(open(f"{work}/pv-{d}.csv")):
                if r["cosit"].lstrip("0") != G["cosit"]: continue
                inn = r["lanename"].startswith(G["inDir"]); h = int(r["hour"]); hv = r["classname"] in HEAVY
                cnt[d][0 if inn else 1][h] += 1
                if hv: cnt[d][2 if inn else 3][h] += 1
        yrs = {r["year"]: r for r in Y[G["cosit"]] if r["coverage"] >= 0.8}
        y19 = yrs.get(2019); last = max(yrs) if yrs else None
        k = (yrs[last]["aadt"] / y19["aadt"]) if (G["scale"] and y19 and last) else 1.0
        kind = lambda d: "sat" if dt.date.fromisoformat(d).weekday() == 5 else "sun" if dt.date.fromisoformat(d).weekday() == 6 else "wk"
        prof = {}
        for kd in ("wk", "sat", "sun"):
            ds = [d for d in DAYS if kind(d) == kd]
            prof[kd] = [[round(sum(cnt[d][j][h] for d in ds) / len(ds) * k) for h in range(24)] for j in range(4)]
        two = sum(sum(cnt[d][0]) + sum(cnt[d][1]) for d in DAYS) / len(DAYS)
        gates.append({**{x: G[x] for x in ("id", "name", "via", "where", "ref")}, "cosit": G["cosit"],
                      "year": last if G["scale"] else 2019, "scale": round(k, 3), "week_aadt_2019": round(two),
                      "aadt": [[y, r["aadt"], round(r["hgvPml"] / 10, 1) if r["hgvPml"] is not None else None] for y, r in sorted(yrs.items())],
                      "path": rim_path(site, G["ref"]), "hours": prof})
        print(G["id"], "scale", round(k, 3), "weekday in", sum(prof["wk"][0]), "out", sum(prof["wk"][1]), "peak in", max(range(24), key=lambda h: prof["wk"][0][h]))
    doc = {"source": "Transport Infrastructure Ireland traffic counters (CC BY 4.0): per-vehicle records 4-10 March 2019, scaled to the latest annual average daily traffic",
           "week": "4–10 March 2019", "gates": gates}
    json.dump(doc, open(f"{site}/data/tii.json", "w"), separators=(",", ":"))
    print(f"{site}/data/tii.json", os.path.getsize(f"{site}/data/tii.json"), "bytes")

if __name__ == "__main__":
    {"fetch": lambda: fetch(sys.argv[2]), "build": lambda: build(sys.argv[2], sys.argv[3])}[sys.argv[1]]()
