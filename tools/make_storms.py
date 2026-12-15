"""Past named storms at the Sligo (Rosses Point) tide gauge -> data/storms.json ("Past storms" on the kiosk, 01 Water arrives).

For each storm below it downloads, from the Marine Institute's ERDDAP server (CC BY 4.0), the Marine Institute's split of the
Rosses Point readings into astronomical tide and storm surge (imiSurgeObservationINTGN, 5-minute values, m OD Malin Head).
Tide + surge is the measured still-water level, so one dataset gives all three.

Written per storm:
  series    [minutes from start, level m OD, surge m] every 10 minutes over the storm's own dates
  peak      the highest measured level, and when
  maxSurge  the largest surge, and when
  whatIf    "if it had come at high tide": the largest surge on the highest tide in the storm's window
  spring    "if it had come on a spring tide": the largest surge on the highest tide within 8 days either side of the
            largest surge (one full spring-neap cycle), with that tide's date
Both "what if" levels are indications only: surge and tide interact (a surge tends to be smaller at high water in shallow
water), so they do not simply add.

Storm names and dates are Met Éireann's / Met Office's (named together since 2015). Keep each window to the storm's own dates.
The gauge records still water: waves and spray over the quay walls are not in these numbers. Sligo data start in October 2017.

Run:  python tools/make_storms.py <site>        (the site's top folder; writes <site>/data/storms.json)
"""
import sys, csv, io, json, urllib.parse, urllib.request, datetime as dt
from pathlib import Path

ERD = "https://erddap.marine.ie/erddap/tabledap/"
STATION, PLACE = "Sligo", "Rosses Point"
STEP = 10            # minutes between points in the replay
SPRING_DAYS = 8      # look this far either side of the largest surge for the spring tide
STORMS = [           # official name, window (UTC), a sentence for the kiosk
    {"name": "Ophelia", "from": "2017-10-15T12:00:00Z", "to": "2017-10-17T12:00:00Z",
     "note": "Ex-hurricane Ophelia, 16 October 2017: a red warning for the whole country."},
    {"name": "Eleanor", "from": "2018-01-02T06:00:00Z", "to": "2018-01-04T06:00:00Z",
     "note": "Eleanor, 2–3 January 2018, arrived on a spring tide: one of the highest water levels at Rosses Point since 2017."},
    {"name": "Brendan", "from": "2020-01-12T12:00:00Z", "to": "2020-01-14T12:00:00Z",
     "note": "Brendan, 13 January 2020: a big surge close to high water gave the highest storm level at Rosses Point in these records."},
    {"name": "Isha", "from": "2024-01-20T12:00:00Z", "to": "2024-01-22T12:00:00Z",
     "note": "Isha, 21–22 January 2024: the second-largest surge at Rosses Point since 2017."},
    {"name": "Ashley", "from": "2024-10-19T12:00:00Z", "to": "2024-10-21T12:00:00Z",
     "note": "Ashley, 20 October 2024, the first named storm of its season."},
    {"name": "Éowyn", "from": "2025-01-23T12:00:00Z", "to": "2025-01-25T12:00:00Z",
     "note": "Éowyn, 24 January 2025: the largest surge at Rosses Point since 2017, but it came near low tide."},
]


def iso(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def z(t):
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


def tide_surge(a, b):
    cons = [f'stationID="{STATION}"', f"time>={a}", f"time<={b}"]
    q = "time,sea_surface_elevation_due_to_tide,sea_surface_elevation_due_to_storm_surge&" + "&".join(urllib.parse.quote(c, safe="=") for c in cons)
    with urllib.request.urlopen(f"{ERD}imiSurgeObservationINTGN.csv?{q}", timeout=240) as r:
        rows = list(csv.reader(io.StringIO(r.read().decode())))[2:]
    out = []
    for t, td, sg in rows:
        try:
            td, sg = float(td), float(sg)
        except ValueError:
            continue
        if -4 < td < 4 and -3 < sg < 3:
            out.append((iso(t), td, sg))
    return out


def main(site):
    site = Path(site); res = []
    for s in STORMS:
        t0, t1 = iso(s["from"]), iso(s["to"])
        R = [r for r in tide_surge(s["from"], s["to"]) if t0 <= r[0] <= t1]
        if not R:
            print(f"  {s['name']}: no readings at {PLACE} in {s['from']} – {s['to']}; skipped"); continue
        bins = {}
        for t, td, sg in R:
            m = round((t - t0).total_seconds() / 60); m -= m % STEP
            if m not in bins or td + sg > bins[m][0] + bins[m][1]:
                bins[m] = (td, sg)
        ser = [[m, round(td + sg, 2), round(sg, 2)] for m, (td, sg) in sorted(bins.items())]
        pk = max(ser, key=lambda r: r[1]); ms = max(ser, key=lambda r: r[2])
        hi = max(ser, key=lambda r: r[1] - r[2]); what = round(hi[1] - hi[2] + ms[2], 2)
        tm = t0 + dt.timedelta(minutes=ms[0])
        W = tide_surge(z(tm - dt.timedelta(days=SPRING_DAYS)), z(tm + dt.timedelta(days=SPRING_DAYS)))
        sp = max(W, key=lambda r: r[1])
        rec = {"id": s["name"].lower(), "name": s["name"], "from": s["from"], "to": s["to"], "note": s["note"],
               "peak": {"m": pk[0], "v": pk[1], "surge": pk[2]},
               "maxSurge": {"m": ms[0], "v": ms[2]},
               "whatIf": what, "highTide": round(hi[1] - hi[2], 2),
               "spring": {"tide": round(sp[1], 2), "t": z(sp[0]), "v": round(sp[1] + ms[2], 2)},
               "series": ser}
        res.append(rec)
        print(f"  {s['name']}: {len(ser)} points, peak {pk[1]} m OD, largest surge {ms[2]} m, "
              f"at the high tide {what} m OD, on the spring tide ({sp[0]:%d %b}, {sp[1]:.2f} m) {rec['spring']['v']} m OD")
    out = {"station": STATION, "place": PLACE, "step_min": STEP, "storms": res,
           "credit": "Water levels, tide and surge: Marine Institute, Irish National Tide Gauge Network, Rosses Point (CC BY 4.0). "
                     "Storm names: Met Éireann and the Met Office.",
           "made": dt.date.today().isoformat()}
    (site / "data" / "storms.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"wrote {site / 'data' / 'storms.json'} ({len(res)} storms)")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
