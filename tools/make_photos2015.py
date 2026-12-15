"""Sligo from the air, 10 December 2015 -> img/flood2015/ and data/photos2015.json ("From the air, December 2015" on the kiosk).

Sligo County Council photographed the county's floods from an aircraft on 10 December 2015, five days after Storm
Desmond. Ray's copies (Towns/Sligo Flood Photography/Web/web, 2400 px, stamped "© Sligo County Council") carry the
aircraft's GPS position, height and time. The photos taken within 4.5 km of Lady Erin are used here:
  town   IMG_6698-6737  over the town, the Garavogue and Lough Gill's outflow (most taken over the model's circle)
  south  IMG_6738-6775  the flooded turloughs and houses around Carraroe and Ballydoogan, just south of the circle
The GPS is where the aircraft was, not the place in the picture, which is usually a few hundred metres to 2 km away.
The GPS time is UTC, which is Irish time in December; the camera's own clock was wrong and is not used.

Run:  python tools/make_photos2015.py <folder of web jpgs> <site>
Writes <site>/img/flood2015/<name>.jpg (1600 px), <site>/img/flood2015/t/<name>.jpg (360 px) and <site>/data/photos2015.json.
"""
import sys, json, math, glob, os
from PIL import Image
from pyproj import Transformer

LADY_ERIN = (569150.1, 835838.2)          # ITM, the model's centre
RADIUS = 2048.26                          # the model's circle, m
NEAR = 4500                               # keep photos taken within this distance of Lady Erin, m
SKIP = {"IMG_6750.jpg", "IMG_6751.jpg"}   # outside NEAR
TO_ITM = Transformer.from_crs(4326, 2157, always_xy=True)
DIRS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]


def dms(v):
    return float(v[0]) + float(v[1]) / 60 + float(v[2]) / 3600


def main(src, site):
    out_dir = os.path.join(site, "img", "flood2015"); os.makedirs(os.path.join(out_dir, "t"), exist_ok=True)
    items = []
    for f in sorted(glob.glob(os.path.join(src, "IMG_*.jpg"))):
        name = os.path.basename(f)
        if name in SKIP:
            continue
        im = Image.open(f); g = im.getexif().get_ifd(0x8825)
        if 2 not in g or 4 not in g:
            continue
        lat, lon = dms(g[2]), -dms(g[4]) if g.get(3, "W") == "W" else dms(g[4])
        x, y = TO_ITM.transform(lon, lat)
        dx, dy = x - LADY_ERIN[0], y - LADY_ERIN[1]; d = math.hypot(dx, dy)
        if d > NEAR:
            continue
        hh, mm, ss = (int(float(v)) for v in g.get(7, (0, 0, 0)))
        n = int(name[4:8])
        im = im.convert("RGB")
        im.resize((1600, round(1600 * im.height / im.width)), Image.LANCZOS).save(os.path.join(out_dir, name), quality=80, optimize=False, progressive=True)
        im.resize((360, round(360 * im.height / im.width)), Image.LANCZOS).save(os.path.join(out_dir, "t", name), quality=78)
        items.append({"f": name, "g": "town" if n <= 6737 else "south", "lat": round(lat, 6), "lon": round(lon, 6),
                      "x": round(x), "y": round(y), "alt": round(float(g.get(6, 0))), "t": f"{hh:02d}:{mm:02d}",
                      "d": round(d), "dir": DIRS[round(math.degrees(math.atan2(dx, dy)) % 360 / 45) % 8], "in": d <= RADIUS})
        print(name, items[-1]["g"], items[-1]["t"], items[-1]["d"], items[-1]["dir"], "in" if items[-1]["in"] else "")
    res = {"date": "2015-12-10", "credit": "© Sligo County Council", "centre": list(LADY_ERIN), "radius": RADIUS,
           "groups": {"town": "Over the town", "south": "Just south of the model: Carraroe and Ballydoogan"},
           "note": "The point is where the aircraft was when the photo was taken; the place in the picture is usually a few hundred metres to 2 km away.",
           "photos": items}
    with open(os.path.join(site, "data", "photos2015.json"), "w") as fh:
        json.dump(res, fh, separators=(",", ":"))
    print(len(items), "photos;", sum(p["in"] for p in items), "taken over the circle")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else ".")
