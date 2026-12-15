/* Kiosk for the A-IARG 2027 Sligo model. Visitors raise water, ask questions of the town and switch map layers;
   everything they choose is sent to the projector windows (project.html?out and ?out=2) over a BroadcastChannel. */
(async function () {
  'use strict';
  const { $, esc, fmtN, toITM, fromITM, getJSON, bus } = AW;
  const { BF, AF, fmtField, normKey, run, summary, PRESETS, C, areaColours } = Q;

  const cfg = await getJSON('exhibition/config.json').catch(() => ({ staffPin: '1234', idleSeconds: 180 }));
  const ACC = await AW.access.ready, open = id => ACC.open(id);       // section switches (access.json, admin.html; staff panel overrides)
  const SRC0 = [['sea', { level: 3.0 }], ['lake', { level: 6.0 }], ['opw', { level: 10, fut: 'now' }], ['coast', { level: 1, rp: 100 }]].find(([k]) => open('src-' + k)) || ['sea', { level: 3.0 }];
  const WATER_ON = () => open('tab-water') && SRC0 && open('src-' + SRC0[0]);
  const boot = m => { $('#bootMsg').textContent = m; };

  // ---------------------------------------------------------------- data
  boot('Loading buildings, census areas and water…');
  const [BJ, AJ, ZJ, RJ, CJ, WJ, FJ, MJ] = await Promise.all(['buildings', 'areas', 'zoning', 'roads', 'context', 'water', 'flood', 'model'].map(n => getJSON(`data/${n}.json`)));
  const OPW = await getJSON('data/opw_flood.json');
  OPW.features.forEach(f => FJ.features.push({ type: 'Feature', properties: { src: 'opw', level: f.properties.aep, fut: 'now', ha: f.properties.ha }, geometry: f.geometry }));
  // OPW future maps: the sea about 2100 (+0.5 to +2.0 m) at 1 in 2, 20 and 100 years; the river's mid-range and high-end futures
  (await getJSON('data/opw_future.json').catch(() => ({ features: [] }))).features.forEach(f => FJ.features.push(f));
  const OPWNAME = { 10: '1 in 10 years', 5: '1 in 20 years', 1: '1 in 100 years', 0.1: '1 in 1,000 years' };
  const FUTNAME = { now: 'today', m: 'mid-range future', h: 'high-end future' };
  const RISENAME = { 0: 'today', 0.5: 'mid-range future', 1: 'high-end future', 1.5: 'high+ future', 2: 'high++ future' };
  const D = { B: BJ.features, A: AJ.features, SA: {} };
  D.A.forEach((a, i) => { D.SA[a.properties.sa_pub2022] = a.properties; });
  const LEVELS = { opw: [10, 5, 1], opwF: [10, 1, 0.1], coast: [0, 0.5, 1, 1.5, 2], sea: [...new Set(FJ.features.filter(f => f.properties.src === 'sea').map(f => f.properties.level))].sort((a, b) => a - b),
                   lake: [...new Set(FJ.features.filter(f => f.properties.src === 'lake').map(f => f.properties.level))].sort((a, b) => a - b) };

  // ---------------------------------------------------------------- state (what the projector shows)
  const LAYERS = [
    { id: 'roads', n: 'Roads', s: 'Cut into the model', col: '#ffffff', on: true },
    { id: 'water', n: 'Water today', s: 'River, harbour, bay, lake', col: C.water, on: true },
    { id: 'tide', n: 'The sea now', s: 'Live tide at Rosses Point', col: '#4fc3f7', on: false },
    { id: 'areas', n: 'Census areas', s: 'Coloured by the indicator below', col: '#3fb0c4', on: false },
    { id: 'zoning', n: 'Zoning', s: 'Development plan', col: '#c88bd0', on: false },
    { id: 'mon', n: 'Recorded monuments', s: 'National Monuments Service', col: '#62d39a', on: false },
    { id: 'scheme', n: 'Proposed river crossing', s: 'Garavogue road and bridge', col: C.scheme, on: false },
    { id: 'relief', n: 'Shaded relief', s: 'Light on the hills', col: '#8a9a9c', on: false },
    { id: 'grid', n: 'Tile grid', s: 'The 52 printed tiles', col: '#f0a54a', on: false },
    { id: 'opw', n: 'OPW flood maps', s: 'River: 1 in 10, 20 and 100 years', col: '#8f86ff', on: false },
    { id: 'buses', n: 'Town buses', s: 'S1, S2 and S3, from the timetable', col: '#ff4f7b', on: false },
    { id: 'traffic', n: 'Traffic', s: 'Main roads, typical for the time of day', col: '#e53935', on: false }
  ];
  const DEF = () => ({ tab: 'water', src: SRC0[0], level: 3.0, ...SRC0[1], flood: WATER_ON(), preset: -1, query: null, layers: Object.fromEntries(LAYERS.map(l => [l.id, l.on])), areaKey: 'pct_ber_e_to_g', busFast: false, rp: 100, fut: 'now', planY: 2026, planOnly: false, solo: true });
  // shaded relief under every layer: its brightness (0–100) is set on 03 On the model, kept in this browser and not reset when the kiosk goes idle
  const RKEY = 'aiarg-relief';
  let RL = (() => { try { const v = localStorage.getItem(RKEY); return v === null || !isFinite(+v) ? 40 : +v; } catch (e) { return 40; } })();
  let K = DEF(), touched = false, lastTouch = Date.now(), TD = { ok: false };   // TD: the sea now (live tide)
  let litB = new Set(), litA = new Set(), litP = [], planWaterOn = true, lastPQ = null, ready = false, lastL = [], lastQ = null, lastLayer = null;
  const screens = new Set();                                // story screens open (screen.html on the large monitor)
  const P = bus(m => { if (ready) onMsg(m); });
  const outs = new Set();                                   // projector windows open (0 = projector 1, 1 = projector 2)
  const nProj = () => { try { return (JSON.parse(localStorage.getItem('aiarg-projector-v2') || '{}').n) === 2 ? 2 : 1; } catch (e) { return 1; } };

  const BUS = await AW.buses();
  const UT = await AW.utilities();
  Object.values(UT).forEach(u => LAYERS.push({ id: u.id, n: u.name, s: u.sub, col: u.col, on: false }));
  const PL = await AW.planning(); if (PL) LAYERS.push({ id: 'planning', n: 'Planning permissions', s: 'Granted since 2017, year by year', col: AW.PLAN.homes[0], on: false });
  const PWD = await AW.planWater();                                  // every planning application since 2017, with the water each site meets
  const NW = await AW.newhomes(); if (NW) LAYERS.push({ id: 'newhomes', n: 'New homes sold', s: 'Property Price Register, 2010 to today', col: AW.NEWHOMES[3][2], on: false });
  const RG = await AW.registers(); if (RG) LAYERS.push({ id: 'land', n: 'Vacant and zoned land', s: 'Council registers: vacant sites, land for housing', col: AW.VACANT[0], on: false });
  const SH = await AW.shoreline(); if (SH) LAYERS.push({ id: 'shore', n: 'Shoreline of the docks', s: 'Land won from the sea, 1837 to today', col: AW.SHORE.after_1910[0], on: false });
  const NA = await AW.nature(); if (NA) LAYERS.push({ id: 'nature', n: 'Protected nature sites', s: 'SAC, SPA and pNHA (NPWS)', col: AW.NATURE.sac[0], on: false });
  // Google Environmental Insights Explorer: trips, distance and CO2e by mode and year, for County Sligo (not mapped)
  const EIE = await getJSON('data/eie.json').catch(() => null);
  const EM = [['AUTOMOBILE', 'Car', '#e53935'], ['ON FOOT', 'On foot', '#62d39a'], ['CYCLING', 'Bike', '#f0a54a'], ['BUS', 'Bus', '#ff4f7b'], ['RAIL', 'Train', '#8f86ff']];
  const eie = (m, b = 'TOTAL', y = EIE && EIE.latest) => EIE && EIE.modes[m] && EIE.modes[m][b] && EIE.modes[m][b][y] || null;
  const eieAll = (y = EIE && EIE.latest) => EM.reduce((t, [m]) => t + ((eie(m, 'TOTAL', y) || {}).trips || 0), 0);
  const eiePct = (m, y) => { const a = eieAll(y), r = eie(m, 'TOTAL', y); return a && r ? 100 * r.trips / a : null; };
  const mil = v => v >= 1e6 ? fmtN(v / 1e6, 1) + ' million' : fmtN(Math.round(v / 1000)) + ',000';
  const pctTxt = v => v == null ? '—' : v < 1 ? 'under 1%' : fmtN(v, 0) + '%';
  const eieModeChart = () => ({ title: `Trips in, into and out of County Sligo in ${EIE.latest}, millions (Google EIE)`, bars: EM.filter(([m]) => eie(m)).map(([m, n]) => [n, Math.round(eie(m).trips / 1e5) / 10, false]) });
  const eieCarChart = () => ({ title: 'Car trips in, into and out of County Sligo each year, millions (Google EIE)', bars: EIE.years.filter(y => eie('AUTOMOBILE', 'TOTAL', y)).map(y => [String(y), Math.round(eie('AUTOMOBILE', 'TOTAL', y).trips / 1e5) / 10, y === EIE.latest]) });
  // key buildings (OpenStreetMap): schools, hospitals, care, emergency services and the rest, matched to the model's buildings
  const KP = open('layer-key') ? await getJSON('data/keyplaces.json').catch(() => null) : null;
  if (KP) LAYERS.push({ id: 'key', n: 'Key buildings', s: 'Schools, hospitals, care homes, Garda and fire', col: '#ff4f7b', on: false });
  const keyOn = new Set(Object.keys(KP ? KP.cats : {}).filter(c => c !== 'worship' && c !== 'pharmacy'));
  const keyField = () => K.src === 'opw' ? { now: 'op', m: 'om', h: 'oh' }[K.fut] : K.src === 'coast' ? 'cf' + K.rp : K.src === 'sea' ? 'fs' : 'fl';
  const keyWet = pl => { if (!K.flood) return false; const v = pl[keyField()]; return v != null && (K.src === 'opw' ? v >= K.level : v <= K.level); };
  const keyToday = pl => (pl.cf100 != null && pl.cf100 <= 0) || (pl.op || 0) >= 1 ? 'wet' : pl.cf100 != null && pl.cf100 <= 1 ? 'soon' : '';
  const NH = await AW.niah(); if (NH) LAYERS.push({ id: 'niah', n: 'Architectural heritage', s: 'NIAH buildings, by rating', col: AW.NIAH.National[0], on: false });
  const PW = await AW.power(); if (PW) LAYERS.push({ id: 'power', n: 'Electricity', s: 'Lines, substations, transformers', col: AW.POWER.sub[0], on: false });
  const AR = await AW.arrivals(); if (AR) LAYERS.push({ id: 'arrive', n: 'Arriving by road', s: 'TII counters on the N4, N15 and N16', col: AW.ARRIVE.in, on: false });
  const CY = await AW.cycling(); if (CY) LAYERS.push({ id: 'cycle', n: 'Cycle routes', s: 'Tracks, shared paths and lanes', col: AW.CYCLE.track[0], on: false });
  for (let i = LAYERS.length - 1; i >= 0; i--) if (!open('layer-' + LAYERS[i].id)) LAYERS.splice(i, 1);
  K = DEF();
  const TT = AW.traffic; TT.setConfigKey(cfg.tomtomKey); let ttB = -1, ttErr = '', ttRetry = 0;
  const TY = AW.typicalTraffic, RC = AW.trafficRec; let tyStep = null;
  const LV = [.3, .6, .8, 1];                                   // recorded level → the colour scale typical traffic uses
  const recDay = () => { const d = RC.bestDay(); return d && d.n === typFC.features.length ? d : null; };
  const live = () => !!TT.key() && !ttErr;                  // live TomTom when there is a working key, typical traffic otherwise

  // ---------------------------------------------------------------- map
  boot('Drawing the map…');
  const ring = MJ.circle;                                                  // GeoJSON polygon, lon/lat
  const [X0, Y0] = MJ.origin, SZ = MJ.size;
  const corners = [[X0, Y0 + SZ], [X0 + SZ, Y0 + SZ], [X0 + SZ, Y0], [X0, Y0]].map(([e, n]) => fromITM(e, n));
  const outside = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-9, 53.8], [-7.8, 53.8], [-7.8, 54.8], [-9, 54.8], [-9, 53.8]], ring.coordinates[0].slice().reverse()] } };
  const tileFC = { type: 'FeatureCollection', features: MJ.tiles.map(t => ({ type: 'Feature', properties: { ref: t.ref }, geometry: { type: 'Polygon', coordinates: [[[t.x0, t.y0], [t.x0 + 575, t.y0], [t.x0 + 575, t.y0 + 575], [t.x0, t.y0 + 575], [t.x0, t.y0]].map(([e, n]) => fromITM(e, n))] } })) };
  const [cLon, cLat] = fromITM(MJ.centre[0], MJ.centre[1]);
  const map = new maplibregl.Map({
    container: 'map', attributionControl: false, antialias: true, maxPitch: 70, dragRotate: true,
    center: [cLon, cLat], zoom: 13.15, pitch: 42, bearing: -18,
    style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#050d10' } }] }
  });
  const homeView = () => map.flyTo({ center: [cLon, cLat], zoom: 13.15, pitch: 42, bearing: -18, duration: 1400 });
  await new Promise(r => map.on('load', r));
  map.addSource('hs', { type: 'image', url: 'data/hillshade.png', coordinates: corners });
  map.addSource('a', { type: 'geojson', data: AJ });
  map.addSource('z', { type: 'geojson', data: ZJ });
  map.addSource('w', { type: 'geojson', data: WJ });
  map.addSource('f', { type: 'geojson', data: FJ });
  map.addSource('r', { type: 'geojson', data: RJ });
  map.addSource('mon', { type: 'geojson', data: CJ.monuments });
  map.addSource('b', { type: 'geojson', data: BJ });
  map.addSource('out', { type: 'geojson', data: outside });
  map.addSource('ring', { type: 'geojson', data: { type: 'Feature', geometry: ring } });
  map.addSource('tiles', { type: 'geojson', data: tileFC });
  map.addSource('scheme', { type: 'geojson', data: { type: 'Feature', geometry: MJ.scheme } });
  map.addLayer({ id: 'hs', type: 'raster', source: 'hs', paint: { 'raster-opacity': .5, 'raster-saturation': -1, 'raster-brightness-max': .55 } });
  map.addLayer({ id: 'area-fill', type: 'fill', source: 'a', layout: { visibility: 'none' }, paint: { 'fill-color': 'rgba(0,0,0,0)', 'fill-opacity': .55 } });
  map.addLayer({ id: 'zoning', type: 'fill', source: 'z', layout: { visibility: 'none' }, paint: { 'fill-color': ['coalesce', ['get', 'colour'], '#555'], 'fill-opacity': .45 } });
  map.addLayer({ id: 'water', type: 'fill', source: 'w', paint: { 'fill-color': '#164a6b', 'fill-opacity': .95 } });
  map.addSource('opw', { type: 'geojson', data: OPW });
  map.addLayer({ id: 'opw', type: 'fill', source: 'opw', layout: { visibility: 'none' }, paint: { 'fill-color': ['match', ['get', 'aep'], 10, C.opwBands[10], 5, C.opwBands[5], C.opwBands[1]], 'fill-opacity': .6 } });
  map.addLayer({ id: 'flood', type: 'fill', source: 'f', filter: ['==', 'level', -1], paint: { 'fill-color': C.sea, 'fill-opacity': .55 } });
  map.addLayer({ id: 'flood-line', type: 'line', source: 'f', filter: ['==', 'level', -1], paint: { 'line-color': '#bfe6ff', 'line-width': 1.2 } });
  map.addLayer({ id: 'roads', type: 'line', source: 'r', paint: { 'line-color': '#7f9ba1', 'line-opacity': .7, 'line-width': ['match', ['get', 'fclass'], ['motorway', 'trunk', 'primary'], 2.2, ['secondary', 'tertiary'], 1.5, .8] } });
  map.addLayer({ id: 'scheme', type: 'fill', source: 'scheme', layout: { visibility: 'none' }, paint: { 'fill-color': C.scheme, 'fill-opacity': .85 } });
  map.addLayer({ id: 'b', type: 'fill-extrusion', source: 'b', paint: { 'fill-extrusion-color': '#2a4249', 'fill-extrusion-height': ['coalesce', ['get', 'h'], 4], 'fill-extrusion-opacity': .95 } });
  map.addLayer({ id: 'a-sel', type: 'line', source: 'a', paint: { 'line-color': C.match, 'line-width': ['case', ['boolean', ['feature-state', 'sel'], false], 2.4, 0] } });
  map.addLayer({ id: 'mon', type: 'circle', source: 'mon', layout: { visibility: 'none' }, paint: { 'circle-radius': 4, 'circle-color': '#0b151b', 'circle-stroke-color': '#62d39a', 'circle-stroke-width': 1.6 } });
  map.addLayer({ id: 'tiles', type: 'line', source: 'tiles', layout: { visibility: 'none' }, paint: { 'line-color': '#f0a54a', 'line-width': 1, 'line-opacity': .7 } });
  // town buses: the route lines, and a dot for each bus, moved several times a second from the timetable
  const busLines = { type: 'FeatureCollection', features: BUS.lines.map(l => ({ type: 'Feature', properties: { col: BUS.routes[l.r].col }, geometry: { type: 'LineString', coordinates: l.x.map((x, i) => fromITM(x, l.y[i])) } })) };
  map.addSource('bus-lines', { type: 'geojson', data: busLines });
  if (AR) {                                                          // arriving by road: each counted road from the rim, width by vehicles an hour
    map.addSource('arrive', { type: 'geojson', data: { type: 'FeatureCollection', features: AR.gates.map((g, i) => ({ type: 'Feature', id: i, properties: { w: 2 }, geometry: { type: 'LineString', coordinates: g.path.map(p => fromITM(...p)) } })) } });
    map.addLayer({ id: 'arrive', type: 'line', source: 'arrive', layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': AW.ARRIVE.in, 'line-opacity': .9, 'line-width': ['get', 'w'] } });
  }
  if (KP) {
    map.addSource('key', { type: 'geojson', data: { type: 'FeatureCollection', features: KP.places.map((p, i) => ({ type: 'Feature', id: i, properties: { i, cat: p.cat, col: KP.cats[p.cat].col, wet: 0 }, geometry: { type: 'Point', coordinates: p.lonlat } })) } });
    map.addLayer({ id: 'key', type: 'circle', source: 'key', layout: { visibility: 'none' }, paint: { 'circle-radius': ['case', ['==', ['get', 'wet'], 1], 9, 7], 'circle-color': ['get', 'col'], 'circle-stroke-color': ['case', ['==', ['get', 'wet'], 1], '#ff3b30', '#0b1418'], 'circle-stroke-width': ['case', ['==', ['get', 'wet'], 1], 4, 1.5] } });
    map.on('click', 'key', e => { const i = e.features[0].properties.i; touch(); keyPick(i); });
  }
  map.addSource('bus', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'bus-lines', type: 'line', source: 'bus-lines', layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': ['get', 'col'], 'line-width': 1.6, 'line-opacity': .45 } });
  map.addLayer({ id: 'bus', type: 'circle', source: 'bus', layout: { visibility: 'none' }, paint: { 'circle-radius': 5.5, 'circle-color': ['get', 'col'], 'circle-stroke-color': '#050d10', 'circle-stroke-width': 1.5 } });
  // live traffic: TomTom raster tiles over the roads, refreshed every few minutes while the layer is on
  // typical traffic: the main roads as lines, recoloured every 10 minutes of clock time
  const typFC = { type: 'FeatureCollection', features: [] };
  RJ.features.forEach(f => { if (!TY.W[f.properties.fclass]) return; const g = f.geometry, parts = g.type === 'MultiLineString' ? g.coordinates : [g.coordinates];
    parts.forEach(cs => { const m = toITM(...cs[cs.length >> 1]); typFC.features.push({ type: 'Feature', properties: { fc: f.properties.fclass, d: Math.hypot(m[0] - MJ.centre[0], m[1] - MJ.centre[1]), col: '#3cb44b' }, geometry: { type: 'LineString', coordinates: cs } }); }); });
  map.addSource('typ', { type: 'geojson', data: typFC });
  map.addLayer({ id: 'typ', type: 'line', source: 'typ', layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'col'], 'line-width': ['match', ['get', 'fc'], ['trunk', 'primary', 'motorway'], 4, 3] } }, 'b');
  function typTick() {
    // Now: live TomTom if it works, else typical. A day in 3 minutes: a recorded TomTom weekday if there is one, else typical
    const on = K.layers.traffic && (!live() || K.busFast); map.setLayoutProperty('typ', 'visibility', on ? 'visible' : 'none'); if (!on) { tyStep = null; return; }
    const c = BUS.clock(K.busFast), rd = c.fast ? recDay() : null, st = TY.step(c) + (c.fast ? 'f' : '') + c.day + (rd ? rd.date : ''); if (st === tyStep) return; tyStep = st;
    const lv = rd ? RC.at(rd, c.t) : null;
    typFC.features.forEach((f, i) => { f.properties.col = TY.colour(lv && lv[i] >= 0 ? LV[lv[i]] : TY.level(f.properties.fc, f.properties.d, c)); }); map.getSource('typ').setData(typFC);
    const el = $('#typClock'), hm = BUS.hhmm(Math.floor(c.t / 600) * 600);
    if (el) el.textContent = rd ? `TomTom traffic recorded ${RC.label(rd)}, replayed: ${hm}` : `Typical traffic at ${hm}, ${c.fast ? 'weekday' : BUS.dayName[c.day]} · modelled, not live`;
  }
  function trafficTick() {
    typTick();
    const on = K.layers.traffic && live() && !K.busFast, b = TT.bucket();
    if (!on) { if (map.getLayer('traffic')) map.setLayoutProperty('traffic', 'visibility', 'none'); return; }
    if (!map.getSource('traffic')) {
      map.addSource('traffic', { type: 'raster', tiles: [TT.template(b)], tileSize: 256, minzoom: 12, maxzoom: 15, attribution: '© TomTom' });
      map.addLayer({ id: 'traffic', type: 'raster', source: 'traffic', paint: { 'raster-opacity': .95 } }, 'b'); ttB = b;
    } else if (ttB !== b) { map.getSource('traffic').setTiles([TT.template(b)]); ttB = b; }
    map.setLayoutProperty('traffic', 'visibility', 'visible');
  }
  map.on('error', e => { if (e.sourceId === 'traffic' && !ttErr) { ttErr = 'TomTom did not load'; trafficTick(); legend(); TT.test().then(r => { if (r.ok && ttRetry++ < 2) { $('#ttState').textContent = 'Live traffic restarted: ' + r.msg; ttReset(); P.send({ t: 'tt-key' }); } else $('#ttState').textContent = 'Live traffic is off: ' + r.msg; }); } });
  setInterval(trafficTick, 15000);
  // underground networks: pipes, a dash moving downstream, and the sewer outfalls
  Object.values(UT).forEach(u => {
    const fc = { type: 'FeatureCollection', features: u.lines.map(l => ({ type: 'Feature', properties: { f: l.f }, geometry: { type: 'LineString', coordinates: l.xy.map(([e, n]) => fromITM(e, n)) } })) };
    map.addSource(u.id, { type: 'geojson', data: fc });
    map.addLayer({ id: u.id, type: 'line', source: u.id, layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': u.col, 'line-width': 1.6, 'line-opacity': .8 } }, 'b');
    map.addLayer({ id: u.id + '-flow', type: 'line', source: u.id, filter: ['==', ['get', 'f'], 1], layout: { visibility: 'none' }, paint: { 'line-color': u.dot, 'line-width': 2, 'line-dasharray': [0, 4, 3] } }, 'b');
    const op = u.points.outfall; if (op.length) {
      map.addSource(u.id + '-out', { type: 'geojson', data: { type: 'FeatureCollection', features: op.map(([e, n]) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: fromITM(e, n) } })) } });
      map.addLayer({ id: u.id + '-out', type: 'circle', source: u.id + '-out', layout: { visibility: 'none' }, paint: { 'circle-radius': 5, 'circle-color': '#050d10', 'circle-stroke-color': u.col, 'circle-stroke-width': 2.2 } });
    }
  });
  // water supply zones (which source feeds each part of town) and reservoirs, under the water mains
  Object.values(UT).forEach(u => {
    if (!u.zones.length) return;
    map.addSource(u.id + '-zone', { type: 'geojson', data: { type: 'FeatureCollection', features: u.zones.map((z, i) => ({ type: 'Feature', properties: { i, col: AW.SUPPLY[z.src] || '#888' }, geometry: { type: 'MultiPolygon', coordinates: z.rings.map(r => [r.map(([e, n]) => fromITM(e, n))]) } })) } });
    map.addLayer({ id: u.id + '-zone', type: 'fill', source: u.id + '-zone', layout: { visibility: 'none' }, paint: { 'fill-color': ['get', 'col'], 'fill-opacity': .22 } }, u.id);
    map.addLayer({ id: u.id + '-zone-l', type: 'line', source: u.id + '-zone', layout: { visibility: 'none' }, paint: { 'line-color': ['get', 'col'], 'line-width': 1.2, 'line-opacity': .8 } }, u.id);
    if (u.tanks.length) {
      map.addSource(u.id + '-tank', { type: 'geojson', data: { type: 'FeatureCollection', features: u.tanks.map(([e, n]) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: fromITM(e, n) } })) } });
      map.addLayer({ id: u.id + '-tank', type: 'circle', source: u.id + '-tank', layout: { visibility: 'none' }, paint: { 'circle-radius': 7, 'circle-color': '#050d10', 'circle-stroke-color': u.col, 'circle-stroke-width': 3 } });
    }
  });
  // treatment plants: just beyond the edge of the model, so on the kiosk map only
  Object.values(UT).forEach(u => {
    if (!u.plants.length) return;
    map.addSource(u.id + '-plant', { type: 'geojson', data: { type: 'FeatureCollection', features: u.plants.map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: fromITM(...p.xy) } })) } });
    map.addLayer({ id: u.id + '-plant', type: 'circle', source: u.id + '-plant', layout: { visibility: 'none' }, paint: { 'circle-radius': 8, 'circle-color': u.col, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
  });
  if (CY) {                                                          // cycle routes by kind, and bike parking
    map.addSource('cycle', { type: 'geojson', data: { type: 'FeatureCollection', features: CY.lines.map(l => ({ type: 'Feature', properties: { col: AW.CYCLE[l.k][0], k: l.k }, geometry: { type: 'LineString', coordinates: l.xy.map(([e, n]) => fromITM(e, n)) } })) } });
    map.addLayer({ id: 'cycle', type: 'line', source: 'cycle', layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'col'], 'line-width': ['match', ['get', 'k'], 'track', 3.2, 2.4] } }, 'b');
    map.addSource('cycle-park', { type: 'geojson', data: { type: 'FeatureCollection', features: CY.parking.map(([e, n]) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: fromITM(e, n) } })) } });
    map.addLayer({ id: 'cycle-park', type: 'circle', source: 'cycle-park', layout: { visibility: 'none' }, paint: { 'circle-radius': 3.5, 'circle-color': '#ffffff', 'circle-stroke-color': AW.CYCLE.track[0], 'circle-stroke-width': 1.5 } });
  }
  if (PL) {                                                          // planning permissions: site outlines (and points for the few without one)
    const feats = PL.apps.map((a, i) => ({ type: 'Feature', id: i, properties: { i, k: a.k, col: AW.PLAN[a.k][0], y: Math.max(a.y, PL.first), g: a.dec === 'granted' ? 1 : 0 },
      geometry: a.rings ? { type: 'Polygon', coordinates: a.rings.map(r => r.map(([e, n]) => fromITM(e, n))) } : { type: 'Point', coordinates: fromITM(...a.p) } }));
    map.addSource('plan', { type: 'geojson', data: { type: 'FeatureCollection', features: feats } });
    map.addLayer({ id: 'plan-fill', type: 'fill', source: 'plan', filter: ['==', 'g', -1], layout: { visibility: 'none' }, paint: { 'fill-color': ['get', 'col'], 'fill-opacity': ['case', ['==', ['get', 'y'], ['literal', 0]], .95, .6] } }, 'b');
    map.addLayer({ id: 'plan-line', type: 'line', source: 'plan', filter: ['==', 'g', -1], layout: { visibility: 'none' }, paint: { 'line-color': ['get', 'col'], 'line-width': 1.5 } });
    map.addLayer({ id: 'plan-pt', type: 'circle', source: 'plan', filter: ['==', 'g', -1], layout: { visibility: 'none' }, paint: { 'circle-radius': 5, 'circle-color': ['get', 'col'], 'circle-stroke-color': '#050d10', 'circle-stroke-width': 1 } });
  }
  if (PWD) {                                                         // planning applications lit by Water arrives and Ask the town (magenta, over everything)
    const feats = PWD.apps.map((a, i) => ({ type: 'Feature', id: i, properties: { i },
      geometry: a.rings ? { type: 'Polygon', coordinates: a.rings.map(r => r.map(([e, n]) => fromITM(e, n))) } : { type: 'Point', coordinates: fromITM(...a.p) } }));
    map.addSource('pw', { type: 'geojson', data: { type: 'FeatureCollection', features: feats } });
    map.addLayer({ id: 'pw-fill', type: 'fill', source: 'pw', filter: ['in', ['get', 'i'], ['literal', []]], paint: { 'fill-color': AW.PLW_LIT, 'fill-opacity': .45 } });
    map.addLayer({ id: 'pw-line', type: 'line', source: 'pw', filter: ['in', ['get', 'i'], ['literal', []]], paint: { 'line-color': AW.PLW_LIT, 'line-width': 2.5 } });
  }
  function setPlanLit(ids) {
    litP = PWD ? ids : []; if (!PWD) return;
    const f = ['in', ['get', 'i'], ['literal', litP]];
    map.setFilter('pw-fill', f); map.setFilter('pw-line', f);
  }
  function planShow() {
    if (!PL) return; const on = K.layers.planning, y = K.planY;
    ['plan-fill', 'plan-line', 'plan-pt'].forEach(id => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'));
    $('#planCtl').hidden = !on; if (!on) return;
    const yf = K.planOnly ? ['==', ['get', 'y'], y] : ['<=', ['get', 'y'], y], base = ['all', ['==', ['get', 'g'], 1], yf];
    map.setFilter('plan-fill', ['all', base, ['==', ['geometry-type'], 'Polygon']]); map.setFilter('plan-line', ['all', base, ['==', ['geometry-type'], 'Polygon']]); map.setFilter('plan-pt', ['all', base, ['==', ['geometry-type'], 'Point']]);
    map.setPaintProperty('plan-fill', 'fill-opacity', ['case', ['==', ['get', 'y'], y], .95, .45]);
    const sh = PL.shown(y, K.planOnly), yr = PL.shown(y, true), hm = a => a.reduce((t, x) => t + x.h, 0), fz = sh.filter(a => a.fz);
    $('#planOut').textContent = K.planOnly ? String(y) : (y === PL.first ? String(y) : `${PL.first}–${y}`);
    $('#planStats').innerHTML = `
      <div class="k-stat hot"><b>${fmtN(sh.length)}</b><span>permissions granted${K.planOnly ? ' in ' + y : ''}</span></div>
      <div class="k-stat"><b>${fmtN(hm(sh))}</b><span>new homes in them</span></div>
      <div class="k-stat"><b>${fmtN(yr.length)}</b><span>granted in ${y}, for ${fmtN(hm(yr))} homes</span></div>
      <div class="k-stat"><b>${fmtN(fz.length)}</b><span>in today's OPW 1-in-100-year flood zones (${fmtN(hm(fz))} homes)</span></div>`;
  }
  let planTimer = 0;
  function planPlay(on) {
    clearInterval(planTimer); planTimer = 0; $('#planPlay').textContent = on ? '❚❚ Pause' : '▶ Play';
    if (!on) return; if (K.planY >= PL.last) K.planY = PL.first - 1;
    planTimer = setInterval(() => { touch(); K.planY++; if (K.planY >= PL.last) { K.planY = PL.last; planPlay(false); } $('#planY').value = K.planY; planShow(); legend(); sendState(); }, 1300);
  }
  if (NW) {                                                          // new homes sold: a circle per estate, area by number sold, colour by when most were sold
    map.addSource('newhomes', { type: 'geojson', data: { type: 'FeatureCollection', features: NW.places.map((p, i) => ({ type: 'Feature', properties: { i, n: p.n, col: AW.newHomeCol(p.ym), ax: p.approx }, geometry: { type: 'Point', coordinates: fromITM(p.x, p.y) } })) } });
    map.addLayer({ id: 'newhomes', type: 'circle', source: 'newhomes', layout: { visibility: 'none' }, paint: { 'circle-radius': ['*', 2.2, ['sqrt', ['get', 'n']]], 'circle-color': ['get', 'col'], 'circle-opacity': .8, 'circle-stroke-color': ['case', ['==', ['get', 'ax'], 1], '#ffffff', ['get', 'col']], 'circle-stroke-width': ['case', ['==', ['get', 'ax'], 1], 1.5, 0] } });
  }
  if (RG) {                                                          // land registers: RZLT parcels filled by zone, vacant sites outlined on top
    const zf = []; RG.rzlt.forEach((p, i) => p.rings.forEach(poly => zf.push({ type: 'Feature', properties: { i, col: AW.RZLT[p.k][0] }, geometry: { type: 'Polygon', coordinates: poly.map(r => r.map(([e, n]) => fromITM(e, n))) } })));
    const vf = []; RG.vacant.forEach((v, i) => v.rings.forEach(poly => vf.push({ type: 'Feature', properties: { i, ref: v.ref.replace('SL-VS-', 'VS ') }, geometry: { type: 'Polygon', coordinates: poly.map(r => r.map(([e, n]) => fromITM(e, n))) } })));
    map.addSource('rzlt', { type: 'geojson', data: { type: 'FeatureCollection', features: zf } });
    map.addSource('vacant', { type: 'geojson', data: { type: 'FeatureCollection', features: vf } });
    map.addLayer({ id: 'rzlt', type: 'fill', source: 'rzlt', layout: { visibility: 'none' }, paint: { 'fill-color': ['get', 'col'], 'fill-opacity': .45 } }, 'b');
    map.addLayer({ id: 'vacant', type: 'fill', source: 'vacant', layout: { visibility: 'none' }, paint: { 'fill-color': AW.VACANT[0], 'fill-opacity': .35 } });
    map.addLayer({ id: 'vacant-l', type: 'line', source: 'vacant', layout: { visibility: 'none' }, paint: { 'line-color': AW.VACANT[0], 'line-width': 3 } });
  }
  if (SH) {                                                          // shoreline: reclaimed land by period, high-water lines 1837, 1910, 2023
    const pf = []; SH.periods.forEach((p, i) => p.rings.forEach(poly => pf.push({ type: 'Feature', properties: { i, col: AW.SHORE[p.k][0] }, geometry: { type: 'Polygon', coordinates: poly.map(r => r.map(([e, n]) => fromITM(e, n))) } })));
    map.addSource('shore', { type: 'geojson', data: { type: 'FeatureCollection', features: pf } });
    map.addSource('shore-l', { type: 'geojson', data: { type: 'FeatureCollection', features: SH.lines.map(l => ({ type: 'Feature', properties: { k: l.k, col: AW.SHORELINE[l.k][0] }, geometry: { type: 'LineString', coordinates: l.pts.map(([e, n]) => fromITM(e, n)) } })) } });
    map.addLayer({ id: 'shore', type: 'fill', source: 'shore', layout: { visibility: 'none' }, paint: { 'fill-color': ['get', 'col'], 'fill-opacity': .5 } }, 'b');
    map.addLayer({ id: 'shore-l', type: 'line', source: 'shore-l', filter: ['!=', 'k', '1837'], layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': ['get', 'col'], 'line-width': 2.5 } });
    map.addLayer({ id: 'shore-l37', type: 'line', source: 'shore-l', filter: ['==', 'k', '1837'], layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': ['get', 'col'], 'line-width': 2.5, 'line-dasharray': [2, 1.5] } });
  }
  if (NA) {                                                          // protected sites: SAC filled, SPA dashed outline, pNHA dotted outline
    const feats = []; NA.sites.forEach((st, i) => st.rings.forEach(poly => feats.push({ type: 'Feature', properties: { i, k: st.k }, geometry: { type: 'Polygon', coordinates: poly.map(r => r.map(([e, n]) => fromITM(e, n))) } })));
    map.addSource('nature', { type: 'geojson', data: { type: 'FeatureCollection', features: feats } });
    map.addLayer({ id: 'nature-sac', type: 'fill', source: 'nature', filter: ['==', 'k', 'sac'], layout: { visibility: 'none' }, paint: { 'fill-color': AW.NATURE.sac[0], 'fill-opacity': .4 } }, 'b');
    map.addLayer({ id: 'nature-sac-l', type: 'line', source: 'nature', filter: ['==', 'k', 'sac'], layout: { visibility: 'none' }, paint: { 'line-color': AW.NATURE.sac[0], 'line-width': 1.5 } });
    map.addLayer({ id: 'nature-spa', type: 'line', source: 'nature', filter: ['==', 'k', 'spa'], layout: { visibility: 'none' }, paint: { 'line-color': AW.NATURE.spa[0], 'line-width': 2.2, 'line-dasharray': [3, 2] } });
    map.addLayer({ id: 'nature-nha', type: 'line', source: 'nature', filter: ['in', 'k', 'nha', 'pnha'], layout: { visibility: 'none' }, paint: { 'line-color': AW.NATURE.pnha[0], 'line-width': 1.4, 'line-dasharray': [1, 2] } });
  }
  if (NH) {                                                          // NIAH: the matched building footprints, coloured by rating; points where no footprint matched
    const feats = NH.items.map((o, i) => ({ type: 'Feature', properties: { i, col: (AW.NIAH[o.rating] || AW.NIAH.Local)[0] }, geometry: o.b != null ? BJ.features[o.b].geometry : { type: 'Point', coordinates: fromITM(o.x, o.y) } }));
    map.addSource('niah', { type: 'geojson', data: { type: 'FeatureCollection', features: feats } });
    map.addLayer({ id: 'niah', type: 'fill-extrusion', source: 'niah', filter: ['!=', ['geometry-type'], 'Point'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': ['get', 'col'], 'fill-extrusion-height': 14, 'fill-extrusion-opacity': .95 } });
    map.addLayer({ id: 'niah-pt', type: 'circle', source: 'niah', filter: ['==', ['geometry-type'], 'Point'], layout: { visibility: 'none' }, paint: { 'circle-radius': 5, 'circle-color': ['get', 'col'], 'circle-stroke-color': '#050d10', 'circle-stroke-width': 1 } });
  }
  if (PW) {                                                          // electricity: lines by voltage, ESB substations, points; rings where the flood zone reaches
    map.addSource('power-l', { type: 'geojson', data: { type: 'FeatureCollection', features: (PW.lines || []).map(l => ({ type: 'Feature', properties: { col: AW.VOLT[l.v][0], u: l.u, w: l.v === '38kv' || l.v === '110kv' ? 2.6 : l.v === 'mv' ? 1.8 : 1.2 }, geometry: { type: 'LineString', coordinates: l.xy.map(([e, n]) => fromITM(e, n)) } })) } });
    map.addLayer({ id: 'power-l', type: 'line', source: 'power-l', layout: { visibility: 'none', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'col'], 'line-width': ['get', 'w'], 'line-dasharray': ['case', ['==', ['get', 'u'], 1], ['literal', [1, 1.5]], ['literal', [1, 0]]] } });
    map.addSource('power-s', { type: 'geojson', data: { type: 'FeatureCollection', features: (PW.subs || []).filter(s => s.ring).map((s, i) => ({ type: 'Feature', properties: { i: PW.subs.indexOf(s) }, geometry: { type: 'Polygon', coordinates: [s.ring.map(([e, n]) => fromITM(e, n))] } })) } });
    map.addLayer({ id: 'power-s', type: 'fill', source: 'power-s', layout: { visibility: 'none' }, paint: { 'fill-color': '#ff5d8f', 'fill-opacity': .75, 'fill-outline-color': '#ffffff' } });
    map.addSource('power', { type: 'geojson', data: { type: 'FeatureCollection', features: PW.pts.map((p, i) => ({ type: 'Feature', properties: { i, k: p.k, col: AW.POWER[p.k][0], fz: p.fz, fz1: p.fz1 }, geometry: { type: 'Point', coordinates: fromITM(p.x, p.y) } })) } });
    map.addSource('power-cov', { type: 'geojson', data: { type: 'FeatureCollection', features: PW.cov.map(r => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [r.map(([e, n]) => fromITM(e, n))] } })) } });
    map.addLayer({ id: 'power-cov', type: 'line', source: 'power-cov', layout: { visibility: 'none' }, paint: { 'line-color': '#ffd60a', 'line-width': 1, 'line-dasharray': [2, 3], 'line-opacity': .5 } });
    map.addLayer({ id: 'power', type: 'circle', source: 'power', layout: { visibility: 'none' }, paint: {
      'circle-radius': ['match', ['get', 'k'], 'sub', 5.5, 'tx', 5, 'gen', 4, 'pylon', 3, 2], 'circle-color': ['get', 'col'],
      'circle-stroke-color': ['case', ['==', ['get', 'fz'], 1], '#ff3b30', ['==', ['get', 'fz1'], 1], '#7aa7ff', '#050d10'], 'circle-stroke-width': ['case', ['any', ['==', ['get', 'fz'], 1], ['==', ['get', 'fz1'], 1]], 2.5, .8] } });
  }
  const DASH = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];
  let dashI = 0;
  setInterval(() => { dashI = (dashI + 1) % DASH.length; Object.values(UT).forEach(u => { if (K.layers[u.id]) map.setPaintProperty(u.id + '-flow', 'line-dasharray', DASH[dashI]); }); }, 90);
  map.addLayer({ id: 'out', type: 'fill', source: 'out', paint: { 'fill-color': '#050d10', 'fill-opacity': .9 } });
  map.addSource('tide', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: fromITM(...AW.tide.LABEL_AT) } } });
  map.addLayer({ id: 'tide', type: 'circle', source: 'tide', layout: { visibility: 'none' }, paint: { 'circle-radius': 9, 'circle-color': '#4fc3f7', 'circle-stroke-color': '#e8f4f8', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'ring', type: 'line', source: 'ring', paint: { 'line-color': '#f0a54a', 'line-width': 1.6, 'line-dasharray': [3, 2] } });

  // ---------------------------------------------------------------- live OPW water levels (if the browser can reach them)
  (async () => {
    try {
      const r = await fetch('https://waterlevel.ie/geojson/latest/', { cache: 'no-store' }); if (!r.ok) return;
      const gj = await r.json(), near = {};
      gj.features.forEach(f => {
        const p = f.properties || {}, g = f.geometry?.coordinates; if (!g || String(p.sensor_ref).toUpperCase() !== 'OD') return;
        const [E, N] = toITM(g[0], g[1]); if (Math.hypot(E - MJ.centre[0], N - MJ.centre[1]) > 6000) return;
        near[p.station_ref || p.station_name] = { name: p.station_name, v: +p.value, t: p.datetime };
      });
      const g = Object.values(near); if (!g.length) return;
      $('#gauge').innerHTML = 'OPW LIVE · ' + g.slice(0, 3).map(x => `${esc(x.name)} <b>${fmtN(x.v, 2)} m OD</b>`).join(' · ');
      $('#gauge').hidden = false;
    } catch (e) { /* the feed may not allow browser access: the panel stays hidden */ }
  })();

  // ---------------------------------------------------------------- the sea now: live tide at Rosses Point (Marine Institute)
  const tideLite = () => TD.ok ? { v: TD.v, t: TD.t, src: TD.src, trend: TD.trend, surge: TD.surge, next: TD.next.slice(0, 2), at: AW.tide.LABEL_AT } : null;
  function tideShow() {
    const on = TD.ok && open('layer-tide');
    $('#tidePill').hidden = !on; $('#tideCard').hidden = !on;
    if (!on) return;
    const ar = TD.trend > 0 ? '▲' : TD.trend < 0 ? '▼' : '', nx = TD.next.find(x => x.k === 'high');
    $('#tidePill').innerHTML = `SEA NOW · Rosses Point <b>${fmtN(TD.v, 2)} m OD ${ar}</b>${nx ? ` · high ${fmtN(nx.v, 1)} m at ${AW.tide.hm(nx.t)}` : ''}${TD.src === 'predicted' ? ' · predicted' : ''}`;
    $('#tideV').textContent = `${fmtN(TD.v, 2)} m OD ${ar}`;
    $('#tideChart').innerHTML = AW.tide.svg(TD);
    $('#tideTxt').textContent = AW.tide.words(TD) + ` A once-a-century storm tide today would be ${fmtN(TD.storm - TD.v, 1)} m higher than this.` + (TD.surge != null && Math.abs(TD.surge) >= .15 ? ` Wind and air pressure have the sea ${fmtN(Math.abs(TD.surge), 2)} m ${TD.surge > 0 ? 'above' : 'below'} the predicted tide.` : '');
  }
  $('#tideCmp').onclick = () => { touch(); K.layers.tide = true; K.src = 'coast'; K.level = 0; K.rp = 100; lastLayer = 'tide'; syncTiles(); water(true); };
  if (open('layer-tide')) AW.tide.start(T => { const was = TD.ok; TD = T; tideShow(); if (ready && (K.layers.tide || was !== TD.ok)) { sendState(); if (K.layers.tide) screenSoon(); } });

  // ---------------------------------------------------------------- past storms: named storms replayed from the Rosses Point gauge (data/storms.json, tools/make_storms.py)
  // The sea follows the gauge's real readings over the storm's own dates: the nearest sea layer at or below the level is shown,
  // and every building at or below that level turns amber. Two "what ifs" hold the storm's largest surge on that day's high
  // tide, or on the spring tide of that fortnight. Switches: water-storms (the whole row), water-storms-whatif (the two buttons).
  const SJ = open('water-storms') ? await getJSON('data/storms.json').catch(() => null) : null;
  const STM = { on: false, s: null, i: 0, timer: null, what: '', lastKey: '' };
  const WHATIF = open('water-storms-whatif');
  const stmLevel = L => { const below = LEVELS.sea.filter(v => v <= L + 1e-9); return below.length ? below[below.length - 1] : null; };
  const stmDate = (s, m) => new Date(Date.parse(s.from) + m * 60000);
  const stmWhen = (s, m) => stmDate(s, m).toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' });
  const stmDay = t => new Date(t).toLocaleDateString('en-IE', { day: 'numeric', month: 'long', timeZone: 'Europe/Dublin' });
  const stmYear = (s, m = 'long') => new Date(Date.parse(s.from) + 24 * 3600e3).toLocaleDateString('en-IE', { month: m, year: 'numeric' });
  const stmWhatV = s => STM.what === 'spring' ? s.spring.v : STM.what === 'high' ? s.whatIf : null;
  function stmSvg(s, i, { w = 600, h = 190, big = false } = {}) {
    const ser = s.series, m0 = ser[0][0], m1 = ser[ser.length - 1][0], wv = stmWhatV(s), vals = ser.map(r => r[1]).concat(ser.map(r => r[1] - r[2]));
    const vmin = Math.min(-2.5, ...vals), vmax = Math.max(AW.tide.STORM_100, wv || 0, ...vals) + .9, [L, R, Tp, B] = big ? [56, 18, 30, 34] : [40, 10, 22, 24], fs = big ? 18 : 11;
    const X = m => L + (w - L - R) * (m - m0) / (m1 - m0 || 1), Y = v => Tp + (h - Tp - B) * (vmax - v) / (vmax - vmin);
    const line = a => a.map(([m, v], k) => `${k ? 'L' : 'M'}${X(m).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const tideL = line(ser.map(r => [r[0], r[1] - r[2]])), obsL = line(ser.filter((r, k) => k <= i).map(r => [r[0], r[1]]));
    const grid = [-2, -1, 0, 1, 2, 3, 4].filter(v => v >= vmin && v <= vmax).map(v => `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#1d3b45"/><text x="${L - 6}" y="${Y(v) + fs / 3}" text-anchor="end" font-size="${fs}" style="fill:#7d969d">${v}</text>`).join('');
    const days = []; for (let m = m0; m <= m1; m += 60) { const d = stmDate(s, m); if (d.getUTCHours() === 0) days.push(`<text x="${X(m)}" y="${h - 6}" text-anchor="middle" font-size="${fs}" style="fill:#7d969d">${d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</text><line x1="${X(m)}" x2="${X(m)}" y1="${Tp}" y2="${h - B}" stroke="#1d3b45"/>`); }
    const cur = ser[Math.min(i, ser.length - 1)];
    return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Storm ${esc(s.name)}: water level at ${esc(SJ.place)}">${grid}${days.join('')}
      <line x1="${L}" x2="${w - R}" y1="${Y(AW.tide.STORM_100)}" y2="${Y(AW.tide.STORM_100)}" stroke="#ff8a3d" stroke-dasharray="6 5"/>
      <text x="${w - R}" y="${Y(AW.tide.STORM_100) + fs + 3}" text-anchor="end" font-size="${fs}" style="fill:#ff8a3d">once-a-century storm tide today, ${fmtN(AW.tide.STORM_100, 1)} m</text>
      <path d="${tideL}" fill="none" stroke="#7fb3c8" stroke-width="${big ? 2 : 1.4}" stroke-dasharray="4 4"/>
      <path d="${obsL}" fill="none" stroke="#4fc3f7" stroke-width="${big ? 4 : 2.6}"/>
      ${wv != null ? `<line x1="${L}" x2="${w - R}" y1="${Y(wv)}" y2="${Y(wv)}" stroke="#ff5252" stroke-width="2"/><text x="${L + 4}" y="${Y(wv) - 5}" font-size="${fs}" style="fill:#ff5252">${STM.what === 'spring' ? 'on a spring tide' : 'at high tide'}: ${fmtN(wv, 2)} m</text>` : ''}
      <circle cx="${X(cur[0])}" cy="${Y(wv != null ? wv : cur[1])}" r="${big ? 8 : 5}" fill="#e8f4f8"/>
      <text x="${L + 4}" y="${Tp - 8}" font-size="${fs}" style="fill:#4fc3f7">— measured</text><text x="${L + (big ? 140 : 84)}" y="${Tp - 8}" font-size="${fs}" style="fill:#7fb3c8">- - the tide alone</text>
      <text x="${L + (big ? 360 : 232)}" y="${Tp - 8}" font-size="${fs}" style="fill:#7d969d">m OD (Malin Head)</text></svg>`;
  }
  const stmNow = () => { const s = STM.s; if (!s) return null; const r = s.series[Math.min(STM.i, s.series.length - 1)], wv = stmWhatV(s); return { m: r[0], v: wv != null ? wv : r[1], surge: wv != null ? s.maxSurge.v : r[2] }; };
  const stormLite = () => { if (!STM.on || !STM.s) return null; const n = stmNow(); return { name: STM.s.name, when: STM.what === 'spring' ? 'what if: on a spring tide' : STM.what === 'high' ? 'what if: at high tide' : stmWhen(STM.s, n.m), v: n.v, surge: n.surge, at: AW.tide.LABEL_AT }; };
  function stmFrame(force) {
    const s = STM.s, n = stmNow(), lv = stmLevel(n.v);
    K.src = 'sea'; K.flood = lv != null; if (lv != null) K.level = lv;
    const r = run(D, { target: 'b', conditions: [{ field: 'fs', op: '<=', value: n.v }, { field: 'fs', op: '>=', value: 0.6 }] }), sm = summary(D, r);   // fs under 0.6: standing in the water already (piers, tanks)
    if (K.flood) setLevelUI(); showFlood(); setLit('b', r.ids);
    $('#stmV').textContent = `${fmtN(n.v, 2)} m OD`;
    $('#stmChart').innerHTML = stmSvg(s, STM.i);
    const over = v => v > AW.tide.STORM_100 ? `, above today's once-a-century storm tide (${fmtN(AW.tide.STORM_100, 1)} m)` : '';
    $('#stmTxt').innerHTML = STM.what === 'spring'
      ? (s.spring.v <= s.whatIf + .02 ? `Storm ${esc(s.name)} already came at the top of that fortnight's tides: its high tide on the day (${fmtN(s.highTide, 2)} m) was as big as the spring tide. With its largest surge (${fmtN(s.maxSurge.v, 2)} m) on that tide, the sea at ${esc(SJ.place)} would have reached about <b>${fmtN(s.spring.v, 2)} m OD</b>${over(s.spring.v)}. <b>${fmtN(sm.count)}</b> buildings stand at or below that level.` : `If Storm ${esc(s.name)}'s largest surge (${fmtN(s.maxSurge.v, 2)} m) had come on the spring tide of that fortnight (${esc(stmDay(s.spring.t))}, ${fmtN(s.spring.tide, 2)} m), the sea at ${esc(SJ.place)} would have reached about <b>${fmtN(s.spring.v, 2)} m OD</b>${over(s.spring.v)}. <b>${fmtN(sm.count)}</b> buildings stand at or below that level.`)
      : STM.what === 'high'
      ? `If Storm ${esc(s.name)}'s largest surge (${fmtN(s.maxSurge.v, 2)} m) had come on that day's high tide (${fmtN(s.highTide, 2)} m), the sea at ${esc(SJ.place)} would have reached about <b>${fmtN(s.whatIf, 2)} m OD</b>${over(s.whatIf)}. <b>${fmtN(sm.count)}</b> buildings stand at or below that level.`
      : `${esc(stmWhen(s, n.m))}: the sea at ${esc(SJ.place)} is <b>${fmtN(n.v, 2)} m OD</b>${n.surge != null ? `, ${fmtN(Math.abs(n.surge), 2)} m ${n.surge >= 0 ? 'above' : 'below'} the tide alone` : ''}. <b>${fmtN(sm.count)}</b> buildings stand at or below the water.`;
    if (STM.what) $('#stmTxt').innerHTML += ' An indication only: surge and tide interact, so they do not simply add.';
    $('#stmPlay').textContent = STM.timer ? 'Pause' : (STM.i >= s.series.length - 1 && !STM.what ? 'Play again' : 'Play');
    $('#stmWhat').setAttribute('aria-pressed', STM.what === 'high'); $('#stmSpring').setAttribute('aria-pressed', STM.what === 'spring');
    const key = `${K.flood}|${K.level}|${r.ids.length}|${Math.floor(STM.i / 6)}|${STM.what}`;
    if (force || key !== STM.lastKey) { STM.lastKey = key; showLayers(); sendState(); }
  }
  function stmStop(clear = true) {
    clearInterval(STM.timer); STM.timer = null; if (!STM.on) return;
    STM.on = false; STM.what = ''; document.querySelectorAll('.k-stormbtn').forEach(b => b.setAttribute('aria-pressed', 'false')); $('#stmCard').hidden = true;
    if (clear) { K.flood = false; showFlood(); setLit('b', []); showLayers(); sendState(); }
  }
  function stmPlay() {
    const s = STM.s; if (!s) return;
    if (STM.timer) { clearInterval(STM.timer); STM.timer = null; stmFrame(true); return; }
    STM.what = ''; if (STM.i >= s.series.length - 1) STM.i = 0;
    const per = Math.max(60, Math.round(36000 / s.series.length));            // the whole storm in about 36 seconds
    STM.timer = setInterval(() => { touch(); STM.i++; if (STM.i >= s.series.length - 1) { STM.i = s.series.length - 1; clearInterval(STM.timer); STM.timer = null; } stmFrame(); }, per);
    stmFrame(true);
  }
  function stmPick(j) {
    stmStop(false); const s = SJ.storms[j]; STM.s = s; STM.on = true; STM.i = 0; STM.what = ''; K.query = null; K.preset = -1;
    document.querySelectorAll('.k-stormbtn').forEach(b => b.setAttribute('aria-pressed', +b.dataset.j === j));
    $('#stmCard').hidden = false; $('#stmLab').textContent = `Storm ${s.name} · ${stmYear(s)} · ${SJ.place}`;
    $('#wStats').innerHTML = ''; $('#wNote').textContent = ''; if ($('#wPlan')) $('#wPlan').hidden = true;
    $('#stmNote').textContent = (s.note ? s.note + ' ' : '') + `Peak ${fmtN(s.peak.v, 2)} m OD at ${stmWhen(s, s.peak.m)}; largest surge ${fmtN(s.maxSurge.v, 2)} m. The gauge measures still water: waves and spray over the quay walls are not shown. The model spreads that level over the ground and ignores walls, defences and drainage, so the amber buildings are those standing below the sea's level, not a record of which flooded.`;
    stmPlay();
  }
  if (SJ && SJ.storms && SJ.storms.length && open('src-sea') && LEVELS.sea.length) {
    $('#storms').hidden = false; $('#stmHead').textContent = `Past storms at ${SJ.place}`;
    $('#stmList').innerHTML = SJ.storms.map((s, j) => `<button type="button" class="k-stormbtn" data-j="${j}" aria-pressed="false"><b>${esc(s.name)}</b><small>${esc(stmYear(s, 'short'))} · ${fmtN(s.peak.v, 1)} m</small></button>`).join('');
    document.querySelectorAll('.k-stormbtn').forEach(b => b.onclick = () => { touch(); stmPick(+b.dataset.j); });
    $('#stmPlay').onclick = () => { touch(); STM.what = ''; stmPlay(); };
    const whatTo = m => { touch(); clearInterval(STM.timer); STM.timer = null; STM.what = STM.what === m ? '' : m; if (STM.what) STM.i = STM.s.series.findIndex(r => r[0] === STM.s.maxSurge.m); stmFrame(true); };
    $('#stmWhat').onclick = () => whatTo('high'); $('#stmSpring').onclick = () => whatTo('spring');
    $('#stmWhat').hidden = $('#stmSpring').hidden = !WHATIF;
    $('#stmOff').onclick = () => { touch(); stmStop(true); };
    $('#stmCredit').textContent = SJ.credit;
  }

  // ---------------------------------------------------------------- from the air, 10 December 2015: Sligo County Council's flood photos (data/photos2015.json, tools/make_photos2015.py)
  // Each photo's point is where the aircraft was, not the place in the picture. Choosing a photo shows it large here and on the story
  // screen, marks the aircraft's position on the map and the model, and leaves the water as it is. Switch: water-photos.
  const PJ = open('water-photos') ? await getJSON('data/photos2015.json').catch(() => null) : null;
  const PH = { i: -1 };
  const phCur = () => PJ && PH.i >= 0 ? PJ.photos[PH.i] : null;
  const phWhere = p => p.in ? `over the model, ${fmtN(p.d / 1000, 1)} km ${p.dir} of Lady Erin` : `${fmtN(p.d / 1000, 1)} km ${p.dir} of Lady Erin, beyond the model's edge`;
  const phCap = p => `10 December 2015, ${p.t}: taken from about ${fmtN(p.alt)} m up, ${phWhere(p)}.`;
  const phLite = () => { const p = phCur(); return p ? { x: p.x, y: p.y, in: p.in, alt: p.alt, t: p.t, d: p.d, dir: p.dir, fp: p.fp || null } : null; };
  const phImg = () => { const p = phCur(); return p ? { file: (PHO.on && PHO.comp) || 'img/flood2015/' + p.f, caption: phCap(p) + (PHO.on && PHO.comp ? ' Drawn over it: the water now on the model.' : ''), credit: PJ.credit } : null; };
  if (PJ) {
    map.addSource('photos', { type: 'geojson', data: { type: 'FeatureCollection', features: PJ.photos.map((p, i) => ({ type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })) } });
    map.addLayer({ id: 'photos', type: 'circle', source: 'photos', layout: { visibility: 'none' }, paint: { 'circle-radius': ['case', ['==', ['get', 'i'], -1], 9, 4.5], 'circle-color': ['case', ['==', ['get', 'i'], -1], '#ffffff', '#ffd27a'], 'circle-stroke-color': '#050d10', 'circle-stroke-width': 1.2, 'circle-opacity': .9 } });
    map.addSource('phfp', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'phfp', type: 'fill', source: 'phfp', paint: { 'fill-color': '#ffffff', 'fill-opacity': .12 } }, 'photos');
    map.addLayer({ id: 'phfp-line', type: 'line', source: 'phfp', paint: { 'line-color': '#ffffff', 'line-width': 1.6, 'line-dasharray': [2, 1.5] } }, 'photos');
    map.on('click', 'photos', e => { touch(); phShow(e.features[0].properties.i); });
  }
  function phMap() {
    if (!PJ) return;
    map.setLayoutProperty('photos', 'visibility', PH.i >= 0 ? 'visible' : 'none');
    map.setPaintProperty('photos', 'circle-radius', ['case', ['==', ['get', 'i'], PH.i], 10, 4.5]);
    map.setPaintProperty('photos', 'circle-color', ['case', ['==', ['get', 'i'], PH.i], '#ffffff', '#ffd27a']);
    const fp = PH.i >= 0 && PJ.photos[PH.i].fp; map.getSource('phfp').setData({ type: 'FeatureCollection', features: fp ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [fp.map(([E, N]) => fromITM(E, N))] } }] : [] });
  }
  // the model drawn over an aligned photo: the water now on the model, and the buildings it reaches, seen from the aircraft
  const PHO = { on: true, B: null, TR: null, raf: 0, comp: null };
  function phProj(P) {
    const r = d => d * Math.PI / 180, h = r(P.heading), t = r(P.tilt), ro = r(P.roll), [FW, CX, CY] = PJ.frame;
    const f = [Math.sin(h) * Math.cos(t), Math.cos(h) * Math.cos(t), -Math.sin(t)], r0 = [Math.cos(h), -Math.sin(h), 0];
    const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const u0 = cr(r0, f), R = [0, 1, 2].map(i => Math.cos(ro) * r0[i] + Math.sin(ro) * u0[i]), U = cr(R, f), C = P.C;
    return (E, N, Z) => { const d = [E - C[0], N - C[1], Z - C[2]], z = dt(d, f); return z <= 1 ? null : [CX + P.fpx * dt(d, R) / z, CY - P.fpx * dt(d, U) / z]; };
  }
  function phDraw() {
    cancelAnimationFrame(PHO.raf); PHO.raf = requestAnimationFrame(async () => {
      const p = phCur(), cv = $('#phCv'); PHO.comp = null;
      const show = !!(p && p.pose && PHO.on); cv.hidden = !show; $('#phOv').hidden = !(p && p.pose);
      $('#phOv').setAttribute('aria-pressed', PHO.on); $('#phPose').textContent = p && p.pose ? `Aligned to the model (${p.pose.status === 'fitted' ? 'fitted' : p.pose.status === 'hand' ? 'by hand' : 'approximately'})` : '';
      if (!show) { screenSoon(); return; }
      const im = $('#phImg'); if (!im.complete || !im.naturalWidth) { im.onload = () => phDraw(); return; }
      const W = im.naturalWidth, H = im.naturalHeight, s = W / PJ.frame[0], pr = phProj(p.pose);
      cv.width = W; cv.height = H; const g = cv.getContext('2d'); g.clearRect(0, 0, W, H);
      const pt = (E, N, Z) => { const q = pr(E, N, Z); return q ? [q[0] * s, q[1] * s] : null; };
      const poly = (rings, z, fill, stroke, lw) => {
        g.beginPath(); let any = false;
        for (const ring of rings) { let first = true, ok = true; const pts = ring.map(([E, N]) => pt(E, N, z(E, N))); if (pts.some(q => !q)) continue;
          pts.forEach(([x, y]) => { if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y); }); g.closePath(); any = true; }
        if (!any) return; if (fill) { g.fillStyle = fill; g.fill('evenodd'); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
      };
      const itmRings = geom => (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates).flat().map(r => r.map(c => toITM(c[0], c[1])));
      if (K.flood) {                                         // the water now on the model
        const fw = FJ.features.find(x => isMine(x.properties));
        if (fw) {
          const flat = K.src === 'sea' || K.src === 'lake';
          if (!flat && !PHO.TR) PHO.TR = await AW.terrain('dtm8m').catch(() => null);
          const z = flat ? () => K.level : (E, N) => { const v = PHO.TR ? PHO.TR.sampleITM(E, N) : NaN; return Number.isNaN(v) ? 3 : v + .2; };
          poly(itmRings(fw.geometry), z, 'rgba(63,169,245,.42)', 'rgba(150,215,255,.9)', 1.6);
        }
      }
      if (!PHO.B) PHO.B = D.B.map(b => ({ r: itmRings(b.geometry), z: (b.properties.gr || 0) + (b.properties.h || 0) }));
      [...litB].forEach(i => { const b = PHO.B[i]; if (b) poly(b.r, () => b.z, 'rgba(255,176,0,.55)', 'rgba(255,214,120,.95)', 1); });
      try { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(im, 0, 0); x.drawImage(cv, 0, 0); PHO.comp = c.toDataURL('image/jpeg', .82); } catch (e) { }
      g.font = `600 ${Math.round(W / 70)}px "IBM Plex Mono", monospace`; g.fillStyle = 'rgba(0,0,0,.6)';
      const lab = K.flood ? `On the photo: ${floodName ? floodName() : ''}${litB.size ? ` · ${fmtN(litB.size)} buildings reached` : ''}` : 'On the photo: no water chosen on the model';
      const tw = g.measureText(lab).width; g.fillRect(10, 10, tw + 24, W / 70 + 18); g.fillStyle = '#ffffff'; g.fillText(lab, 22, 10 + W / 70 + 6);
      screenSoon();
    });
  }
  function phShow(i) {
    if (!PJ) return;
    PH.i = Math.max(0, Math.min(PJ.photos.length - 1, i)); const p = phCur();
    $('#phView').hidden = false; $('#phImg').src = 'img/flood2015/' + p.f; $('#phImg').alt = 'Sligo from the air, ' + phCap(p);
    $('#phCap').innerHTML = `${esc(phCap(p))} <span class="k-dim">${esc(PJ.credit)} · ${PH.i + 1} of ${PJ.photos.length}</span>`;
    document.querySelectorAll('.k-phthumb').forEach(b => b.setAttribute('aria-pressed', +b.dataset.i === PH.i));
    document.querySelector(`.k-phthumb[data-i="${PH.i}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    phMap(); map.easeTo({ center: [p.lon, p.lat], zoom: Math.min(map.getZoom(), 13.4), duration: 600 });
    sendState(); phDraw();
  }
  function phClose(send = true) {
    if (!PJ || PH.i < 0) return; PH.i = -1; $('#phView').hidden = true; $('#phFull').hidden = true;
    document.querySelectorAll('.k-phthumb').forEach(b => b.setAttribute('aria-pressed', 'false')); phMap();
    if (send) { sendState(); screenSoon(); }
  }
  if (PJ && PJ.photos.length) {
    $('#photos').hidden = false;
    const strip = g => PJ.photos.map((p, i) => [p, i]).filter(([p]) => p.g === g).map(([p, i]) => `<button type="button" class="k-phthumb" data-i="${i}" aria-pressed="false" aria-label="Photo ${i + 1}, ${esc(phWhere(p))}"><img loading="lazy" src="img/flood2015/t/${esc(p.f)}" alt=""></button>`).join('');
    $('#phGroups').innerHTML = Object.entries(PJ.groups).map(([g, n]) => `<span class="k-sub">${esc(n)} <small>(${PJ.photos.filter(p => p.g === g).length})</small></span><div class="k-phstrip">${strip(g)}</div>`).join('');
    document.querySelectorAll('.k-phthumb').forEach(b => b.onclick = () => { touch(); +b.dataset.i === PH.i ? phClose() : phShow(+b.dataset.i); });
    $('#phPrev').onclick = () => { touch(); phShow(PH.i - 1); }; $('#phNext').onclick = () => { touch(); phShow(PH.i + 1); };
    $('#phOff').onclick = () => { touch(); phClose(); };
    $('#phOv').onclick = () => { touch(); PHO.on = !PHO.on; phDraw(); };
    $('#phImg').parentElement.onclick = () => { touch(); $('#phFullImg').src = (PHO.on && PHO.comp) || $('#phImg').src; $('#phFullCap').textContent = phCap(phCur()) + ' ' + PJ.credit; $('#phFull').hidden = false; };
    $('#phFull').onclick = () => { touch(); $('#phFull').hidden = true; };
    $('#phNote').textContent = PJ.note;
  }

  // ---------------------------------------------------------------- what's lit: buildings, areas, flood
  function setLit(tgt, ids) {
    map.removeFeatureState({ source: 'a' });
    litB = new Set(tgt === 'b' ? ids : []); litA = new Set(tgt === 'a' ? ids : []); setPlanLit([]);
    litA.forEach(i => map.setFeatureState({ source: 'a', id: i }, { sel: true }));
    const arr = [...litB];
    map.setPaintProperty('b', 'fill-extrusion-color', arr.length ? ['case', ['in', ['id'], ['literal', arr]], C.match, '#24363c'] : '#2a4249');
  }
  function showFlood() {
    const on = K.flood, f = ['all', ['==', ['get', 'src'], K.src], ['==', ['get', 'level'], K.level]];
    if (K.src === 'coast') f.push(['==', ['get', 'rp'], K.rp]);
    if (K.src === 'opw') f.push(['==', ['coalesce', ['get', 'fut'], 'now'], K.fut]);
    map.setFilter('flood', on ? f : ['==', 'level', -1]); map.setFilter('flood-line', on ? f : ['==', 'level', -1]);
    map.setPaintProperty('flood', 'fill-color', srcCol());
  }
  const srcCol = () => K.src === 'sea' ? C.sea : K.src === 'lake' ? C.lake : K.src === 'coast' ? C.coast : C.opw;
  const levels = () => K.src === 'opw' && K.fut !== 'now' ? LEVELS.opwF : LEVELS[K.src];
  const isMine = p => p.src === K.src && p.level === K.level && (K.src !== 'coast' || p.rp === K.rp) && (K.src !== 'opw' || (p.fut || 'now') === K.fut);
  const floodName = () => K.src === 'opw' ? `OPW river flood map, ${FUTNAME[K.fut]}: ${OPWNAME[K.level]}` : K.src === 'coast' ? (K.level ? `OPW sea, ${RISENAME[K.level]} (+${fmtN(K.level, 1)} m): a 1-in-${K.rp}-year flood` : `OPW sea today: a 1-in-${K.rp}-year flood`) : `${K.src === 'sea' ? 'Sea' : 'Lough Gill'} at ${fmtN(K.level, 1)} m OD`;
  function showLayers() {
    const vis = (id, on) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    vis('roads', K.layers.roads); vis('water', K.layers.water); vis('tide', !!K.layers.tide && TD.ok); vis('zoning', K.layers.zoning); vis('mon', K.layers.mon);
    vis('scheme', K.layers.scheme); vis('opw', K.layers.opw); vis('tiles', K.layers.grid); vis('hs', true); map.setPaintProperty('hs', 'raster-opacity', K.layers.relief ? .8 : .45);
    vis('area-fill', K.layers.areas); trafficTick(); Object.values(UT).forEach(u => { vis(u.id, K.layers[u.id]); vis(u.id + '-flow', K.layers[u.id]); if (map.getLayer(u.id + '-out')) vis(u.id + '-out', K.layers[u.id]); if (map.getLayer(u.id + '-plant')) vis(u.id + '-plant', K.layers[u.id]); ['-zone', '-zone-l', '-tank'].forEach(x => { if (map.getLayer(u.id + x)) vis(u.id + x, K.layers[u.id]); }); }); if (CY) { vis('cycle', K.layers.cycle); vis('cycle-park', K.layers.cycle); } planShow(); if (PW) ['power', 'power-cov', 'power-l', 'power-s'].forEach(id => vis(id, K.layers.power)); if (NH) ['niah', 'niah-pt'].forEach(id => vis(id, K.layers.niah)); if (NA) ['nature-sac', 'nature-sac-l', 'nature-spa', 'nature-nha'].forEach(id => vis(id, K.layers.nature)); if (SH) ['shore', 'shore-l', 'shore-l37'].forEach(id => vis(id, K.layers.shore)); if (RG) ['rzlt', 'vacant', 'vacant-l'].forEach(id => vis(id, K.layers.land)); if (NW) vis('newhomes', K.layers.newhomes); vis('bus', K.layers.buses); vis('bus-lines', K.layers.buses); $('#busCtl').hidden = !K.layers.buses && !K.layers.traffic && !K.layers.arrive; if (AR) vis('arrive', K.layers.arrive); $('#arrCtl').hidden = !(AR && K.layers.arrive); arrStep = null; busTick(); eieShow(); if (KP) map.setLayoutProperty('key', 'visibility', K.layers.key ? 'visible' : 'none'); keyShow();
    if (K.layers.areas) { const cm = areaColours(D.A, K.areaKey), pairs = []; D.A.forEach(a => { const c = cm.get(a.properties[K.areaKey]); if (c) pairs.push(a.properties.sa_pub2022, c); });
      map.setPaintProperty('area-fill', 'fill-color', pairs.length ? ['match', ['get', 'sa_pub2022'], ...pairs, 'rgba(0,0,0,0)'] : 'rgba(0,0,0,0)'); }
    legend();
  }
  function eieShow() {                                      // how Sligo travels: the EIE mode split, beside the transport layers
    const el = $('#eieCtl'); if (!el) return; const on = !!EIE && (K.layers.traffic || K.layers.buses || K.layers.cycle); el.hidden = !on; if (!on || el.dataset.done) return;
    el.dataset.done = '1'; const ms = EM.filter(([m]) => eie(m));
    $('#eieBars').innerHTML = ms.map(([m, n, c]) => { const p = eiePct(m); return `<div class="k-eie"><span>${n}</span><i><b style="width:${Math.max(.6, p)}%;background:${c}"></b></i><em>${pctTxt(p)}</em></div>`; }).join('');
    const c = eie('AUTOMOBILE'), c19 = eie('AUTOMOBILE', 'TOTAL', 2019);
    $('#eieNote').textContent = `${mil(eieAll())} trips in ${EIE.latest} that started or ended in County Sligo, by Google's estimate. Car trips: ${mil(c.trips)}, ${c19 ? (c.trips >= c19.trips ? fmtN(100 * (c.trips / c19.trips - 1), 0) + '% more than in 2019' : fmtN(100 * (1 - c.trips / c19.trips), 0) + '% fewer than in 2019') : ''}; ${mil(eie('AUTOMOBILE', 'INBOUND').trips)} of them came in from outside the county. Modelled from anonymised location data for the whole county, not measured on these roads.`;
  }
  function keyShow() {                                       // the key-buildings panel, map markers and what the water reaches
    if (!KP) return; const on = !!K.layers.key; $('#keyCtl').hidden = !on; if (!on) return;
    const vis = KP.places.map((p, i) => ({ p, i })).filter(({ p }) => keyOn.has(p.cat));
    map.setFilter('key', ['in', ['get', 'cat'], ['literal', [...keyOn]]]);
    map.getSource('key').setData({ type: 'FeatureCollection', features: KP.places.map((p, i) => ({ type: 'Feature', id: i, properties: { i, cat: p.cat, col: KP.cats[p.cat].col, wet: keyWet(p) ? 1 : 0 }, geometry: { type: 'Point', coordinates: p.lonlat } })) });
    $('#keyChips').innerHTML = Object.entries(KP.cats).map(([c, v]) => `<button type="button" data-c="${c}" aria-pressed="${keyOn.has(c)}" style="color:${v.col}"><i style="background:${v.col}"></i><span style="color:var(--ink)">${esc(v.n)} (${KP.places.filter(p => p.cat === c).length})</span></button>`).join('');
    const wet = vis.filter(({ p }) => keyWet(p));
    $('#keySum').textContent = K.flood ? `${wet.length} of the ${vis.length} places shown are reached by this water: ${floodName()}.` : `${vis.length} places shown. Turn on water in 01 to see which it reaches; the labels show today's flood maps.`;
    const order = K.flood ? vis.slice().sort((a, b) => keyWet(b.p) - keyWet(a.p)) : vis;
    $('#keyList').innerHTML = order.map(({ p, i }) => { const w = keyWet(p), t = keyToday(p);
      return `<button type="button" data-i="${i}"><i style="background:${KP.cats[p.cat].col}"></i><span>${esc(p.name)}<small>${esc(p.sub)}${p.street && !p.name.includes(p.street) ? ' · ' + esc(p.street) : ''}</small></span>${K.flood ? (w ? '<em class="wet">reached</em>' : '') : t === 'wet' ? '<em class="wet">flood zone today</em>' : t === 'soon' ? '<em class="soon">with 1 m sea rise</em>' : ''}</button>`; }).join('');
  }
  function keyPick(i) {
    const p = KP.places[i]; K.query = { tgt: 'b', label: p.name }; setLit('b', p.ids); sendState();
    map.easeTo({ center: p.lonlat, zoom: Math.max(map.getZoom(), 15.5), duration: 600 });
    const r = run(D, { target: 'b', conditions: [] }); r.ids = p.ids; showResult({ ...r, ids: p.ids, tgt: 'b' }, `${p.name} · ${p.sub}`);
  }
  if (KP) {
    $('#keyChips').onclick = e => { const b = e.target.closest('button'); if (!b) return; touch(); const c = b.dataset.c; keyOn.has(c) ? keyOn.delete(c) : keyOn.add(c); keyShow(); sendState(); };
    $('#keyList').onclick = e => { const b = e.target.closest('button'); if (!b) return; touch(); keyPick(+b.dataset.i); };
  }
  function legend() {
    const L = [];
    if (K.flood) L.push([srcCol(), floodName()]);
    if (K.layers.opw) [10, 5, 1].forEach(a => L.push([C.opwBands[a], 'OPW flood map, ' + OPWNAME[a]]));
    if (K.layers.key && KP) { [...keyOn].forEach(c => L.push([KP.cats[c].col, KP.cats[c].n])); if (K.flood) L.push(['#ff3b30', 'Red ring: reached by this water']); }
    if (K.layers.arrive && AR) L.push([AW.ARRIVE.in, 'Vehicles arriving by road: line width and moving dots by vehicles an hour (TII counters)']);
    if (K.layers.tide) L.push(['#4fc3f7', TD.ok ? `The sea now at Rosses Point: ${fmtN(TD.v, 2)} m OD${TD.src === 'predicted' ? ' (predicted)' : ''}` : 'The sea now: the live tide cannot be reached']);
    if (litB.size) L.push([C.match, K.flood && !K.query ? (K.src === 'opw' || K.src === 'coast' ? 'Buildings in the flood zone' : 'Buildings the water reaches') : 'Answer to your question']);
    if (litA.size) L.push([C.match, 'Census areas that match']);
    if (litP.length) L.push([AW.PLW_LIT, K.query && K.query.tgt === 'p' ? `${K.query.label} (${fmtN(litP.length)})` : `Planning applications since ${PWD.first} that this water reaches (${fmtN(litP.length)})`]);
    if (K.layers.areas) areaColours(D.A, K.areaKey).legend.forEach(x => L.push(x));
    if (K.layers.scheme) L.push([C.scheme, 'Proposed Garavogue crossing']);
    if (K.layers.traffic) { (live() && !K.busFast ? TT.legend : TY.legend).forEach(x => L.push(x)); if (TT.key() && ttErr) L.push(['#555', 'Live TomTom data did not load (see staff panel)']); }
    Object.values(UT).forEach(u => { if (K.layers[u.id]) { L.push([u.col, u.id === 'sewer' ? 'Sewer pipes (dashes flow downstream)' : u.name]); if (u.points.outfall.length) L.push([u.col, 'Sewer outfalls']); if (u.zones.length) { const by = {}; u.zones.forEach(z => { by[z.srcName] = by[z.srcName] || [AW.SUPPLY[z.src], 0]; by[z.srcName][1]++; }); Object.entries(by).forEach(([n, [c, k]]) => L.push([c, `Supplied from ${n}: ${k} zone${k === 1 ? '' : 's'}`])); } if (u.tanks.length) L.push([u.col, `○ Reservoirs: ${u.tanks.length}`]); u.plants.forEach(p => L.push([u.col, `● ${p.name}${p.pe ? ` (built for ${fmtN(p.pe)} people)` : ''}, just outside the model`])); } });
    if (K.layers.cycle && CY) { Object.entries(AW.CYCLE).forEach(([k, [c, n]]) => { if (CY.km[k]) L.push([c, `${n}: ${fmtN(CY.km[k], 1)} km`]); }); L.push(['#ffffff', `Bike parking: ${CY.parking.length} places`]); }
    if (K.layers.niah && NH) { const c = r => NH.items.filter(o => o.rating === r).length; ['National', 'Regional', 'Local'].forEach(r => { if (c(r)) L.push([AW.NIAH[r][0], `NIAH, ${r.toLowerCase()} importance: ${c(r)}`]); }); L.push(['#7aa7ff', `In today's 1-in-100-year flood zones: ${NH.items.filter(o => o.fz).length}; with the sea 1 m higher: ${NH.items.filter(o => o.fz1).length}`]); }
    if (K.layers.power && PW) {
      const n = k => PW.pts.filter(p => p.k === k).length, vs = new Set((PW.lines || []).map(l => l.v));
      (PW.subs || []).filter(s => /38/.test(s.v)).length && L.push(['#ff5d8f', `ESB 38 kV substations: ${(PW.subs || []).filter(s => /38/.test(s.v)).length} (none in a flood zone)`]);
      Object.entries(AW.VOLT).forEach(([k, [c, t]]) => { if (vs.has(k)) L.push([c, t]); });
      Object.entries(AW.POWER).forEach(([k, [c, t]]) => { if (n(k)) L.push([c, `${t}: ${n(k)}`]); });
      const s0 = PW.pts.filter(p => (p.k === 'sub' || p.k === 'tx') && p.fz).length, s1 = PW.pts.filter(p => (p.k === 'sub' || p.k === 'tx') && p.fz1).length;
      L.push(['#ff3b30', `Red ring: in today's 1-in-100-year flood zone (${s0} substations and transformers)`]); L.push(['#7aa7ff', `Blue ring: reached with the sea 1 m higher (${s1} in all)`]);
    }
    if (K.layers.newhomes && NW) { AW.NEWHOMES.forEach(([a, b, c, t]) => { const ps = NW.places.filter(p => p.ym >= a && p.ym <= b); if (ps.length) L.push([c, `Most sold ${t}: ${fmtN(ps.reduce((s, p) => s + p.n, 0))} new homes`]); }); L.push(['#ffffff', 'Circle area: homes sold new · white ring: place approximate']); }
    if (K.layers.land && RG) { L.push([AW.VACANT[0], `${AW.VACANT[1]}: ${RG.vacant.length} sites, ${fmtN(RG.vacant.reduce((t, v) => t + v.ha, 0), 1)} ha`]); Object.entries(AW.RZLT).forEach(([k, [c, n]]) => { const ps = RG.rzlt.filter(p => p.k === k); if (ps.length) L.push([c, `${n} (RZLT 2026): ${fmtN(ps.reduce((t, p) => t + p.ha, 0), 1)} ha`]); }); }
    if (K.layers.shore && SH) { SH.periods.forEach(p => L.push([AW.SHORE[p.k][0], `${AW.SHORE[p.k][1]}: ${fmtN(p.ha, 1)} ha`])); SH.lines.forEach(l => L.push([AW.SHORELINE[l.k][0], AW.SHORELINE[l.k][1] + (l.k === '2023' ? ' (Tailte Éireann)' : ' (Ordnance Survey, traced)')])); }
    if (K.layers.nature && NA) NA.sites.forEach(st => L.push([AW.NATURE[st.k][0], `${AW.NATURE[st.k][1]}: ${st.name}, ${fmtN(st.hain)} ha in the circle`]));
    if (K.layers.planning && PL) Object.entries(AW.PLAN).forEach(([k, [c, n]]) => L.push([c, n]));
    if (K.layers.buses) BUS.routes.forEach(r => L.push([r.col, `Bus ${r.id}: ${r.name.replace(/ - /g, ' – ')}`]));
    lastL = L;
    $('#legend').innerHTML = L.map(([c, t]) => `<div><i style="background:${c}"></i>${esc(t)}</div>`).join('') + (K.layers.buses ? '<div class="k-busclock" id="busClock"></div>' : '') + (K.layers.traffic ? (live() && !K.busFast ? '<div class="k-busclock">Traffic © TomTom, live, updated every 5 minutes</div>' : '<div class="k-busclock" id="typClock"></div>') : '');
    tyStep = null;
    busTick();
  }

  // ---------------------------------------------------------------- 01 water arrives
  function waterReached(level = K.level) {
    if (K.src === 'opw') return run(D, { target: 'b', conditions: [{ field: { now: 'op', m: 'om', h: 'oh' }[K.fut], op: '>=', value: level }] });
    if (K.src === 'coast') return run(D, { target: 'b', conditions: [{ field: 'cf' + K.rp, op: '<=', value: level }] });
    const key = K.src === 'sea' ? 'fs' : 'fl';
    return run(D, { target: 'b', conditions: [{ field: key, op: '<=', value: level }] });
  }
  function setLevelUI() {
    const lv = levels(); if (!lv.includes(K.level)) K.level = lv[0]; const i = Math.max(0, lv.indexOf(K.level)), O = K.src === 'opw', CO = K.src === 'coast';
    $('#lv').max = lv.length - 1; $('#lv').value = i;
    $('#lvTicks').innerHTML = lv.map(v => `<span>${O ? OPWNAME[v] : CO ? (v ? '+' + fmtN(v, 1) + ' m' : 'Today') : fmtN(v, 1)}</span>`).join('');
    $('#lvOut').textContent = O ? OPWNAME[K.level] : CO ? (K.level ? `+${fmtN(K.level, 1)} m` : 'Today') : fmtN(K.level, 1) + ' m OD';
    $('#pWater .k-levelhead span').textContent = O ? 'A flood this likely' : CO ? 'Sea level: today, or the rise by about 2100' : 'Water level';
    [['#srcSea', 'sea'], ['#srcLake', 'lake'], ['#srcOpw', 'opw'], ['#srcCoast', 'coast']].forEach(([id, v]) => $(id)?.setAttribute('aria-pressed', K.src === v));
    $('#pWater').classList.toggle('k-opw', O); $('#pWater').classList.toggle('k-lake', K.src === 'lake'); $('#pWater').classList.toggle('k-coast', CO);
    $('#rpSeg').hidden = !CO; $('#futSeg').hidden = !O;
    $('#rpSeg').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.v === K.rp));
    $('#futSeg').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === K.fut));
  }
  function floodText() {
    return K.src === 'coast' ? `The OPW's national coastal flood maps (2021)${K.level ? ` for about 2100, with the sea ${fmtN(K.level, 1)} m higher than today (its ${RISENAME[K.level]})` : ', with today\'s sea'}, showing a storm tide with a 1-in-${K.rp} chance each year.${K.rp === 2 ? ' 1 in 2 years is not an ordinary tide: it is a high tide with a storm surge, likely to happen about every other year.' : ''}` : K.src === 'opw' ? (K.fut === 'now' ? 'OPW flood maps for the Garavogue (floodinfo.ie): the land with a 10%, 5% or 1% chance of river flooding in any one year. They model the river, not the sea.' : `OPW river flood maps for the ${FUTNAME[K.fut]} (${K.fut === 'm' ? 'about 20%' : 'about 30%'} more water in the river), at 1 in 10, 100 or 1,000 years.`) : K.src === 'sea' ? 'Sligo harbour is usually between about −1 and +2 m OD; the highest tides and surges have reached about 3 m.' : 'Lough Gill usually sits at about 3.8 m OD (lidar, 2011).';
  }
  function water(on = true) {
    if (STM.on) stmStop(false);
    K.flood = on; K.query = null; K.preset = -1;
    setLevelUI(); showFlood();
    const r = waterReached(), s = summary(D, r), f = FJ.features.find(x => isMine(x.properties));
    setLit('b', on ? r.ids : []);
    const today = floodText();
    $('#wStats').innerHTML = on ? `
      <div class="k-stat hot"><b>${fmtN(s.count)}</b><span>buildings ${K.src === 'opw' || K.src === 'coast' ? 'in the flood zone' : 'reached'}</span></div>
      <div class="k-stat"><b>${fmtN(s.homes)}</b><span>homes in them</span></div>
      <div class="k-stat"><b>${fmtN(f?.properties.ha)} ha</b><span>${K.src === 'opw' || K.src === 'coast' ? 'in the flood zone inside the circle, including the river and bay' : 'under water inside the circle, including the river and bay'}</span></div>
      <div class="k-stat"><b>${fmtN(s.commercial)}</b><span>commercial units</span></div>` : '';
    $('#wNote').textContent = on ? today + (K.src === 'opw' || K.src === 'coast' ? ' Indicative only; see floodinfo.ie for the official maps and their conditions of use.' : ' This spreads water over the ground: it ignores tides, defences and drainage, so treat it as an illustration, not a flood map.') : '';
    planWater(on);
    showLayers(); sendState();
  }
  // B: the planning applications this water reaches, and the same water in its other scenarios
  function planWater(on) {
    const el = $('#wPlan'); if (!el) return; if (!PWD || !on || !open('water-planning')) { el.hidden = true; return; }
    const ids = PWD.reached(K); el.hidden = false;
    let bars = [];
    if (K.src === 'opw') bars = ['now', 'm', 'h'].map(f => [cap(FUTNAME[f]), { src: 'opw', level: K.level, fut: f }, f === K.fut]).filter(b => PWD.reach[AW.floodKey(b[1])]);
    else if (K.src === 'coast') bars = LEVELS.coast.map(v => [v ? `+${fmtN(v, 1)} m` : 'Today', { src: 'coast', level: v, rp: K.rp }, v === K.level]);
    else bars = levels().map(v => [fmtN(v, 1) + ' m', { src: K.src, level: v }, v === K.level]);
    bars = bars.map(([l, s2, me]) => [l, PWD.reached(s2).length, me]);
    const mx = Math.max(1, ...bars.map(b => b[1])), z = K.src === 'opw' || K.src === 'coast';
    el.innerHTML = `<div class="k-plhead"><span class="k-lab">Planning applications this water reaches</span>
        <button type="button" class="k-btn k-btn-sm" id="wPlanOn" aria-pressed="${planWaterOn}">${planWaterOn ? 'Shown on the model' : 'Show on the model'}</button></div>
      ${bars.length > 1 ? `<div class="k-plbars">${bars.map(([l, n, me]) => `<div class="k-plbar${me ? ' me' : ''}"><span>${esc(l)}</span><span class="t"><i style="width:${Math.round(100 * n / mx)}%"></i></span><b>${fmtN(n)}</b></div>`).join('')}</div>` : ''}
      <p class="k-small" style="margin:6px 0 0">Of the ${fmtN(PWD.apps.length)} planning applications made inside the circle since ${PWD.first}, <b style="color:${AW.PLW_LIT}">${fmtN(ids.length)}</b> are on sites ${z ? 'that meet this flood zone' : 'this water reaches'}.</p>
      <p class="k-note">A site counts if its boundary meets the water. An application is not a building: some are refused or never built.</p>`;
    $('#wPlanOn').onclick = () => { touch(); planWaterOn = !planWaterOn; water(); };
    setPlanLit(planWaterOn ? ids : []);
  }
  [['#srcSea', 'sea'], ['#srcLake', 'lake'], ['#srcOpw', 'opw'], ['#srcCoast', 'coast']].forEach(([id, k]) => { if (!open('src-' + k)) $(id).style.display = 'none'; });
  $('#srcSea').onclick = () => { touch(); K.src = 'sea'; K.level = 3.0; water(); };
  $('#srcLake').onclick = () => { touch(); K.src = 'lake'; K.level = 6.0; water(); };
  $('#srcOpw').onclick = () => { touch(); K.src = 'opw'; K.fut = 'now'; K.level = 10; water(); };
  $('#srcCoast').onclick = () => { touch(); K.src = 'coast'; K.level = 1; K.rp = 100; water(); };
  $('#rpSeg').querySelectorAll('button').forEach(b => b.onclick = () => { touch(); K.rp = +b.dataset.v; water(); });
  $('#futSeg').querySelectorAll('button').forEach(b => b.onclick = () => { touch(); K.fut = b.dataset.v; K.level = 10; water(); });
  $('#lv').oninput = e => { touch(); K.level = levels()[+e.target.value]; water(); };
  $('#wOff').onclick = () => { touch(); water(false); };

  // ---------------------------------------------------------------- 02 ask the town
  function showResult(r, label) {
    const s = summary(D, r), el = $('#result'); lastQ = { r, label };
    if (r.tgt === 'b') {
      const z = {}; r.ids.forEach(i => { const p = r.rows[i]; const k = D.SA[p.sa]?.ed_english || 'outside the census areas'; z[k] = (z[k] || 0) + 1; });
      const top = Object.entries(z).sort((a, b) => b[1] - a[1]).slice(0, 3);
      el.innerHTML = `<div><span class="big">${fmtN(s.count)}</span>buildings · ${esc(label)}</div>
        <div class="k-dim">${fmtN(s.homes)} homes · ${fmtN(s.vacantHomes)} vacant homes · ${fmtN(s.vacantCommercial)} vacant commercial units</div>
        ${top.length ? `<ul>${top.map(([k, n]) => `<li>${esc(k)}: ${fmtN(n)}</li>`).join('')}</ul>` : ''}`;
    } else {
      el.innerHTML = `<div><span class="big">${fmtN(s.count)}</span>census small areas · ${esc(label)}</div><div class="k-dim">${fmtN(s.population)} people · ${fmtN(s.households)} households</div>`;
    }
  }
  function ask(i) {
    if (STM.on) stmStop(false);
    phClose(false);
    const p = PRESETS[i]; K.preset = i;
    const r = run(D, p.q);
    K.query = { tgt: r.tgt, label: p.n };
    if (p.flood) { K.src = p.flood.src; K.level = p.flood.level; K.rp = p.flood.rp || 100; K.fut = p.flood.fut || 'now'; K.flood = true; setLevelUI(); } else K.flood = false;
    showFlood(); setLit(r.tgt, r.ids); showResult(r, p.n);
    document.querySelectorAll('.k-preset').forEach(b => b.setAttribute('aria-pressed', +b.dataset.i === i));
    showLayers(); sendState();
  }
  PRESETS.forEach((p, i) => {
    if (!open(p.g === 'water' ? 'ask-water' : 'ask-town') || (p.flood && !open('src-' + p.flood.src))) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'k-preset'; b.dataset.i = i; b.setAttribute('aria-pressed', 'false');
    b.innerHTML = esc(p.n) + (p.s ? `<small>${esc(p.s)}</small>` : '');
    b.onclick = () => { touch(); ask(i); };
    $(p.g === 'water' ? '#presetsWater' : '#presetsTown').append(b);
  });
  // ---------------------------------------------------------------- ask the model: typed or spoken questions, through the local server (exhibition/ask_server.py)
  // The AI only returns a plan in this site's query language; the plan is checked here and run on the site's own data.
  const AI = { ok: false, speak: true, busy: false };
  (async () => {
    if (!open('ask-ai')) return;
    try { const r = await fetch('/api/ask/status', { cache: 'no-store' }); if (!r.ok) return; const j = await r.json(); if (!j.ok) return; AI.ok = true; AI.speak = j.speak !== false; } catch (e) { return; }
    $('#askAi').hidden = false; $('#askAi').insertBefore($('#result'), $('#askEx'));   // answers appear right under the question box
    ['Which homes would the sea reach in 2100?', 'Show me the heritage buildings by the water', 'Where are the schools?', 'Which areas have the worst energy ratings?', 'What is the tide doing now?']
      .forEach(t => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = () => { touch(); $('#askIn').value = t; askAI(t); }; $('#askEx').append(b); });
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) { $('#askMic').hidden = false; $('#askMic').onclick = () => { touch(); listen(SR); }; }
  })();
  function kbd() {                                            // an on-screen keyboard for the touch monitor
    const rows = ['1234567890', 'qwertyuiop', 'asdfghjkl\'', 'zxcvbnm,.?'];
    const el = $('#askKbd'); el.innerHTML = rows.map(r => `<div>${[...r].map(c => `<button type="button" data-k="${esc(c)}">${esc(c)}</button>`).join('')}</div>`).join('')
      + '<div><button type="button" class="m" data-k="clear">Clear</button><button type="button" class="w" data-k=" ">space</button><button type="button" class="m" data-k="back">⌫</button><button type="button" class="m" data-k="go">Ask</button></div>';
    el.onpointerdown = e => { const b = e.target.closest('button'); if (!b) return; e.preventDefault(); touch(); const k = b.dataset.k, inp = $('#askIn');
      if (k === 'back') inp.value = inp.value.slice(0, -1); else if (k === 'clear') inp.value = ''; else if (k === 'go') { el.hidden = true; askAI(inp.value); } else if (inp.value.length < 200) inp.value += k; };
  }
  kbd();
  $('#askIn').addEventListener('focus', () => { $('#askKbd').hidden = false; });
  $('#askIn').addEventListener('keydown', e => { touch(); if (e.key === 'Enter') { $('#askKbd').hidden = true; askAI(e.target.value); } });
  $('#askGo').onclick = () => { touch(); $('#askKbd').hidden = true; askAI($('#askIn').value); };
  let rec = null;
  function listen(SR) {
    if (rec) { rec.stop(); return; }
    speechSynthesis && speechSynthesis.cancel();
    rec = new SR(); rec.lang = 'en-IE'; rec.interimResults = true; rec.maxAlternatives = 1; let final = '';
    $('#askMic').dataset.on = '1'; $('#askKbd').hidden = true; $('#askIn').value = ''; $('#askIn').placeholder = 'Listening… ask your question';
    rec.onresult = e => { let t = ''; for (const r of e.results) { t += r[0].transcript; if (r.isFinal) final = t; } $('#askIn').value = t; touch(); };
    rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { $('#askMic').hidden = true; } };
    rec.onend = () => { $('#askMic').dataset.on = '0'; $('#askIn').placeholder = 'e.g. Which homes would the sea reach in 2100?'; rec = null; const q = (final || $('#askIn').value).trim(); if (q) askAI(q); };
    rec.start();
  }
  function say(text) {
    if (!AI.speak || !window.speechSynthesis || !text) return; speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text), vs = speechSynthesis.getVoices();
    u.voice = vs.find(v => v.lang === 'en-IE') || vs.find(v => v.lang === 'en-GB') || vs.find(v => /^en/.test(v.lang)) || null; u.rate = 1; speechSynthesis.speak(u);
  }
  const VALID = { sea: () => LEVELS.sea, lake: () => LEVELS.lake, opw: f => f.fut && f.fut !== 'now' ? LEVELS.opwF : LEVELS.opw, coast: () => LEVELS.coast };
  const snapTo = (v, a) => a.reduce((b, x) => Math.abs(x - v) < Math.abs(b - v) ? x : b, a[0]);
  function cleanFlood(f) {
    if (!f || !VALID[f.src] || !open('src-' + f.src)) return null;
    const o = { src: f.src, level: snapTo(+f.level || 0, VALID[f.src](f)) };
    if (f.src === 'coast') o.rp = snapTo(+f.rp || 100, [2, 20, 100]);
    if (f.src === 'opw') o.fut = ['m', 'h'].includes(f.fut) ? f.fut : 'now';
    return o;
  }
  function askMsg(html) { $('#result').innerHTML = html; }
  async function askAI(q) {
    q = String(q || '').trim(); if (!AI.ok || AI.busy || q.length < 3) return;
    AI.busy = true; $('#askAi').dataset.busy = '1'; storyStop();
    askMsg(`<div class="k-said">“${esc(q)}”</div><span class="k-dim">Thinking…</span>`);
    let j = null;
    try { const r = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q }) }); j = await r.json(); } catch (e) { j = { ok: false, error: 'offline' }; }
    AI.busy = false; $('#askAi').dataset.busy = '0';
    const said = `<div class="k-said">“${esc(q)}”</div>`;
    if (!j || !j.ok) { askMsg(said + `<span class="k-dim">${j && j.error === 'busy' ? 'Lots of questions just now: try again in a minute, or pick one of the questions below.' : 'I can\'t answer typed questions at the moment. Pick one of the questions below.'}</span>`); return; }
    const p = j.plan || {}, label = String(p.label || '').slice(0, 90) || 'Your question';
    if (p.type === 'find') {
      const conds = (p.conditions || []).filter(c => Q.fieldDef(normKey(c.field, p.target === 'a' ? 'a' : 'b'))).slice(0, 4);
      if (!conds.length) { askMsg(said + '<span class="k-dim">I couldn\'t turn that into a search of the model. Try one of the questions below.</span>'); return; }
      const fl = cleanFlood(p.flood), r = run(D, { target: p.target === 'a' ? 'a' : 'b', conditions: conds, sort_by: p.sort_by, sort_desc: p.sort_desc });
      K.preset = -1; K.query = { tgt: r.tgt, label };
      if (fl) { K.src = fl.src; K.level = fl.level; K.rp = fl.rp || 100; K.fut = fl.fut || 'now'; K.flood = true; setLevelUI(); } else K.flood = false;
      showFlood(); setLit(r.tgt, r.ids); showResult(r, label); $('#result').insertAdjacentHTML('afterbegin', said);
      document.querySelectorAll('.k-preset').forEach(b => b.setAttribute('aria-pressed', 'false')); showLayers(); sendState();
      const s = summary(D, r);
      if (!r.ids.length) { const t = fl ? 'No: with this water, none of them is reached.' : 'Nothing on the model matches that.';
        askMsg(said + `<div><b>${esc(t)}</b></div><div class="k-dim">${esc(label)}${fl ? ' · ' + esc(floodName()) : ''}</div>`); say(t); screenSoon(); return; }
      say((p.say ? p.say + ' ' : '') + (r.tgt === 'b' ? `${s.count.toLocaleString('en-IE')} buildings${s.homes ? `, with ${s.homes.toLocaleString('en-IE')} homes` : ''}.` : `${s.count} census areas, where ${s.population.toLocaleString('en-IE')} people live.`));
    } else if (p.type === 'water') {
      const fl = cleanFlood(p.flood); if (!fl) { askMsg(said + '<span class="k-dim">That water scenario isn\'t on the model. Try one of the questions below.</span>'); return; }
      Object.assign(K, { src: fl.src, level: fl.level, rp: fl.rp || 100, fut: fl.fut || 'now' }); K.query = null; tab('water'); water(true); say(p.say || label);
    } else if (p.type === 'layer' && LAYERS.some(l => l.id === p.layer)) {
      Object.keys(K.layers).forEach(k => { if (!BASE.has(k)) K.layers[k] = false; }); K.layers[p.layer] = true; lastLayer = p.layer; K.query = null; setLit('b', []);
      syncTiles(); showLayers(); sendState(); askMsg(said + `<div><b>${esc(LAYERS.find(l => l.id === p.layer).n)}</b> is now on the model.</div><div class="k-dim">${esc(p.say || '')}</div>`); say(p.say || label);
    } else {
      const t = p.reply || 'I can\'t answer that from the model\'s data. Try asking about flooding, heritage, homes, traffic or the town\'s census areas.';
      askMsg(said + `<span>${esc(t)}</span>`); say(t);
    }
    screenSoon();
  }

  // C: building and the water: questions about the planning applications in the circle
  const PQ = PWD ? (() => {
    const A = PWD.apps, idx = f => A.map((a, i) => f(a) ? i : -1).filter(i => i >= 0), yrs = [];
    for (let y = PWD.first; y <= PWD.last; y++) yrs.push(y);
    const byYear = ids => yrs.map(y => [String(y), ids.filter(i => A[i].y === y).length, false]);
    const dec = ids => ids.filter(i => A[i].o === 'g' || A[i].o === 'r'), refused = ids => ids.filter(i => A[i].o === 'r');
    const pct = ids => { const d = dec(ids); return d.length ? 100 * refused(d).length / d.length : 0; };
    const fz = idx(a => a.fz), rest = idx(a => !a.fz), ret = idx(a => a.ret), ps = idx(a => a.ps), sol = idx(a => a.sol);
    const last = PWD.last, partial = ` (${last} so far)`;
    const top = ids => { const c = {}; ids.forEach(i => { c[A[i].k] = (c[A[i].k] || 0) + 1; }); const [k, n] = Object.entries(c).sort((a, b) => b[1] - a[1])[0] || []; return k ? `${AW.PLW[k][1].toLowerCase()} (${fmtN(n)})` : ''; };
    return [
      { n: 'Is Sligo still building where the water comes?', s: "Applications in today's flood zones", ids: fz, big: fz.length, flood: { src: 'opw', level: 1, fut: 'now' },
        text: `${fmtN(fz.length)} of the ${fmtN(A.length)} planning applications in the circle since ${PWD.first} are on sites that meet today's 1-in-100-year river or sea flood zones. The most common: ${top(fz)}.`,
        chart: { title: `Applications in today's flood zones, each year${partial}`, bars: byYear(fz) } },
      { n: 'Are flood-zone sites refused more often?', s: 'Refused, in and out of the flood zones', ids: fz, big: fmtN(pct(fz), 1) + '%', flood: { src: 'opw', level: 1, fut: 'now' },
        text: `${fmtN(refused(fz).length)} of ${fmtN(dec(fz).length)} decided applications in today's flood zones were refused (${fmtN(pct(fz), 1)}%), against ${fmtN(refused(rest).length)} of ${fmtN(dec(rest).length)} elsewhere in the circle (${fmtN(pct(rest), 1)}%).`,
        chart: { title: 'Refused, as a share of decided applications (%)', bars: [["In today's flood zones", +pct(fz).toFixed(1), true], ['Elsewhere in the circle', +pct(rest).toFixed(1), false]] } },
      { n: 'How much is built first and asked after?', s: 'Retention applications', ids: ret, big: ret.length,
        text: `${fmtN(ret.length)} applications asked to keep work already done without permission (retention): ${fmtN(ret.filter(i => A[i].y === last - 1).length)} in ${last - 1} alone. Some are filed as ordinary permissions with retention inside them.`,
        chart: { title: `Retention applications, each year${partial}`, bars: byYear(ret) } },
      { n: 'What is changing in the historic town?', s: 'Applications on protected structures', ids: ps, big: ps.length,
        text: `${fmtN(ps.length)} applications mention a protected structure, ${fmtN(ps.filter(i => A[i].fz).length)} of them in today's flood zones. Each needs the Council's consent for changes to its character.`,
        chart: { title: `Applications on protected structures, each year${partial}`, bars: byYear(ps) } },
      { n: 'Is the town going solar?', s: 'Applications with solar panels', ids: sol, big: sol.length,
        text: `${fmtN(sol.length)} applications include solar panels, from house roofs to factory roofs. Most rooftop panels on homes need no permission at all, so these are only the larger ones.`,
        chart: { title: `Applications with solar panels, each year${partial}`, bars: byYear(sol) } }];
  })() : [];
  function askPlan(i) {
    const q = PQ[i]; K.preset = -1; K.query = { tgt: 'p', label: q.s }; lastQ = null; lastPQ = q;
    if (q.flood && open('src-' + q.flood.src)) { K.src = q.flood.src; K.level = q.flood.level; K.fut = q.flood.fut; K.flood = true; setLevelUI(); } else K.flood = false;
    showFlood(); setLit('b', []); setPlanLit(q.ids);
    const mx = Math.max(1, ...q.chart.bars.map(b => b[1]));
    $('#result').innerHTML = `<div><span class="big" style="color:${AW.PLW_LIT}">${typeof q.big === 'number' ? fmtN(q.big) : q.big}</span>${esc(q.n)}</div>
      <p class="k-small" style="margin:6px 0">${esc(q.text)}</p>
      <div class="k-plchart" role="img" aria-label="${esc(q.chart.title)}: ${q.chart.bars.map(b => b[0] + ' ' + b[1]).join(', ')}">${q.chart.bars.map(([l, n, me]) => `<div class="c${me ? ' me' : ''}"><b>${n % 1 ? fmtN(n, 1) : fmtN(n)}</b><i style="height:${Math.round(70 * n / mx)}px"></i><span>${esc(l.length > 4 ? l : "'" + l.slice(2))}</span></div>`).join('')}</div>
      <p class="k-note">${esc(q.chart.title)}. The sites light up on the model.</p>`;
    document.querySelectorAll('.k-preset').forEach(b => b.setAttribute('aria-pressed', b.dataset.pq === String(i)));
    showLayers(); sendState();
  }
  if (open('ask-plan')) PQ.forEach((q, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'k-preset'; b.dataset.pq = i; b.setAttribute('aria-pressed', 'false');
    b.innerHTML = esc(q.n) + `<small>${esc(q.s)}</small>`;
    b.onclick = () => { touch(); askPlan(i); };
    $('#presetsPlan')?.append(b);
  });
  if (!PQ.length || !open('ask-plan')) $('#presetsPlan')?.closest('.k-group')?.remove();
  ['#presetsWater', '#presetsTown'].forEach(id => { if ($(id) && !$(id).children.length) $(id).closest('.k-group')?.remove(); });
  if (!open('ask-build')) document.querySelector('.k-build')?.remove();
  // build your own
  let tgt = 'b';
  function fieldOpts() { const o = []; if (tgt === 'b') Object.entries(BF).forEach(([k, f]) => o.push([k, 'Building · ' + f.l])); Object.entries(AF).forEach(([k, f]) => o.push(['a.' + k, (tgt === 'b' ? 'Area · ' : '') + f.l])); return o; }
  // operators in words; text fields (Function, Use, Zone…) get a list of the values that exist, with counts
  const OPS_NUM = [['>', 'more than'], ['>=', 'at least'], ['<', 'less than'], ['<=', 'at most'], ['=', 'equal to'], ['!=', 'not']];
  const OPS_CAT = [['=', 'is'], ['!=', 'is not']];
  const fdef = k => k.startsWith('a.') ? AF[k.slice(2)] : BF[k];
  const catVals = k => { const c = new Map(), a = k.startsWith('a.');
    (tgt === 'a' ? D.A.map(x => x.properties[k.slice(2)]) : D.B.map(b => a ? (D.SA[b.properties.sa] || {})[k.slice(2)] : b.properties[k])).forEach(v => { if (v != null && v !== '') c.set(v, (c.get(v) || 0) + 1); });
    return [...c].sort((x, y) => y[1] - x[1]); };
  function addCond(key, op, val) {
    const row = document.createElement('div'); row.className = 'k-cond';
    const fs = document.createElement('select'); fs.setAttribute('aria-label', 'Field'); fieldOpts().forEach(([k, l]) => fs.add(new Option(l, k)));
    const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.textContent = '×'; x.setAttribute('aria-label', 'Remove'); x.onclick = () => row.remove();
    let os, vi;
    const shape = (o, v) => {
      const f = fdef(fs.value) || {}, cat = f.t === 'cat';
      os = document.createElement('select'); os.setAttribute('aria-label', 'Test'); (cat ? OPS_CAT : OPS_NUM).forEach(([v2, l]) => os.add(new Option(l, v2)));
      if (cat) { vi = document.createElement('select'); catVals(fs.value).forEach(([v2, n]) => vi.add(new Option(`${v2} (${fmtN(n)})`, v2))); }
      else { vi = document.createElement('input'); vi.inputMode = 'decimal'; vi.placeholder = f.unit || 'number'; }
      vi.setAttribute('aria-label', 'Value');
      os.value = o || (cat ? '=' : '<='); if (v != null) vi.value = v;
      if (cat && !vi.value && vi.options.length) vi.selectedIndex = 0;
      row.replaceChildren(fs, os, vi, x); row.classList.toggle('k-cond-cat', cat);
    };
    fs.value = key || (tgt === 'b' ? 'fs' : 'a.pct_ber_e_to_g');
    shape(op, val ?? (tgt === 'b' ? (key ? null : 3) : 50));
    fs.onchange = () => { touch(); shape(); };
    $('#conds').append(row);
  }
  const condText = c => { const f = fdef(c.field) || {}, ops = (f.t === 'cat' ? OPS_CAT : OPS_NUM); return `${f.l || c.field} ${(ops.find(o => o[0] === c.op) || [, c.op])[1]} ${c.value}${f.t !== 'cat' && f.unit ? (f.unit === '%' ? '%' : ' ' + f.unit) : ''}`; };
  const setTgt = t => { tgt = t; $('#tgtB').setAttribute('aria-pressed', t === 'b'); $('#tgtA').setAttribute('aria-pressed', t === 'a'); $('#conds').innerHTML = ''; addCond(); };
  $('#tgtB').onclick = () => { touch(); setTgt('b'); }; $('#tgtA').onclick = () => { touch(); setTgt('a'); };
  $('#addCond').onclick = () => { touch(); addCond(); };
  $('#runQ').onclick = () => {
    touch();
    const q = { target: tgt, conditions: [...document.querySelectorAll('.k-cond')].map(r => { const [f, o, v] = r.querySelectorAll('select,input'); return { field: f.value, op: o.value, value: v.value }; }) };
    const label = q.conditions.map(condText).join(' and ');
    const r = run(D, q); K.preset = -1; K.query = { tgt: r.tgt, label }; K.flood = false; showFlood(); setLit(r.tgt, r.ids); showResult(r, label);
    document.querySelectorAll('.k-preset').forEach(b => b.setAttribute('aria-pressed', 'false')); showLayers(); sendState();
  };
  $('#clearQ').onclick = () => { touch(); K.query = null; K.preset = -1; setLit('b', []); $('#result').innerHTML = '<span class="k-dim">Pick a question. The answer lights up on the model.</span>'; document.querySelectorAll('.k-preset').forEach(b => b.setAttribute('aria-pressed', 'false')); showLayers(); sendState(); };
  setTgt('b');

  // ---------------------------------------------------------------- 03 layers
  // grouped, and by default one layer at a time over the roads and water, so the white model never turns to noise
  const GROUPS = [['Water and drainage', ['water', 'tide', 'shore', 'opw', 'sewer', 'watermains']], ['Getting around', ['roads', 'arrive', 'buses', 'traffic', 'cycle']],
    ['Town and growth', ['areas', 'zoning', 'land', 'planning', 'newhomes', 'scheme']], ['Energy', ['power']], ['Heritage and nature', ['key', 'niah', 'mon', 'nature']], ['The model', ['relief', 'grid']]];
  const BASE = new Set(['roads', 'water']);
  const placed = new Set(GROUPS.flatMap(g => g[1]));
  const extra = LAYERS.filter(l => !placed.has(l.id)).map(l => l.id); if (extra.length) GROUPS.push(['More', extra]);
  const solo = () => K.solo !== false;
  GROUPS.forEach(([title, ids]) => {
    const ls = ids.map(id => LAYERS.find(l => l.id === id)).filter(Boolean); if (!ls.length) return;
    const h = document.createElement('div'); h.className = 'k-lgroup'; h.textContent = title; $('#layerTiles').append(h);
    ls.forEach(l => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'k-tile'; b.dataset.id = l.id;
      b.innerHTML = `<i style="background:${l.col}"></i><span><b>${esc(l.n)}</b><small>${esc(l.s)}</small></span>`;
      b.onclick = () => {
        touch(); const on = !K.layers[l.id];
        if (on && solo() && !BASE.has(l.id)) Object.keys(K.layers).forEach(k => { if (!BASE.has(k)) K.layers[k] = false; });
        K.layers[l.id] = on; if (on) lastLayer = l.id; syncTiles(); showLayers(); sendState();
      };
      $('#layerTiles').append(b);
    });
  });
  $('#soloSeg').querySelectorAll('button').forEach(b => b.onclick = () => { touch(); K.solo = b.dataset.v === '1'; $('#soloSeg').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
  const showRelief = () => { $('#reliefLvl').value = RL; $('#reliefPc').textContent = RL ? RL + '%' : 'off'; };
  showRelief();
  $('#reliefLvl').oninput = e => { touch(); RL = +e.target.value; try { localStorage.setItem(RKEY, String(RL)); } catch (er) { } showRelief(); sendState(); };
  const syncTiles = () => { document.querySelectorAll('.k-tile').forEach(b => b.setAttribute('aria-pressed', !!K.layers[b.dataset.id])); $('#busReal').setAttribute('aria-pressed', String(!K.busFast)); $('#busFast').setAttribute('aria-pressed', String(!!K.busFast)); };
  $('#busReal').onclick = () => { touch(); K.busFast = false; syncTiles(); showLayers(); sendState(); };
  $('#busFast').onclick = () => { touch(); K.busFast = true; syncTiles(); showLayers(); sendState(); };
  if (PL) {
    $('#planY').min = PL.first; $('#planY').max = PL.last; $('#planY').value = K.planY = PL.last;
    $('#planTicks').innerHTML = Array.from({ length: PL.last - PL.first + 1 }, (_, i) => `<span>${String(PL.first + i).slice(2)}</span>`).join('');
    $('#planY').oninput = e => { touch(); planPlay(false); K.planY = +e.target.value; planShow(); sendState(); };
    $('#planPlay').onclick = () => { touch(); planPlay(!planTimer); };
    $('#planMode').querySelectorAll('button').forEach(b => b.onclick = () => { touch(); K.planOnly = b.dataset.v === 'only'; $('#planMode').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); planShow(); sendState(); });
  }
  let arrStep = null;
  function arrTick() {                                       // the counted roads: widths on the kiosk map and the numbers in the panel, every 15 minutes of the clock
    if (!AR || !K.layers.arrive) return; const c = BUS.clock(K.busFast), st = AR.step(c); if (st === arrStep) return; arrStep = st;
    const now = AR.at(c), sum = now.reduce((t, x) => t + x.in, 0);
    map.getSource('arrive').setData({ type: 'FeatureCollection', features: now.map(({ g, in: v }, i) => ({ type: 'Feature', id: i, properties: { w: 2 + Math.sqrt(v) / 2.2 }, geometry: { type: 'LineString', coordinates: g.path.map(p => fromITM(...p)) } })) });
    const dn = { wk: 'weekday', sat: 'Saturday', sun: 'Sunday' }[c.day];
    $('#arrRows').innerHTML = now.map(({ g, in: v }) => `<div class="k-arr"><b>${esc(g.id)}</b><span>${esc(g.name.replace(g.id + ' ', ''))}<small>counted ${esc(g.where)}${g.scale === 1 ? ` · ${g.year === 2019 ? '2019 counts' : ''}` : ''}</small></span><em>${fmtN(Math.round(v / 10) * 10)}<small>an hour</small></em></div>`).join('')
      + `<div class="k-arr k-arrsum"><b></b><span>Arriving now, all three roads<small>${fmtN(AR.sumDay(c.day))} on a ${dn}; busiest hour ${(h => `${h}:00–${h + 1}:00`)(AR.byHour(c.day).indexOf(Math.max(...AR.byHour(c.day))))}</small></span><em>${fmtN(Math.round(sum / 10) * 10)}<small>an hour</small></em></div>`;
    screenSoon();
  }
  function busTick() {
    arrTick();
    if (K.layers.traffic) typTick();
    if (!K.layers.buses) return;
    const c = BUS.clock(K.busFast), at = BUS.at(c), cl = $('#busClock');
    map.getSource('bus').setData({ type: 'FeatureCollection', features: at.map(b => ({ type: 'Feature', properties: { col: BUS.routes[b.r].col }, geometry: { type: 'Point', coordinates: fromITM(b.E, b.N) } })) });
    if (cl) cl.textContent = `${BUS.hhmm(c.t)} · ${at.length} bus${at.length === 1 ? '' : 'es'} running · ${c.fast ? 'a weekday in 3 minutes' : BUS.dayName[c.day] + ' timetable'}`;
  }
  setInterval(busTick, 125);
  Object.entries(AF).filter(([, f]) => f.t === 'num').forEach(([k, f]) => $('#areaKey').add(new Option(f.l + (f.unit ? ' (' + f.unit + ')' : ''), k)));
  $('#areaKey').onchange = e => { touch(); K.areaKey = e.target.value; K.layers.areas = true; syncTiles(); showLayers(); sendState(); };

  // ---------------------------------------------------------------- tabs
  const TABS = ['water', 'ask', 'layers', 'about'].filter(x => open('tab-' + x));
  document.querySelectorAll('.k-tab').forEach(b => { if (!open('tab-' + b.dataset.tab)) b.remove(); });
  $('.k-tabs').style.gridTemplateColumns = `repeat(${Math.max(1, TABS.length)}, minmax(0, 1fr))`;
  function tab(t) {
    if (!TABS.includes(t)) t = TABS[0] || 'about';
    K.tab = t;
    document.querySelectorAll('.k-tab').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === t));
    ['water', 'ask', 'layers', 'about'].forEach(x => { $('#p' + x[0].toUpperCase() + x.slice(1)).hidden = x !== t; });
  }
  document.querySelectorAll('.k-tab').forEach(b => b.onclick = () => { touch(); tab(b.dataset.tab); if (b.dataset.tab === 'water' && !K.flood) water(true); });

  // ---------------------------------------------------------------- inspector
  const kv = rows => '<dl>' + rows.filter(r => r[1] != null && r[1] !== '—').map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') + '</dl>';
  function inspectB(i) {
    const p = D.B[i].properties, s = D.SA[p.sa];
    $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>${esc(p.fn || (p.u ? p.u[0].toUpperCase() + p.u.slice(1) : 'Building'))}</h3>
      <span class="k-dim">${esc(s?.ed_english || '')}${p.z ? ' · zone ' + esc(p.z) : ''}</span>
      ${kv([['Height', fmtField('h', p.h) + (p.h_est ? ' (est.)' : '')], ['Ground level', fmtField('gr', p.gr)], ['Sea reaches it at', p.fs != null ? fmtField('fs', p.fs) : 'not within 6 m'],
        ['Lough Gill reaches it at', p.fl != null && p.fl <= 12 ? fmtField('fl', p.fl) : 'not within 8 m'], ['Distance to water', fmtField('dw', p.dw)], ['Homes', fmtN(p.nr || 0)], ['Commercial units', fmtN(p.nc || 0)],
        ['Vacant homes', p.nvr ? fmtN(p.nvr) : null], ['Vacant commercial', p.nvc ? fmtN(p.nvc) : null]])}`;
    $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; };
  }
  function inspectP(i) {
    const a = PL.apps[i], [c, n] = AW.PLAN[a.k];
    $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>Planning ${esc(a.app)}</h3>
      <span class="k-dim"><i style="display:inline-block;width:10px;height:10px;background:${c};border-radius:2px"></i> ${esc(n)} · ${esc(a.type)} · decided ${a.y}${a.h ? ' · ' + fmtN(a.h) + ' home' + (a.h === 1 ? '' : 's') : ''}</span>
      <p class="k-small" style="margin:8px 0">${esc(a.d)}${a.d.length >= 220 ? '…' : ''}</p>
      ${a.pz != null && a.pz <= 50 ? `<p class="k-small" style="color:#8fe6b0">${a.pz === 0 ? 'Inside' : 'Within ' + a.pz + ' m of'} a European protected site (SAC or SPA).</p>` : ''}
      ${a.fz ? '<p class="k-small" style="color:#9ec9ff">Inside today\'s OPW 1-in-100-year flood zone.</p>' : a.fz1 ? '<p class="k-small" style="color:#9ec9ff">Inside the OPW 1-in-100-year sea flood zone with the sea 1 m higher (about 2100).</p>' : ''}
      <p class="k-small k-dim">Sligo County Council ePlanning record ${esc(a.app)}. Planning permission is not the same as a building started.</p>`;
    $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; };
  }
  function inspectN(ids) {
    $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>Protected nature site</h3>` + ids.map(i => { const st = NA.sites[i];
      return `<p style="margin:8px 0 2px"><i style="display:inline-block;width:10px;height:10px;background:${AW.NATURE[st.k][0]};border-radius:2px"></i> <b>${esc(st.name)}</b></p><span class="k-small k-dim">${esc(NA.kinds[st.k])} · site ${esc(st.code)} · ${fmtN(st.ha)} ha in all, ${fmtN(st.hain)} ha inside the model</span>`; }).join('') +
      `<p class="k-small k-dim" style="margin-top:8px">Boundaries from the National Parks and Wildlife Service. Development near an SAC or SPA must be screened for Appropriate Assessment.</p>`;
    $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; };
  }
  function inspectA(i) {
    const p = D.A[i].properties;
    $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>Census area ${esc(p.sa_pub2022)}</h3><span class="k-dim">${esc(p.ed_english || '')} · ${esc(p.dep_label || '')}</span>
      ${kv(['pop_total', 'households', 'pct_age_65_plus', 'pct_hh_no_car', 'pct_dwellings_vacant', 'pct_ber_e_to_g', 'pct_heat_oil', 'unemployment_rate'].map(k => [AF[k].l, fmtField('a.' + k, p[k])]))}`;
    $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; };
  }
  map.on('click', e => {
    touch();
    if (PL && K.layers.planning) { const q = map.queryRenderedFeatures(e.point, { layers: ['plan-fill', 'plan-pt'] })[0]; if (q) return inspectP(q.properties.i); }
    for (const u of Object.values(UT)) if (u.zones.length && K.layers[u.id]) { const q = map.queryRenderedFeatures(e.point, { layers: [u.id + '-zone'] })[0]; if (q) { const z = u.zones[q.properties.i]; $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>Water supply zone</h3><p style="margin:6px 0"><i style="display:inline-block;width:10px;height:10px;background:${AW.SUPPLY[z.src] || '#888'};border-radius:2px"></i> <b>${esc(z.name)}</b></p><span class="k-small k-dim">Supplied from ${esc(z.srcName)}. From the 2008 Sligo &amp; Environs water network model.</span>`; $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; }; return; } }
    if (NH && K.layers.niah) {
      const q = map.queryRenderedFeatures(e.point, { layers: ['niah', 'niah-pt'] })[0];
      if (q) { const o = NH.items[q.properties.i], dt = o.from ? (o.to && o.to !== o.from ? `${o.from}–${o.to}` : o.from) : '';
        $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>${esc(o.name)}</h3>
          <span class="k-dim"><i style="display:inline-block;width:10px;height:10px;background:${(AW.NIAH[o.rating] || AW.NIAH.Local)[0]};border-radius:2px"></i> ${esc(o.rating || '')} importance${dt ? ' · ' + esc(dt) : ''}${o.orig ? ' · built as ' + esc(o.orig) : ''}${o.use && o.use !== o.orig ? ', now ' + esc(o.use) : ''}</span>
          ${o.addr ? `<p class="k-small k-dim" style="margin:4px 0 0">${esc(o.addr)}</p>` : ''}<p class="k-small" style="margin:8px 0">${esc(o.desc)}${o.desc.length >= 240 ? '…' : ''}</p>
          ${o.fz ? '<p class="k-small" style="color:#9ec9ff">Inside today\'s OPW 1-in-100-year flood zone.</p>' : o.fz1 ? '<p class="k-small" style="color:#9ec9ff">Reached by a 1-in-100-year sea flood with the sea 1 m higher (about 2100).</p>' : ''}
          ${o.pz != null && o.pz <= 50 ? `<p class="k-small" style="color:#8fe6b0">${o.pz === 0 ? 'Inside' : 'Within ' + o.pz + ' m of'} a European protected site (SAC or SPA).</p>` : ''}
          <p class="k-small k-dim">NIAH ${esc(o.reg)}, National Inventory of Architectural Heritage (buildingsofireland.ie).</p>`;
        $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; }; return; }
    }
    if (PW && K.layers.power) {
      const qs = map.queryRenderedFeatures(e.point, { layers: ['power-s'] })[0];
      if (qs) { const st = PW.subs[qs.properties.i]; $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>${esc(st.name)}</h3><span class="k-dim">ESB Networks · ${esc(st.v || 'voltage not recorded')}</span><p class="k-small" style="margin-top:8px">${st.fz ? 'Inside today\'s OPW 1-in-100-year flood zone.' : st.fz1 ? 'Reached by a 1-in-100-year sea flood with the sea 1 m higher.' : 'Outside the OPW flood zones, today and with the sea 1 m higher.'}</p><p class="k-small k-dim">From OpenStreetMap.</p>`; $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; }; return; }
      const q = map.queryRenderedFeatures(e.point, { layers: ['power'] })[0];
      if (q) { const p = PW.pts[q.properties.i]; $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>${esc(PW.kinds[p.k])}</h3>${p.fz ? '<p class="k-small" style="color:#ff8a80">Inside today\'s OPW 1-in-100-year flood zone.</p>' : p.fz1 ? '<p class="k-small" style="color:#9ec9ff">Reached by a 1-in-100-year sea flood with the sea 1 m higher (about 2100).</p>' : (p.k === 'sub' || p.k === 'tx' || p.k === 'gen') ? '<p class="k-small k-dim">Outside the mapped flood zones.</p>' : ''}<p class="k-small k-dim">From OpenStreetMap and Tailte Éireann 1:1000 mapping.</p>`; $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; }; return; }
    }
    if (NW && K.layers.newhomes) { const q = map.queryRenderedFeatures(e.point, { layers: ['newhomes'] })[0];
      if (q) { const p = NW.places[q.properties.i], yrs = Object.entries(p.by).map(([y, c]) => `${y}: ${c}`).join(' · ');
        $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>${esc(p.name)}</h3><span class="k-dim"><i style="display:inline-block;width:10px;height:10px;background:${AW.newHomeCol(p.ym)};border-radius:2px"></i> ${fmtN(p.n)} home${p.n === 1 ? '' : 's'} sold new, ${p.y0 === p.y1 ? p.y0 : p.y0 + '–' + p.y1}</span>
          ${p.estates.length > 1 ? `<p class="k-small" style="margin:8px 0 0">Also recorded as: ${esc(p.estates.slice(1).join(', '))}</p>` : ''}<p class="k-small" style="margin:8px 0">${esc(yrs)}</p>
          ${p.approx ? `<p class="k-small" style="color:#ffd166">Not on the map yet: placed at ${esc(p.area)}, so the spot is approximate.</p>` : p.how === 'plan' ? '<p class="k-small k-dim">Placed at the planning permission that built it.</p>' : p.how === 'pin' ? '<p class="k-small k-dim">Too new for the maps: placed from a location checked locally.</p>' : ''}
          <p class="k-small k-dim">Property Price Register: sales described as new dwellings (sold with VAT). Homes built for the Council or housing bodies and never sold on the open market are not in it.</p>`;
        $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; }; return; } }
    if (RG && K.layers.land) {
      const qv = map.queryRenderedFeatures(e.point, { layers: ['vacant'] })[0];
      if (qv) { const v = RG.vacant[qv.properties.i];
        $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>Vacant site ${esc(v.ref)}</h3><span class="k-dim"><i style="display:inline-block;width:10px;height:10px;background:${AW.VACANT[0]};border-radius:2px"></i> ${esc(v.addr)} · ${fmtN(v.ha, 2)} ha</span>
          ${kv([['On the register since', new Date(v.date).toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric' })], ['Market valuation (register)', '€' + fmtN(v.value)]])}
          ${v.fz ? '<p class="k-small" style="color:#9ec9ff">Partly inside today\'s OPW 1-in-100-year flood zone.</p>' : v.fz1 ? '<p class="k-small" style="color:#9ec9ff">Partly reached by a 1-in-100-year sea flood with the sea 1 m higher (about 2100).</p>' : ''}
          <p class="k-small k-dim">Sligo County Council Vacant Sites Register (Urban Regeneration and Housing Act 2015), updated October 2024. Outline traced from the Council's site map.</p>`;
        $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; }; return; }
      const qz = map.queryRenderedFeatures(e.point, { layers: ['rzlt'] })[0];
      if (qz) { const p = RG.rzlt[qz.properties.i];
        $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>Zoned land for housing</h3><span class="k-dim"><i style="display:inline-block;width:10px;height:10px;background:${AW.RZLT[p.k][0]};border-radius:2px"></i> ${esc(AW.RZLT[p.k][1])} · ${fmtN(p.ha, 2)} ha</span>
          <p class="k-small" style="margin:8px 0">${esc(p.zd || '')}</p>
          ${p.fz ? '<p class="k-small" style="color:#9ec9ff">Partly inside today\'s OPW 1-in-100-year flood zone.</p>' : p.fz1 ? '<p class="k-small" style="color:#9ec9ff">Partly reached by a 1-in-100-year sea flood with the sea 1 m higher (about 2100).</p>' : ''}
          <p class="k-small k-dim">Residential Zoned Land Tax final map 2026, parcel ${esc(p.id)} (Department of Housing open data, CC BY 4.0): land zoned and serviced for housing, in scope of the tax unless exempt.</p>`;
        $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; }; return; }
    }
    if (SH && K.layers.shore) { const q = map.queryRenderedFeatures(e.point, { layers: ['shore'] })[0];
      if (q) { const p = SH.periods[q.properties.i], W = { pre1837: 'On the 1837 survey a wall already ran out across the foreshore; inside it the surveyors drew the older shore and named it the Enclosed Water Mark.', '1837_1910': 'By the 1910 survey the railway ran out on this causeway to the Deepwater Berths Quay. The Upper Flat behind it was still mud at high tide.', after_1910: 'Mud at high tide on the 1910 and 1940 surveys. Filled from about 1958 by the Harbour Commissioners, then as the Council landfill from 1977 to 1994.' }[p.k];
        $('#insp').innerHTML = `<button type="button" class="x" aria-label="Close">×</button><h3>Land won from the sea</h3><span class="k-dim"><i style="display:inline-block;width:10px;height:10px;background:${AW.SHORE[p.k][0]};border-radius:2px"></i> ${esc(AW.SHORE[p.k][1])} · ${fmtN(p.ha, 1)} ha</span>
          <p class="k-small" style="margin:8px 0">${esc(W)}</p><p class="k-small" style="color:#9ec9ff">In the OPW 1-in-100-year sea flood zone: ${p.flood['0']}% of it today, ${p.flood['1']}% with the sea 1 m higher. ${p.nb['0']} of its ${p.n} buildings are reached today.</p>
          <p class="k-small k-dim">Traced from the Ordnance Survey 1837 and 1910 sheets (about ±15 m) and Tailte Éireann's 2023 high-water mark.</p>`;
        $('#insp').hidden = false; $('#insp .x').onclick = () => { $('#insp').hidden = true; }; return; } }
    if (NA && K.layers.nature) { const q = map.queryRenderedFeatures(e.point, { layers: ['nature-sac', 'nature-spa', 'nature-nha'] }); if (q.length) return inspectN([...new Set(q.map(x => x.properties.i))]); }
    const f = map.queryRenderedFeatures(e.point, { layers: ['b'] })[0]; if (f) return inspectB(f.id);
    const a = map.queryRenderedFeatures(e.point, { layers: ['area-fill', 'a-sel'] })[0]; if (a) return inspectA(a.id);
    $('#insp').hidden = true;
  });

  // ---------------------------------------------------------------- the projector
  function sendState() {
    touched = true; screenSoon(); if (PJ && PH.i >= 0) phDraw();
    P.send({ t: 'kiosk', s: { flood: K.flood ? { src: K.src, level: K.level, rp: K.rp, fut: K.fut } : null, sel: { tgt: litA.size ? 'a' : 'b', ids: litA.size ? [...litA] : [...litB] }, plan: litP, layers: K.layers, relief: RL, areaKey: K.areaKey, busFast: K.busFast, planY: K.planY, planOnly: K.planOnly, tide: K.layers.tide ? tideLite() : null, storm: stormLite(), photo: phLite(), key: KP && K.layers.key ? { cats: [...keyOn], wet: K.flood ? KP.places.map((p, i) => keyWet(p) ? i : -1).filter(i => i >= 0) : [] } : null } });
  }
  function onMsg(m) {
    if (m.t === 'hello' && m.who === 'out') { outs.add(m.i || 0); link(); sendState(); }
    if (m.t === 'bye' && m.who === 'out') { outs.delete(m.i || 0); link(); }
    if (m.t === 'want-kiosk') sendState();
    if (m.t === 'hello' && m.who === 'screen') { const n = screens.size; screens.add(m.id); if (screens.size !== n) link(); screenSend(true); }
    if (m.t === 'bye' && m.who === 'screen') { screens.delete(m.id); link(); }
  }
  function link() {
    const n = nProj(), have = [...outs].filter(i => i < n).length, el = $('#projLink');
    el.textContent = n === 1 ? (have ? 'Projector: connected' : 'Projector: not connected') : `Projectors: ${have} of 2 connected`; el.dataset.on = have === n ? '1' : '0';
    const sc = $('#screenLink'); if (sc) { sc.textContent = screens.size ? 'Story screen: connected' : 'Story screen: not open'; sc.dataset.on = screens.size ? '1' : '0'; }
    $('#staffStatus').textContent = (screens.size ? 'The story screen is open. ' : 'The story screen is not open. ') + (have === n ? (n === 1 ? 'The projector window is open and following the kiosk.' : 'Both projector windows are open and following the kiosk.')
      : n === 1 ? 'No projector window is open in this browser. Open it, drag it to the projector and press F.'
      : `${have} of 2 projector windows are open. Open them, drag each to its projector and press F in each.`);
  }
  P.send({ t: 'ping' }); P.send({ t: 'screen-ping' });

  // ---------------------------------------------------------------- staff exit and idle reset
  let holdT = 0, pin = '';
  const lock = $('#lock'), PINLEN = String(cfg.staffPin || '1234').length;
  const unhold = () => { clearTimeout(holdT); lock.classList.remove('holding'); };
  lock.addEventListener('pointerdown', e => { e.preventDefault(); if (typeof storyStop === 'function' && story.on) { clearInterval(story.t); story.on = false; $('#story').hidden = true; $('#k').classList.remove('story-on'); } lock.classList.add('holding'); holdT = setTimeout(() => { unhold(); pin = ''; showPin(); $('#pinModal').hidden = false; }, 3000); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(t => lock.addEventListener(t, unhold));
  function showPin(bad) { $('#pinShow').textContent = '•'.repeat(pin.length) + '·'.repeat(Math.max(0, PINLEN - pin.length)); $('#pinShow').classList.toggle('bad', !!bad); }
  $('#pinPad').innerHTML = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Back'].map(k => `<button type="button" data-k="${k}"${k.length > 1 ? ' style="font-size:16px"' : ''}>${k}</button>`).join('');
  $('#pinPad').querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
    const k = b.dataset.k; if (k === 'Clear') pin = ''; else if (k === 'Back') pin = pin.slice(0, -1); else if (pin.length < PINLEN) pin += k;
    showPin();
    if (pin.length === PINLEN) { if (pin === String(cfg.staffPin)) { $('#pinModal').hidden = true; $('#staffModal').hidden = false; P.send({ t: 'ping' }); link(); } else { pin = ''; showPin(true); } }
  });
  $('#pinCancel').onclick = () => { $('#pinModal').hidden = true; };
  $('#staffBack').onclick = () => { $('#staffModal').hidden = true; };
  $('#openProj').onclick = () => { if (!outs.has(0)) window.open('project.html?out', 'aiarg-projector', 'popup,width=1280,height=800'); if (nProj() === 2 && !outs.has(1)) window.open('project.html?out=2', 'aiarg-projector-2', 'popup,left=80,top=80,width=1280,height=800'); };
  const ttReset = () => { ttErr = ''; ttB = -1; if (map.getLayer('traffic')) map.removeLayer('traffic'); if (map.getSource('traffic')) map.removeSource('traffic'); showLayers(); };
  $('#ttTest').onclick = async () => { $('#ttState').textContent = 'Asking TomTom…'; const r = await TT.test(); $('#ttState').textContent = r.msg; if (r.ok) { ttReset(); P.send({ t: 'tt-key' }); } };
  $('#ttSave').onclick = () => { TT.setKey($('#ttKey').value); $('#ttKey').value = ''; ttErr = ''; ttB = -1; if (map.getSource('traffic')) { map.removeLayer('traffic'); map.removeSource('traffic'); } P.send({ t: 'tt-key' }); showLayers(); $('#ttState').textContent = TT.key() ? 'Key saved in this browser.' : 'Key removed.'; };
  $('#openScreen').onclick = () => { if (!screens.size) window.open('screen.html', 'aiarg-screen', 'popup,left=120,top=120,width=1280,height=720'); };
  $('#goCal').onclick = () => window.open('project.html', 'aiarg-projection');
  $('#full').onclick = () => document.documentElement.requestFullscreen?.().catch(() => { });
  $('#resetNow').onclick = () => { $('#staffModal').hidden = true; reset(); };
  function touch() { lastTouch = Date.now(); }
  ['pointerdown', 'keydown', 'wheel'].forEach(t => addEventListener(t, touch, { passive: true }));
  function reset() {
    phClose(false);
    K = DEF(); lastLayer = null; lastQ = null; touched = false; $('#insp').hidden = true; $('#pinModal').hidden = true;
    document.querySelectorAll('.k-preset').forEach(b => b.setAttribute('aria-pressed', 'false'));
    $('#result').innerHTML = '<span class="k-dim">Pick a question. The answer lights up on the model.</span>';
    $('#areaKey').value = K.areaKey; syncTiles(); tab('water'); water(WATER_ON()); homeView();
  }
  setInterval(() => {
    const idle = Date.now() - lastTouch;
    // lastTouch moves only on a real touch, so the story's own changes never count as someone using the kiosk
    const staffOpen = !$('#staffModal').hidden || !$('#pinModal').hidden;
    if (cfg.story !== false && open('story') && STEPS.length) { if (!story.on && !staffOpen && idle > (+cfg.storyAfterSeconds || 40) * 1000) storyStart(); }
    else if (touched && !staffOpen && idle > (+cfg.idleSeconds || 180) * 1000) reset();
  }, 5000);

  // ---------------------------------------------------------------- attract loop: a short story while nobody is using the kiosk
  // Each step sets the water and one layer, and writes a caption from the data itself. A touch anywhere stops it.
  const story = { on: false, i: 0, t: 0 };
  const STEP_MS = (+cfg.storyStepSeconds || 9) * 1000;
  function only(ids) { Object.keys(K.layers).forEach(k => { K.layers[k] = BASE.has(k); }); ids.forEach(id => { if (id in K.layers || LAYERS.some(l => l.id === id)) K.layers[id] = true; }); syncTiles(); }
  function seaAt(level, rp, ids = []) { only(ids); K.src = 'coast'; K.level = level; K.rp = rp; water(true); const r = waterReached(); return summary(D, r); }
  function noWater(ids) { only(ids); water(false); showLayers(); sendState(); }
  const listNames = (a, n) => a.length <= n ? a.join(' and ').replace(/ and (?=.* and )/g, ', ') : a.slice(0, n).join(', ') + ' and others';
  const STEPS = [
    open('layer-tide') && (() => { if (!TD.ok) return null; only(['tide']); water(false); showLayers(); sendState();
      return ['The sea right now', AW.tide.words(TD) + ` Next: a storm tide ${fmtN(TD.storm - TD.v, 1)} m higher than this.`]; }),
    open('src-coast') && (() => { const s = seaAt(0, 100); return ['Today', `A storm tide that comes once a century already reaches ${fmtN(s.count)} buildings in Sligo, along the quays and the river.`]; }),
    open('src-coast') && (() => { const s = seaAt(0.5, 100); return ['About 2100: the sea 0.5 m higher', `The same storm then reaches ${fmtN(s.count)} buildings.`]; }),
    open('src-coast') && (() => { const s = seaAt(1, 100); return ['About 2100: the sea 1 m higher', `${fmtN(s.count)} buildings and ${fmtN(s.homes)} homes are in the flood zone.`]; }),
    open('src-coast') && (() => { const s = seaAt(2, 2); return ['The sea 2 m higher', `Then a storm tide expected every other winter reaches ${fmtN(s.count)} buildings.`]; }),
    SH && open('src-coast') && open('layer-shore') && (() => { seaAt(0, 100, ['shore']); const P = k => SH.periods.find(p => p.k === k) || { ha: 0, flood: {} }, tot = SH.periods.reduce((t, p) => t + p.ha, 0);
      return ['The docks were the sea', `About ${fmtN(tot)} ha of the docks was mudflat at high tide. The oldest part, behind the Ballast Wall, is the lowest: ${P('pre1837').flood['0']}% of it is in today's 1-in-100-year flood zone, ${P('pre1837').flood['1']}% with the sea 1 m higher.`]; }),
    NH && open('src-coast') && open('layer-niah') && (() => { seaAt(1, 100, ['niah']); const hit = NH.items.filter(o => o.fz1), nat = [...new Set(hit.filter(o => o.rating === 'National').map(o => o.name))];
      return ['Heritage in the water\'s way', `${fmtN(hit.length)} buildings in the National Inventory of Architectural Heritage stand in that flood zone${nat.length ? ', among them ' + listNames(nat, 3) : ''}.`]; }),
    PW && open('src-coast') && open('layer-power') && (() => { seaAt(0, 100, ['power']); const n = PW.pts.filter(p => (p.k === 'sub' || p.k === 'tx') && p.fz).length;
      return ['When the water reaches the wires', `${fmtN(n)} local substations and transformers are already inside today's flood zone. When one floods, the power cut reaches well beyond the water.`]; }),
    NA && open('layer-nature') && (() => { noWater(['nature']); const n = D.B.filter(b => b.properties.pz != null && b.properties.pz <= 50).length;
      return ['The river is protected too', `The Garavogue is part of Lough Gill Special Area of Conservation. ${fmtN(n)} buildings stand within 50 m of a protected site.`]; }),
    PL && open('layer-planning') && (() => { K.planY = PL.last; K.planOnly = false; $('#planY').value = PL.last; noWater(['planning']); const g = PL.shown(PL.last, false), fz = g.filter(a => a.fz);
      return ['Sligo keeps building', `Since 2017, ${fmtN(g.length)} planning permissions for about ${fmtN(g.reduce((t, a) => t + a.h, 0))} new homes. ${fmtN(fz.length)} of the sites are in today's flood zones.`]; }),
    KP && open('layer-key') && open('src-coast') && (() => { Object.assign(K, { src: 'coast', level: 1, rp: 100 }); only(['key']); water(true);
      const wet = KP.places.filter(p => keyOn.has(p.cat) && keyWet(p)), n = wet.filter(p => ['hospital', 'school', 'college', 'care', 'emergency', 'civic'].includes(p.cat)).map(p => p.name).slice(0, 3);
      return ['Where help is', `With the sea 1 m higher, a once-a-century storm reaches ${wet.length} of the town's key buildings${n.length ? ', among them ' + n.join(', ') : ''}.`]; }),
    AR && open('layer-arrive') && (() => { noWater(['arrive']); const wk = AR.byHour('wk'), pk = wk.indexOf(Math.max(...wk));
      return ['Arriving by road', `On a weekday about ${fmtN(Math.round(AR.sumDay('wk') / 100) * 100)} vehicles drive into Sligo on the N4, N15 and N16, ${fmtN(Math.round(wk[pk] / 10) * 10)} of them between ${pk}:00 and ${pk + 1}:00. The N4 alone brings ${fmtN(Math.round(AR.gates[0].daily.wk.in / 100) * 100)}.`]; }),
    EIE && open('layer-traffic') && (() => { noWater(['traffic']); const c = eie('AUTOMOBILE');
      return ['How Sligo moves', `In ${EIE.latest}, ${fmtN(eiePct('AUTOMOBILE'), 0)} in every 100 trips in, into and out of County Sligo were by car and ${fmtN(eiePct('ON FOOT'), 0)} on foot; bike, bus and train together made ${fmtN(eiePct('CYCLING') + eiePct('BUS') + eiePct('RAIL'), 0)}. Cars put out about ${fmtN(Math.round(c.gpc_co2 / 1000))},000 tonnes of CO2e counted to the county: part of what is raising the sea.`]; }),
    () => { only([]); Object.assign(K, { src: SRC0[0], ...SRC0[1] }); water(WATER_ON()); return ['As Water Arrives', 'Touch the screen to raise the water yourself, and ask the town your own questions.']; }
  ].filter(Boolean);
  function storyShow() {
    let r = STEPS[story.i](); for (let n = 0; !r && n < STEPS.length; n++) { story.i = (story.i + 1) % STEPS.length; r = STEPS[story.i](); }
    const [h, t] = r; tab('water'); homeView();
    $('#storyH').textContent = h; $('#storyT').textContent = t; story.h = h; story.text = t; screenSoon();
    $('#storyDots').innerHTML = STEPS.map((_, j) => `<i${j === story.i ? ' class="on"' : ''}></i>`).join('');
    $('#story').classList.remove('fade'); void $('#story').offsetWidth; $('#story').classList.add('fade');
  }
  function storyStart() {
    if (story.on) return; story.on = true; story.i = 0; $('#story').hidden = false; $('#k').classList.add('story-on'); $('#insp').hidden = true;
    storyShow(); story.t = setInterval(() => { story.i = (story.i + 1) % STEPS.length; storyShow(); }, STEP_MS);
  }
  function storyStop() {
    if (!story.on) return; story.on = false; clearInterval(story.t); $('#story').hidden = true; $('#k').classList.remove('story-on');
    K = DEF(); lastLayer = null; lastQ = null; syncTiles(); tab('water'); water(WATER_ON()); touched = true; touch();
  }
  $('#story').addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); storyStop(); });
  $('#staffStory').onclick = () => { $('#staffModal').hidden = true; storyStart(); };

  // ---------------------------------------------------------------- staff panel: sections on this kiosk (overrides access.json in this browser)
  function accList() {
    const box = $('#accList'); if (!box) return;
    const items = ACC.items(); if (!items.length) { box.innerHTML = '<p class="k-small">No access.json found, so everything is on.</p>'; return; }
    const pub = it => !!(it.on || (it.from && ACC.today >= it.from)), groups = [];
    items.forEach(it => { let g = groups.find(x => x.n === it.group); if (!g) groups.push(g = { n: it.group, items: [] }); g.items.push(it); });
    box.innerHTML = groups.map(g => `<div class="k-accg"><span class="k-lab">${esc(g.n)}</span>${g.items.map(it => {
      const mine = it.id in ACC.local ? !!ACC.local[it.id] : pub(it), par = it.parent && !ACC.open(it.parent);
      return `<label class="k-accrow${par ? ' k-accpar' : ''}"><input type="checkbox" data-id="${esc(it.id)}"${mine ? ' checked' : ''}><span>${esc(it.label)}</span>${it.id in ACC.local && ACC.local[it.id] !== pub(it) ? '<em>changed here</em>' : ''}${par ? '<em>hidden with its tab</em>' : ''}</label>`; }).join('')}</div>`).join('');
  }
  $('#accSave').onclick = () => {
    const pub = Object.fromEntries(ACC.items().map(it => [it.id, !!(it.on || (it.from && ACC.today >= it.from))])), o = {};
    document.querySelectorAll('#accList input[data-id]').forEach(c => { if (c.checked !== pub[c.dataset.id]) o[c.dataset.id] = c.checked; });
    ACC.setLocal(o); location.reload();
  };
  $('#accClear').onclick = () => { ACC.setLocal({}); location.reload(); };
  $('#accBox').addEventListener('toggle', accList);

  // ---------------------------------------------------------------- the story screen: a large monitor beside the model (screen.html)
  // It shows in words, numbers and pictures what the model is showing. The kiosk works out everything; the screen only draws it.
  const IMG = cfg.screenImages || {};
  const nOn = () => LAYERS.filter(l => K.layers[l.id] && !BASE.has(l.id)).map(l => l.id);
  const st = (v, l, hot) => [typeof v === 'number' ? fmtN(v) : v, l, !!hot];
  const cap = t => t ? t[0].toUpperCase() + t.slice(1) : t;
  const levelLabel = v => K.src === 'opw' ? OPWNAME[v] : K.src === 'coast' ? (v ? '+' + fmtN(v, 1) + ' m' : 'Today') : fmtN(v, 1) + ' m';
  function floodChart() {
    const lv = levels(); if (lv.length < 2) return null;
    return { title: K.src === 'coast' ? `Buildings in the 1-in-${K.rp}-year sea flood zone as the sea rises` : K.src === 'opw' ? `Buildings in the river flood zone, ${FUTNAME[K.fut]}` : `Buildings the ${K.src === 'sea' ? 'sea' : 'lake'} reaches, by water level (m OD)`,
      bars: lv.map(v => [levelLabel(v), waterReached(v).ids.length, v === K.level]) };
  }
  function floodInfo() {
    const r = waterReached(), s = summary(D, r), f = FJ.features.find(x => isMine(x.properties)), z = K.src === 'opw' || K.src === 'coast';
    const RP = { 2: 'A storm tide every other year', 20: 'A 1-in-20-year storm tide', 100: 'A once-a-century storm tide' };
    const h = K.src === 'coast' ? RP[K.rp] + (K.level ? `, with the sea ${fmtN(K.level, 1)} m higher` : ', today')
      : K.src === 'opw' ? `The river in flood: ${OPWNAME[K.level]}${K.fut === 'now' ? '' : ', ' + FUTNAME[K.fut]}` : `${K.src === 'sea' ? 'The sea' : 'Lough Gill'} at ${fmtN(K.level, 1)} m OD`;
    return { h, water: K.src === 'opw' || K.src === 'coast' ? floodName() : null, text: floodText(), chart: floodChart(),
      stats: [st(s.count, z ? 'buildings in the flood zone' : 'buildings the water reaches', 1), st(s.homes, 'homes in them'), st(s.commercial, 'commercial units'), f ? st(fmtN(f.properties.ha) + ' ha', z ? 'in the flood zone, inside the circle' : 'under water, inside the circle') : null].filter(Boolean) };
  }
  const ABOUT = {
    areas: () => ({ h: 'Census areas', text: `Each patch is a census small area from Census 2022, usually about 80 to 120 homes, coloured by: ${$('#areaKey').selectedOptions[0]?.textContent || 'the indicator chosen'}. Comparing them with the water shows who lives where the water arrives.` }),
    zoning: () => ({ h: 'Zoning', text: 'The development plan gives every piece of land a use: town centre, homes, open space, industry. Zoning decides where Sligo can grow, and so whether new building goes into the water\'s way or away from it.' }),
    mon: () => ({ h: 'Recorded monuments', text: 'Sites in the Record of Monuments and Places, protected under the National Monuments Acts. The oldest parts of the town grew at the river crossing, which is also where the water comes first.' }),
    scheme: () => ({ h: 'A new river crossing', text: 'The proposed Garavogue road and bridge, drawn from the council\'s 2018 design. A new crossing changes how people move through the town, and it is built where the river meets the tide.' }),
    relief: () => ({ h: 'The shape of the land', text: 'Shaded relief from the lidar terrain. The town climbs away from the river on every side; the low land along the river, the quays and the bay is where the water goes first.' }),
    grid: () => ({ h: 'How the model is made', text: `The model is ${fmtN(MJ.tiles.length)} 3D-printed tiles at 1:2500, a circle reaching one Irish mile (about 2 km) from Lady Erin. Buildings are printed at their measured height, or an estimate where none was measured.` }),
    opw: () => ({ h: 'Where the river floods', text: 'The OPW\'s flood maps for the Garavogue (floodinfo.ie): the land with a 10%, 5% and 1% chance of flooding from the river in any one year. Indicative only; see floodinfo.ie for the official maps.' }),
    buses: () => ({ h: 'The town buses', text: `Sligo's town routes ${BUS.routes.map(r => r.id).join(', ').replace(/, (?=[^,]*$)/, ' and ')}, each dot a bus where the timetable puts it. ${K.busFast ? 'A whole day runs in three minutes.' : 'They move in real time.'} Bus routes run along the quays and across the bridges, so a flood stops more than the streets it covers.${EIE && eie('BUS') ? ` Google's estimate: ${mil(eie('BUS').trips)} bus trips in, into and out of County Sligo in ${EIE.latest}, ${pctTxt(eiePct('BUS'))} of all trips.` : ''}`,
      ...(EIE && eie('BUS') ? { stats: [st(mil(eie('BUS').trips), `bus trips in ${EIE.latest}`, 1), st(pctTxt(eiePct('BUS')), 'of all trips'), st(mil(eie('AUTOMOBILE').trips), 'car trips'), st(fmtN(eie('BUS').gpc_co2) + ' t', 'CO2e from buses, counted to the county')], chart: eieModeChart() } : {}) }),
    traffic: () => ({ h: 'Traffic', text: live() && !K.busFast ? 'Live traffic from TomTom, updated every 5 minutes: green flows freely, red is slow. Most traffic crossing the town uses a few bridges and the quays, close to the water.' : 'Typical traffic on the main roads for this time of day: green flows freely, red is slow. Most traffic crossing the town uses a few bridges and the quays, close to the water.' + (EIE ? ` Google estimates ${mil(eie('AUTOMOBILE').trips)} car trips in, into and out of County Sligo in ${EIE.latest}: ${pctTxt(eiePct('AUTOMOBILE'))} of all trips.` : ''),
      ...(EIE ? { stats: [st(mil(eie('AUTOMOBILE').trips), `car trips in ${EIE.latest}`, 1), st(mil(eie('AUTOMOBILE', 'INBOUND').trips), 'of them coming into the county from outside'), st(pctTxt(eiePct('AUTOMOBILE')), 'of all trips are by car'), st(fmtN(Math.round(eie('AUTOMOBILE').gpc_co2 / 100) * 100) + ' t', 'CO2e from cars, counted to the county')], chart: eieCarChart() } : {}) }),
    planning: () => { const g = PL.shown(K.planY, K.planOnly), by = {}; PL.shown(PL.last, false).forEach(a => { const y = Math.max(a.y, PL.first); by[y] = (by[y] || 0) + a.h; });
      const ys = []; for (let y = PL.first; y <= PL.last; y++) ys.push([String(y), by[y] || 0, y === K.planY]);
      return { h: K.planOnly ? `Planning permissions in ${K.planY}` : `Planning permissions, 2017 to ${K.planY}`, text: 'Planning permissions granted by Sligo County Council, coloured by what they are for. A permission is not a building started, but it shows where the town means to grow, and how much of that is near the water.',
        stats: [st(g.length, 'permissions', 1), st(g.reduce((t, a) => t + a.h, 0), 'new homes permitted'), st(g.filter(a => a.fz).length, 'sites in today\'s flood zones')], chart: { title: 'New homes permitted each year', bars: ys } }; },
    newhomes: () => { const tot = NW.places.reduce((s, p) => s + p.n, 0), ys = Object.entries(NW.town_new), r5 = ys.filter(([y]) => +y >= NW.years[1] - 2).reduce((s, [, c]) => s + c, 0), big = NW.places[0];
      return { h: 'New homes sold', text: `Every home sold new in the circle since 2010, from the Property Price Register (new homes are sold with VAT, so the register marks them). After the crash almost nothing new was sold; since 2021 estates on the edge of town, ${NW.places.slice(0, 3).map(p => p.name).join(', ')}, have brought the most in years.`,
        stats: [st(tot, 'homes sold new in the circle since 2010', 1), st(r5, `of them since ${NW.years[1] - 2}`), st(big.n, `at ${big.name}, the largest`), st(ys.filter(([y]) => +y <= 2020).reduce((s, [, c]) => s + c, 0), 'in the eleven years 2010–2020')],
        chart: { title: 'Homes sold new in the circle, each year', bars: ys.map(([y, c]) => [y, c, false]) } }; },
    land: () => { const vh = RG.vacant.reduce((t, v) => t + v.ha, 0), ha = k => RG.rzlt.filter(p => p.k === k).reduce((t, p) => t + p.ha, 0), all = RG.rzlt.reduce((t, p) => t + p.ha, 0);
      return { h: 'Land waiting to be built on', text: `Red: the ${RG.vacant.length} sites on Sligo County Council's Vacant Sites Register, land zoned for housing or regeneration that has lain idle. Coloured: the land the Residential Zoned Land Tax map counts as zoned and serviced for housing in 2026. Some of it lies where the water arrives.`,
        stats: [st(RG.vacant.length, `vacant sites, ${fmtN(vh, 1)} ha`, 1), st(fmtN(all) + ' ha', 'zoned for housing (RZLT 2026)'), st(fmtN(ha('new'), 1) + ' ha', 'of it new residential land'), st(RG.rzlt.filter(p => p.fz1).length, 'zoned parcels in the +1 m sea flood zone')],
        chart: { title: 'Zoned land for housing, hectares', bars: Object.entries(AW.RZLT).map(([k, [, n]]) => [n.replace(' land', '').replace('Existing residential and infill', 'Infill').replace('Mixed-use and neighbourhood centre', 'Mixed use'), Math.round(ha(k) * 10) / 10, false]) } }; },
    shore: () => { const tot = SH.periods.reduce((t, p) => t + p.ha, 0), lab = { pre1837: 'Before 1837', '1837_1910': '1837–1910', after_1910: 'After 1940' };
      return { h: 'Where the docks came from', text: `About ${fmtN(tot)} ha of the docks was sea or mudflat at high tide. A wall came first, before 1837, then a railway causeway to the Deepwater Berths by 1910. The Upper Flat behind it was filled from about 1958, much of it as the town's landfill. Dashed: the 1837 shore; red: 1910; blue: today.`,
        stats: SH.periods.map(p => st(fmtN(p.ha, 1) + ' ha', `${lab[p.k].toLowerCase()}; ${p.flood['0']}% in the flood zone today`, p.k === 'pre1837')).concat([st(SH.periods.reduce((t, p) => t + p.n, 0), 'buildings on reclaimed land')]),
        chart: { title: 'Hectares won from the sea, by period', bars: SH.periods.map(p => [lab[p.k], p.ha, false]) } }; },
    nature: () => ({ h: 'Protected nature', text: `The Garavogue joins two places protected by European law: ${[...new Set(NA.sites.filter(x => x.k === 'sac').map(x => x.name))].join(' and ')}. Sea and river rising change these habitats too: salt marsh and mudflats need room to move inland.`,
      stats: [st(D.B.filter(b => b.properties.pz != null && b.properties.pz <= 50).length, 'buildings within 50 m of a protected site', 1), ...NA.sites.filter(x => x.k !== 'pnha').map(x => st(fmtN(x.hain) + ' ha', `${AW.NATURE[x.k][1]}: ${x.name}`))].slice(0, 4) }),
    key: () => { const vis = KP.places.filter(p => keyOn.has(p.cat)), wet = vis.filter(keyWet), grp = c => vis.filter(p => p.cat === c);
      const named = wet.filter(p => ['hospital', 'emergency', 'school', 'care', 'college'].includes(p.cat)).map(p => p.name).slice(0, 4);
      return { h: 'Key buildings', text: K.flood ? `${floodName()}: ${wet.length ? `the water reaches ${wet.length} of these places${named.length ? ', including ' + named.join(', ') : ''}.` : 'none of these places is reached.'} When a town floods, these are the buildings it needs most, and the people in them may be the least able to leave.` : `The schools, hospitals, care homes, emergency services and civic buildings inside the circle, from OpenStreetMap. Raise the water to see which it reaches.`,
        stats: [st(grp('school').length + grp('college').length + grp('childcare').length, 'schools, colleges and childcare', 1), st(grp('hospital').length + grp('health').length, 'hospitals, GPs and clinics'), st(grp('care').length, 'nursing homes and care services'), st(K.flood ? wet.length : grp('emergency').length, K.flood ? 'reached by this water' : 'Garda and fire stations')].filter(x => x),
        chart: { title: K.flood ? 'Key buildings reached by this water, by type' : 'Key buildings in the circle, by type', bars: Object.keys(KP.cats).filter(c => keyOn.has(c)).map(c => [KP.cats[c].n, K.flood ? grp(c).filter(keyWet).length : grp(c).length, false]) } }; },
    niah: () => { const c = r => NH.items.filter(o => o.rating === r).length;
      return { h: 'Architectural heritage', text: 'Buildings in the National Inventory of Architectural Heritage, coloured by how important they are: national, regional or local. Much of Sligo\'s 18th- and 19th-century town stands along the river and the quays.',
        stats: [st(NH.items.length, 'buildings in the inventory'), st(c('National'), 'of national importance'), st(NH.items.filter(o => o.fz).length, 'in today\'s 1-in-100-year flood zones', 1), st(NH.items.filter(o => o.fz1).length, 'with the sea 1 m higher', 1)] }; },
    power: () => { const sub = PW.pts.filter(p => p.k === 'sub' || p.k === 'tx');
      return { h: 'Electricity', text: 'Lines, substations and transformers from OpenStreetMap and Tailte Éireann mapping. A flooded substation cuts the power to streets well beyond the water, including to pumps, phones and lifts.',
        stats: [st(sub.length, 'substations and transformers'), st(sub.filter(p => p.fz).length, 'in today\'s 1-in-100-year flood zone', 1), st(sub.filter(p => p.fz1).length, 'with the sea 1 m higher', 1)] }; },
    arrive: () => { const c = BUS.clock(K.busFast), now = AR.at(c), sum = now.reduce((t, x) => t + x.in, 0), wk = AR.byHour('wk'), pk = wk.indexOf(Math.max(...wk)), n4 = AR.gates[0];
      return { h: 'Arriving by road', text: `Traffic counted by Transport Infrastructure Ireland on the three national roads into Sligo. On a weekday about ${fmtN(Math.round(AR.sumDay('wk') / 100) * 100)} vehicles drive in on them, most between ${pk}:00 and ${pk + 1}:00. The N4 carries the most: traffic from Dublin, the N17 and the N59 joins it before the town, and it has grown from ${fmtN(n4.aadt[0][1])} vehicles a day in ${n4.aadt[0][0]} to ${fmtN(n4.aadt[n4.aadt.length - 1][1])} in ${n4.aadt[n4.aadt.length - 1][0]}, in and out.`,
        stats: [st(fmtN(Math.round(sum / 10) * 10), `arriving an hour ${K.busFast ? 'at ' + BUS.hhmm(c.t) : 'now'}`, 1), ...now.map(({ g }) => st(fmtN(Math.round(g.daily.wk.in / 100) * 100), `in on the ${g.id} on a weekday`))],
        chart: { title: 'Vehicles arriving each hour on a weekday, N4, N15 and N16 together (TII)', bars: wk.map((v, h) => [String(h), Math.round(v), h === now[0].hour && c.day === 'wk']) } }; },
    tide: () => !TD.ok ? { h: 'The sea now', text: 'The live tide from Rosses Point cannot be reached at the moment.' } : { h: 'The sea now',
      text: AW.tide.words(TD) + ` Every level on this model is measured from the same datum, so the gap to a storm is real: a once-a-century storm tide today stands at about ${fmtN(TD.storm, 1)} m, ${fmtN(TD.storm - TD.v, 1)} m above the sea now.`,
      stats: [st(fmtN(TD.v, 2) + ' m', `OD at Rosses Point, ${TD.src === 'observed' ? 'measured' : 'predicted'} at ${AW.tide.hm(TD.t)}`, 1), ...TD.next.slice(0, 2).map(x => st(fmtN(x.v, 2) + ' m', `${x.k} tide at ${AW.tide.hm(x.t)}`)),
        TD.surge != null ? st((TD.surge > 0 ? '+' : '') + fmtN(TD.surge, 2) + ' m', 'surge: measured minus predicted') : st(fmtN(TD.storm - TD.v, 1) + ' m', 'below a once-a-century storm tide')],
      chart: { title: 'The tide at Rosses Point, m OD: 24 hours back, 24 hours ahead', svg: AW.tide.svg(TD, { w: 1000, h: 260, big: true }) } },
    cycle: () => ({ h: 'Cycle routes', text: 'Cycle tracks, shared paths and painted lanes from OpenStreetMap. Many of the best routes follow the river and the shore, the same flat land the water reaches first.',
      stats: (EIE && eie('CYCLING') ? [st(mil(eie('CYCLING').trips), `bike trips in ${EIE.latest} (Google EIE), ${pctTxt(eiePct('CYCLING'))} of all trips`, 1)] : []).concat(Object.entries(AW.CYCLE).filter(([k]) => CY.km[k]).map(([k, [, n]]) => st(fmtN(CY.km[k], 1) + ' km', n)), [st(CY.parking.length, 'bike parking places')]).slice(0, 4),
      ...(EIE && eie('CYCLING') ? { chart: eieModeChart() } : {}) })
  };
  Object.values(UT).forEach(u => { ABOUT[u.id] = () => ({ h: u.name, text: u.id === 'sewer' ? 'The pipes under the streets: wastewater runs downhill to the treatment plant, and some pipes empty into the river and the bay at outfalls. When the tide is high an outfall can be closed by the sea, so heavy rain and a high tide together flood streets far from the shore.'
    : 'Drinking water reaches the town through mains from its sources and reservoirs on higher ground. Each colour is a supply zone, the area served from one source.' }); });
  function screenInfo() {
    const ids = nOn(), lay = ids.includes(lastLayer) ? lastLayer : ids[ids.length - 1];
    let o, topic;
    if (K.query && K.query.tgt === 'p' && lastPQ) {
      const q = lastPQ; topic = 'planning';
      o = { h: q.n, text: q.text + ' The sites light up on the model in magenta.', stats: [st(q.big, q.s.toLowerCase(), 1), st(PWD.apps.length, `planning applications in the circle since ${PWD.first}`)], chart: q.chart };
    } else if (K.query && lastQ) {
      const s = summary(D, lastQ.r), b = lastQ.r.tgt === 'b'; topic = 'ask';
      o = { h: cap(lastQ.label), text: b ? 'The buildings that answer the question light up on the model in amber.' : 'The census areas that answer the question light up on the model in amber.',
        stats: b ? [st(s.count, 'buildings', 1), st(s.homes, 'homes'), st(s.vacantHomes, 'vacant homes'), st(s.vacantCommercial, 'vacant commercial units')] : [st(s.count, 'census small areas', 1), st(s.population, 'people'), st(s.households, 'households')] };
      if (K.flood) o.chart = floodChart();
    } else if (lay && ABOUT[lay]) {
      topic = lay; o = ABOUT[lay]();
      if (K.flood) { const f = floodInfo(); o.water = f.water; if (!o.stats) o.stats = f.stats; if (!o.chart) o.chart = f.chart; }
    } else if (K.flood) { topic = K.src; o = floodInfo(); }
    else { topic = 'welcome'; o = { h: 'As Water Arrives', text: 'A model of Sligo at 1:2500, one Irish mile from Lady Erin. Use the screen beside it to raise the water, switch on the town\'s layers and ask it questions. What you choose is projected onto the model and explained here.' }; }
    if (phCur()) { const p = phCur(); topic = 'photo'; o = { h: 'Sligo from the air, 10 December 2015', text: `Sligo County Council photographed the county's floods from an aircraft five days after Storm Desmond. ${phCap(p)} ${p.fp ? 'The photo has been aligned to the model: the white outline on the model is the ground it shows, and the water now on the model is drawn over it.' : 'The white dot on the model marks where the aircraft was; the place in the picture is usually a few hundred metres to 2 km from it.'}`, stats: [st(p.t, 'Irish time, 10 Dec 2015', 1), st(fmtN(p.alt) + ' m', 'height of the aircraft'), st(fmtN(p.d / 1000, 1) + ' km', `${p.dir} of Lady Erin`)] }; }
    o.topic = topic; o.img = topic === 'photo' ? phImg() : IMG[topic] || null; return o;
  }
  let scrT = 0, snapT = 0;
  function screenSoon() { if (!screens.size) return; clearTimeout(scrT); scrT = setTimeout(() => screenSend(), 300); }
  function screenSend(now) {
    if (!screens.size || !ready) return;
    const o = screenInfo();
    if (story.on) { o.h = story.h || o.h; o.text = story.text || o.text; o.mode = 'story'; o.step = [story.i, STEPS.length]; } else o.mode = 'live';
    o.legend = lastL.slice(0, 9).map(([c, t]) => [c, t]);
    P.send({ t: 'screen', s: o });
    clearTimeout(snapT); snapT = setTimeout(snap, now ? 50 : 1700);   // after the map has flown home
  }
  function snap() {                                         // a picture of the kiosk's map, for when there is no photograph for the topic
    if (!screens.size) return;
    map.once('idle', () => map.once('render', () => { try { const c = map.getCanvas(), w = 960, h = Math.round(w * c.height / c.width), o = document.createElement('canvas'); o.width = w; o.height = h;
      o.getContext('2d').drawImage(c, 0, 0, w, h); P.send({ t: 'screen-map', src: o.toDataURL('image/jpeg', .82) }); } catch (e) { } }));
    map.triggerRepaint();
  }

  // ---------------------------------------------------------------- go
  ready = true;
  $('#areaKey').value = K.areaKey; syncTiles(); tab('water'); water(WATER_ON()); touched = false;
  $('#boot').classList.add('done');
})().catch(e => { const m = document.getElementById('bootMsg'); if (m) m.textContent = 'Could not start: ' + e.message; console.error(e); });
