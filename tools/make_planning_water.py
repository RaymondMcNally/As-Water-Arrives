"""Planning applications in the circle, every decision, with the water each site meets -> data/planning_water.json
for the kiosk's "Water arrives" counts and the "Building and the water" questions in "Ask the town".
Usage: python3 make_planning_water.py <classified .gpkg> <site>
Input: Sligo_Planning_Applications_classified.gpkg (Sligo County Council applications 2017-2026 from the Department of
Housing's national planning applications, each classified from its description: type, decision after appeal, retention,
protected structure, solar). Kept: the site outline (or point), year received, type, outcome, those flags, a short
description and the ePlanning link. Left out: addresses; applicants' names are removed from the descriptions.
reach: for every flood shape the kiosk can show (data/flood.json, opw_flood.json, opw_future.json), the sites it meets,
keyed "src|level|rp|fut" exactly as kiosk.js and project.js build it."""
import sys, json, re, geopandas as gpd
from shapely.geometry import shape, Point
GPKG, SITE = sys.argv[1:3]
M = json.load(open(f'{SITE}/data/model.json')); CX, CY = M['centre']; R = M['radius']; circ = Point(CX, CY).buffer(R)

# type groups and outcomes (colours and names are in js/utilities.js, AW.PW)
GROUP = {'New dwelling (one-off)': 'homes', 'Multi-unit housing': 'homes', 'Replacement dwelling': 'homes', 'Change of use to residential': 'homes',
         'Dwelling revision (house type/as-built)': 'homes', 'Domestic extension/alteration': 'ext', 'Commercial': 'com',
         'Community & institutional': 'civ', 'Energy & utility': 'nrg', 'Non-building works': 'works', 'Agricultural': 'other', 'Other / unclear': 'other'}
def outcome(fo):
    return 'g' if fo.startswith('Granted') else 'r' if fo.startswith('Refused') else 'w' if fo == 'Withdrawn' else 'i' if fo.startswith('Invalid') else 'p'

# applicants' names out of the descriptions
VERB = {'intend': 'intends', 'intends': 'intends', 'are applying': 'is applying', 'am applying': 'is applying', 'is applying': 'is applying',
        'wish': 'wishes', 'wishes': 'wishes', 'hereby apply': 'hereby applies', 'apply': 'applies'}
NAMES = [
    (re.compile(r"^\s*(?:we|i)\b\s*,?\s*[^.;:]{1,80}?,?\s+(intend|are applying|am applying|wish|hereby apply|apply)", re.I), lambda m: 'The applicant ' + VERB[m.group(1).lower()]),
    (re.compile(r"^\s*[A-Z][\w'’.-]+(?:\s+(?:and|&)\s+[A-Z][\w'’.-]+)?(?:\s+[A-Z][\w'’.-]+){0,3}\s+(intends?|are applying|is applying|wish(?:es)?)\s+to\s+apply", re.M), lambda m: 'The applicant ' + VERB[m.group(1).lower()] + ' to apply'),
    (re.compile(r"\bon behalf of\s+[^,.;:()]{2,60}", re.I), 'on behalf of the applicant'),
    (re.compile(r"\b(?:Mr|Mrs|Ms|Miss|Dr)\.?\s+[A-Z][\w'’-]+(?:\s+(?:and|&)\s+(?:Mr|Mrs|Ms|Miss|Dr)?\.?\s*[A-Z][\w'’-]+)?(?:\s+[A-Z][\w'’-]+)?"), '[name removed]')]
def clean(t):
    t = re.sub(r'^\s*(?:PP|PR)\s*-\s*', '', (t or '').strip())
    for rx, rep in NAMES: t = rx.sub(rep, t)
    t = re.sub(r'\s+', ' ', t).strip(); return t[:1].upper() + t[1:]

G = gpd.read_file(GPKG).to_crs(2157)
G['geometry'] = G.geometry.make_valid()
G = G[G.intersects(circ)].sort_values(['Year', 'ApplicationNumber']).reset_index(drop=True)
apps = []
for _, a in G.iterrows():
    g = a.geometry.simplify(0.5); rp = g.representative_point()
    polys = [g] if g.geom_type == 'Polygon' else [p for p in getattr(g, 'geoms', []) if p.geom_type == 'Polygon']
    rings = [[[round(x, 1), round(y, 1)] for x, y in p.exterior.coords] for p in polys if p.area > 1]
    d = clean(a.DevelopmentDescription)
    apps.append({'app': a.ApplicationNumber, 'y': int(a.Year), 'k': GROUP.get(a.DevCategory, 'other'), 'cat': a.DevCategory, 'o': outcome(a.FinalOutcome),
                 'ret': int(a.RetentionAny == 'Y'), 'ps': int(a.ProtectedStructure == 'Y'), 'sol': int('solar' in str(a.EnergyUtilityType or '')),
                 'd': d[:220] + ('…' if len(d) > 220 else ''), 'url': a.LinkAppDetails, 'p': [round(rp.x, 1), round(rp.y, 1)], **({'rings': rings} if rings else {})})

# which sites each flood shape meets
def jsnum(v): v = float(v); return str(int(v)) if v.is_integer() else repr(v)
def key(p): return '|'.join([p['src'], jsnum(p['level']), str(p.get('rp', '') or ''), p.get('fut') or ''])
F = [f for f in json.load(open(f'{SITE}/data/flood.json'))['features']]
F += [{'properties': {'src': 'opw', 'level': f['properties']['aep'], 'fut': 'now'}, 'geometry': f['geometry']} for f in json.load(open(f'{SITE}/data/opw_flood.json'))['features']]
F += json.load(open(f'{SITE}/data/opw_future.json'))['features']
W = gpd.GeoDataFrame({'k': [key(f['properties']) for f in F]}, geometry=[shape(f['geometry']) for f in F], crs=4326).to_crs(2157)
W['geometry'] = W.geometry.make_valid()
reach = {}
for _, w in W.iterrows():
    hit = G.index[G.intersects(w.geometry)].tolist()
    reach[w.k] = sorted(set(reach.get(w.k, [])) | set(hit))
today = set(reach.get('opw|1||now', [])) | set(reach.get('coast|0|100|', []))   # today's 1-in-100: river 1% a year, or the sea
for i in today: apps[i]['fz'] = 1

out = {'source': 'Sligo County Council planning applications 2017-2026, Department of Housing national planning applications (CC BY 4.0), '
                 'classified from the descriptions; flood shapes from data/flood.json, opw_flood.json and opw_future.json',
       'first': min(a['y'] for a in apps), 'last': max(a['y'] for a in apps), 'apps': apps, 'reach': reach}
json.dump(out, open(f'{SITE}/data/planning_water.json', 'w'), separators=(',', ':'))
print(len(apps), 'applications;', len(today), "in today's 1-in-100 flood zones;", len(reach), 'flood shapes')
