"""Sligo from the air, 10 December 2015 -> img/flood2015/ and data/photos2015.json ("From the air, December 2015" on the kiosk).

Sligo County Council photographed the county's floods from an aircraft on 10 December 2015, five days after Storm
Desmond. Ray's copies (Towns/Sligo Flood Photography/Web/web, 2400 px, stamped "© Sligo County Council") are used here,
the ones taken within 4.5 km of Lady Erin:
  town   IMG_6698-6737  over the town, the Garavogue and Lough Gill's outflow
  south  IMG_6738-6775  the flooded turloughs and houses around Carraroe and Ballydoogan, just south of the circle

Camera positions, times and poses come from the Site Models alignment data (SligoTown_Site_Models, data/flood/
flood_photos.json, or a newer flood_photo_poses.json exported from its align.html): the GPS position interpolated along
the flight where the GPS repeated, and, where a photo has been aligned, its pose (camera C in ITM / m OD, heading
clockwise from grid north, tilt below horizontal, roll, fpx = focal length in pixels of the 5500 px wide frame, principal
point (2750, 1833.5)). The web copies are the 5500 px frame scaled down and cropped at the bottom only.

For a photo with a pose this works out its ground footprint: the outline of the ground the photo shows, traced by casting
rays from the edges of the frame onto the 8 m terrain (outside the model's square, a flat 3 m OD), cut off 6 km from the
camera. The kiosk, projector and story screen use the pose to draw the model over the photo and to light the footprint.

Run:  python tools/make_photos2015.py <folder of web jpgs> <site> [poses.json]
      (poses.json defaults to tools/flood2015/flood_photos.json; drop a newer export from align.html there, or pass it)
Writes <site>/img/flood2015/<name>.jpg (1600 px), <site>/img/flood2015/t/<name>.jpg (360 px) and <site>/data/photos2015.json.
"""
import sys, json, math, glob, os
import numpy as np
from PIL import Image
from pyproj import Transformer

LADY_ERIN = (569150.1, 835838.2)          # ITM, the model's centre
RADIUS = 2048.26                          # the model's circle, m
NEAR = 4500                               # keep photos taken within this distance of Lady Erin, m
FW, CX, CY = 5500, 2750, 1833.5           # the full frame, px
REACH = 6000                              # cut the footprint off this far from the camera, m
TO_LL = Transformer.from_crs(2157, 4326, always_xy=True)
DIRS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]


def load_terrain(site):
    m = json.load(open(os.path.join(site, "data", "model", "terrain.json"))); g = m["grids"]["dtm8m"]
    q = np.fromfile(os.path.join(site, "data", "model", "dtm8m.bin"), dtype="<i2").reshape(g["n"], g["n"]) / 100.0
    X0, Y0 = m["origin"]; n, step = g["n"], g["step"]

    def z(E, N):
        c, r = (E - X0) / step, (N - Y0) / step
        if c < 0 or r < 0 or c > n - 1 or r > n - 1:
            return 3.0
        c0, r0 = min(n - 2, int(c)), min(n - 2, int(r)); tx, ty = c - c0, r - r0
        return float((q[r0, c0] * (1 - tx) + q[r0, c0 + 1] * tx) * (1 - ty) + (q[r0 + 1, c0] * (1 - tx) + q[r0 + 1, c0 + 1] * tx) * ty)
    return z


def axes(h, t, r):
    h, t, r = map(math.radians, (h, t, r))
    f = np.array([math.sin(h) * math.cos(t), math.cos(h) * math.cos(t), -math.sin(t)])
    r0 = np.array([math.cos(h), -math.sin(h), 0.0]); u0 = np.cross(r0, f)
    right = math.cos(r) * r0 + math.sin(r) * u0
    return f, right, np.cross(right, f)


def footprint(P, ground, fh):
    """Outline of the ground seen in the frame (px 0..FW, 0..fh), ITM, as a closed ring."""
    f, right, up = axes(P["heading"], P["tilt"], P["roll"]); C = np.array(P["C"]); fp = P["fpx"]
    edge = [(x, 0) for x in np.linspace(0, FW, 24)] + [(FW, y) for y in np.linspace(0, fh, 14)][1:] + \
           [(x, fh) for x in np.linspace(FW, 0, 24)][1:] + [(0, y) for y in np.linspace(fh, 0, 14)][1:]
    ring = []
    for x, y in edge:
        v = f + (x - CX) / fp * right - (y - CY) / fp * up; v /= np.linalg.norm(v)
        hz = math.hypot(v[0], v[1]) or 1e-9
        hit = None
        if v[2] < -0.002:
            lo, hi = 0.0, REACH / hz
            if C[2] + v[2] * hi <= ground(C[0] + v[0] * hi, C[1] + v[1] * hi):
                for _ in range(40):
                    m = (lo + hi) / 2; p = C + v * m
                    lo, hi = (m, hi) if p[2] > ground(p[0], p[1]) else (lo, m)
                hit = C + v * hi
        if hit is None:                                    # above the horizon or beyond the reach: cut off at the reach
            hit = C + np.array([v[0] / hz, v[1] / hz, 0]) * REACH
        ring.append([round(float(hit[0])), round(float(hit[1]))])
    return ring + [ring[0]]


def main(src, site, poses):
    data = json.load(open(poses)); P = {p["file"].lower(): p for p in data["photos"]}
    ground = load_terrain(site)
    out_dir = os.path.join(site, "img", "flood2015"); os.makedirs(os.path.join(out_dir, "t"), exist_ok=True)
    items = []
    for f in sorted(glob.glob(os.path.join(src, "IMG_*.jpg"))):
        name = os.path.basename(f); rec = P.get(name.lower())
        if not rec:
            continue
        x, y, alt = rec["cam"]
        dx, dy = x - LADY_ERIN[0], y - LADY_ERIN[1]; d = math.hypot(dx, dy)
        if d > NEAR:
            continue
        im = Image.open(f).convert("RGB"); fh = im.height * FW / im.width      # the visible frame height in 5500 px units
        out = os.path.join(out_dir, name)
        if not os.path.exists(out):
            im.resize((1600, round(1600 * im.height / im.width)), Image.LANCZOS).save(out, quality=80, progressive=True)
            im.resize((360, round(360 * im.height / im.width)), Image.LANCZOS).save(os.path.join(out_dir, "t", name), quality=78)
        lon, lat = TO_LL.transform(x, y)
        n = int(name[4:8])
        it = {"f": name, "g": "town" if n <= 6737 else "south", "lat": round(lat, 6), "lon": round(lon, 6),
              "x": round(x), "y": round(y), "alt": round(alt), "t": rec["time"][:5], "d": round(d),
              "dir": DIRS[round(math.degrees(math.atan2(dx, dy)) % 360 / 45) % 8], "in": d <= RADIUS, "fh": round(fh, 1)}
        pose = rec.get("pose")
        if pose and pose.get("status") in ("fitted", "approximate", "hand"):
            it["pose"] = {"C": [round(v, 1) for v in pose["C"]], "heading": round(pose["heading"], 3), "tilt": round(pose["tilt"], 3),
                          "roll": round(pose["roll"], 3), "fpx": round(pose["fpx"], 1), "status": pose["status"]}
            it["fp"] = footprint(pose, ground, fh)
        items.append(it)
    res = {"date": "2015-12-10", "credit": "© Sligo County Council", "centre": list(LADY_ERIN), "radius": RADIUS,
           "frame": [FW, CX, CY], "poses_from": os.path.basename(poses),
           "groups": {"town": "Over the town", "south": "Just south of the model: Carraroe and Ballydoogan"},
           "note": "The dot is where the aircraft was. Where a photo has been aligned to the model, the lit outline is the ground it shows.",
           "photos": items}
    with open(os.path.join(site, "data", "photos2015.json"), "w") as fh_:
        json.dump(res, fh_, separators=(",", ":"))
    st = {}
    for i in items:
        k = i.get("pose", {}).get("status", "none"); st[k] = st.get(k, 0) + 1
    print(len(items), "photos;", sum(i["in"] for i in items), "taken over the circle; poses:", st)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else ".", sys.argv[3] if len(sys.argv) > 3 else "tools/flood2015/flood_photos.json")
