/* The sea now: the live tide at the Sligo (Rosses Point) gauge of the Irish National Tide Gauge Network, with the
   Marine Institute's tide prediction for the same gauge. Both are on the Marine Institute's ERDDAP server (CC BY 4.0)
   and both are in metres above Ordnance Datum Malin Head, the datum of every water level on this site.

   The kiosk calls AW.tide.start(cb); cb gets the latest reading every 6 minutes, or { ok: false } if neither feed can
   be reached. The browser asks ERDDAP directly; if the server does not allow that (CORS), it asks again as JSONP.
   If the gauge is late or off-line, the prediction stands in and the result says so (src: 'predicted'). */
(function () {
  'use strict';
  const ERD = 'https://erddap.marine.ie/erddap/tabledap/';
  const OBS = 'IrishNationalTideGaugeNetwork', PRED = 'imiTidePrediction', HL = 'IMI_TidePrediction_HighLow';
  const STATION = 'Sligo';
  const LABEL_AT = [568608, 837362];        // ITM: open water in the harbour inside the circle, 180 m from any shore
  const STORM_100 = 3.1;                    // today's 1-in-100-year storm tide at Sligo, m OD (OPW coastal maps)
  const EVERY = 6 * 60 * 1000, LATE = 75 * 60 * 1000;

  const q = s => encodeURIComponent(s).replace(/%3D/g, '=').replace(/%26/g, '&');
  const url = (ds, vars, cons) => `${ERD}${ds}.json?${vars}&${cons.map(q).join('&')}`;

  let jn = 0;
  function jsonp(u, ms = 15000) {                      // ERDDAP answers .json?…&.jsonp=fn with fn({table:…})
    return new Promise((res, rej) => {
      const fn = '__awTide' + (++jn), s = document.createElement('script');
      const done = (e, v) => { clearTimeout(t); delete window[fn]; s.remove(); e ? rej(e) : res(v); };
      const t = setTimeout(() => done(new Error('timeout')), ms);
      window[fn] = v => done(null, v); s.onerror = () => done(new Error('jsonp failed'));
      s.src = u + '&.jsonp=' + fn; document.head.append(s);
    });
  }
  let direct = true;                                    // after one CORS failure, go straight to JSONP
  async function table(u) {
    let j;
    if (direct) { try { const r = await fetch(u, { cache: 'no-store' }); if (r.status === 404) return []; if (!r.ok) throw new Error(r.status); j = await r.json(); } catch (e) { direct = false; } }
    if (!j) j = await jsonp(u);
    const { columnNames: c, rows } = j.table; return rows.map(r => Object.fromEntries(c.map((k, i) => [k, r[i]])));
  }
  const ok = v => v != null && Number.isFinite(+v) && +v > -5 && +v < 6;

  async function read() {
    const [obs, pred, hl] = await Promise.all([
      table(url(OBS, 'time,Water_Level_OD_Malin,QC_Flag', [`station_id="${STATION}"`, 'time>=now-1day'])).catch(() => null),
      table(url(PRED, 'time,Water_Level_ODM', [`stationID="${STATION}"`, 'time>=now-1day', 'time<=now+1day'])).catch(() => null),
      table(url(HL, 'time,tide_time_category,Water_Level_ODMalin', [`stationID="${STATION}"`, 'time>=now', 'time<=now+1day'])).catch(() => null)
    ]);
    const P = (pred || []).filter(r => ok(r.Water_Level_ODM)).map(r => [Date.parse(r.time), +r.Water_Level_ODM]).sort((a, b) => a[0] - b[0]);
    const at = t => { if (P.length < 2 || t < P[0][0] || t > P[P.length - 1][0]) return null; let i = 1; while (P[i][0] < t) i++; const [t0, v0] = P[i - 1], [t1, v1] = P[i]; return v0 + (v1 - v0) * (t - t0) / (t1 - t0 || 1); };
    // observed: drop flagged (SeaDataNet 3 probably bad, 4 bad, 9 missing) and anything more than 2 m from the prediction
    const O = (obs || []).filter(r => ok(r.Water_Level_OD_Malin) && ![3, 4, 9].includes(+r.QC_Flag)).map(r => [Date.parse(r.time), +r.Water_Level_OD_Malin])
      .filter(([t, v]) => { const p = at(t); return p == null || Math.abs(v - p) < 2; }).sort((a, b) => a[0] - b[0]);
    const now = Date.now(), last = O[O.length - 1], live = last && now - last[0] < LATE;
    let cur, src;
    if (live) { cur = last; src = 'observed'; } else if (at(now) != null) { cur = [now, at(now)]; src = 'predicted'; } else return { ok: false };
    const ahead = at(cur[0] + 15 * 60000), behind = at(cur[0] - 15 * 60000);
    const trend = ahead != null && behind != null ? Math.sign(ahead - behind) : live && O.length > 3 ? Math.sign(cur[1] - O[O.length - 4][1]) : 0;
    const pNow = at(cur[0]), surge = live && pNow != null ? cur[1] - pNow : null;
    const next = (hl || []).map(r => ({ t: Date.parse(r.time), v: +r.Water_Level_ODMalin, k: String(r.tide_time_category).toUpperCase() === 'HIGH' ? 'high' : 'low' }))
      .filter(x => ok(x.v) && x.t > now).sort((a, b) => a.t - b.t).slice(0, 4);
    const thin = (a, ms) => a.filter((p, i) => i === 0 || i === a.length - 1 || Math.floor(p[0] / ms) !== Math.floor(a[i - 1][0] / ms));
    return { ok: true, t: cur[0], v: Math.round(cur[1] * 100) / 100, src, trend, surge: surge == null ? null : Math.round(surge * 100) / 100,
      next, obs: thin(O, 10 * 60000), pred: thin(P, 10 * 60000), read: now, storm: STORM_100 };
  }

  const hm = t => new Date(t).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' });
  function words(T) {                                    // one plain sentence for the kiosk, the screen and the story
    const { fmtN } = AW, nx = T.next.find(x => x.k === (T.trend >= 0 ? 'high' : 'low')) || T.next[0];
    const s = `The sea at Rosses Point is ${fmtN(T.v, 2)} m OD${T.trend > 0 ? ' and rising' : T.trend < 0 ? ' and falling' : ''}${T.src === 'predicted' ? ' (predicted: the gauge is not reporting)' : ''}.`;
    return s + (nx ? ` ${nx.k === 'high' ? 'High' : 'Low'} tide ${fmtN(nx.v, 2)} m at ${hm(nx.t)}.` : '');
  }

  function start(cb) {
    let stop = false;
    const go = () => read().then(cb, () => cb({ ok: false })).finally(() => { if (!stop) setTimeout(go, EVERY); });
    go(); return () => { stop = true; };
  }

  // a small chart: the last 24 h measured, the prediction to 24 h ahead, today's storm tide for scale
  function svg(T, { w = 600, h = 170, big = false } = {}) {
    if (!T || !T.ok) return '';
    const { fmtN } = AW, pad = big ? [56, 18, 30, 34] : [40, 10, 22, 24], [L, R, Tp, B] = pad;
    const t0 = T.t - 24 * 3600e3, t1 = T.t + 24 * 3600e3, vmin = -2.5, vmax = Math.max(3.4, T.storm + .3);
    const X = t => L + (w - L - R) * (t - t0) / (t1 - t0), Y = v => Tp + (h - Tp - B) * (vmax - v) / (vmax - vmin);
    const line = a => a.filter(([t]) => t >= t0 && t <= t1).map(([t, v], i) => `${i ? 'L' : 'M'}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const fs = big ? 18 : 11, grid = [-2, -1, 0, 1, 2, 3].map(v => `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#1d3b45"/><text x="${L - 6}" y="${Y(v) + fs / 3}" text-anchor="end" font-size="${fs}" style="fill:#7d969d">${v}</text>`).join('');
    const ticks = [-24, -12, 0, 12, 24].map(hh => { const t = T.t + hh * 3600e3; return `<text x="${X(t)}" y="${h - 6}" text-anchor="middle" font-size="${fs}" style="fill:#7d969d">${hh ? (hh > 0 ? '+' : '−') + Math.abs(hh) + ' h' : 'now'}</text>`; }).join('');
    return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Tide at Rosses Point: the last 24 hours and the next 24 hours">${grid}${ticks}
      <line x1="${L}" x2="${w - R}" y1="${Y(T.storm)}" y2="${Y(T.storm)}" stroke="#ff8a3d" stroke-dasharray="6 5"/>
      <text x="${w - R}" y="${Y(T.storm) - 6}" text-anchor="end" font-size="${fs}" style="fill:#ff8a3d">once-a-century storm tide today, ${fmtN(T.storm, 1)} m</text>
      <path d="${line(T.pred)}" fill="none" stroke="#7fb3c8" stroke-width="${big ? 2 : 1.4}" stroke-dasharray="4 4"/>
      <path d="${line(T.obs)}" fill="none" stroke="#4fc3f7" stroke-width="${big ? 4 : 2.6}"/>
      <line x1="${X(T.t)}" x2="${X(T.t)}" y1="${Tp}" y2="${h - B}" stroke="#e8f4f8" stroke-opacity=".35"/>
      <circle cx="${X(T.t)}" cy="${Y(T.v)}" r="${big ? 8 : 5}" fill="#e8f4f8"/>
      <text x="${L + 4}" y="${Tp - 8}" font-size="${fs}" style="fill:#4fc3f7">— measured</text><text x="${L + (big ? 140 : 84)}" y="${Tp - 8}" font-size="${fs}" style="fill:#7fb3c8">- - predicted</text>
      <text x="${L + (big ? 270 : 182)}" y="${Tp - 8}" font-size="${fs}" style="fill:#7d969d">m OD (Malin Head)</text></svg>`;
  }

  AW.tide = { start, read, words, svg, hm, LABEL_AT, STORM_100,
    CREDIT: 'Tide: Marine Institute, Irish National Tide Gauge Network and tide predictions (CC BY 4.0)' };
})();
