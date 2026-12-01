/* Arriving by road: TII traffic counters on the N4, N15 and N16 (data/tii.json, built by tools/make_tii.py).
   AW.arrivals() loads them and gives, for the shared bus clock (AW.buses().clock), each road's vehicles per hour
   coming into Sligo and going out, and dots moving inward along each road from the rim of the model for the projector.
   Hours are counts from an ordinary week (4–10 March 2019), scaled to the latest annual traffic where the counter
   still runs; between whole hours the rate is blended so the flow changes smoothly. */
(function () {
  'use strict';
  AW.ARRIVE = { in: '#7fe3ff', dot: '#e8fbff', heavy: '#ffb000' };
  AW.arrivals = async function () {
    const J = await AW.getJSON('data/tii.json').catch(() => null); if (!J) return null;
    J.gates.forEach(g => {                                  // cumulative distance along each path, for the dots
      g.d = [0]; for (let i = 1; i < g.path.length; i++) g.d.push(g.d[i - 1] + Math.hypot(g.path[i][0] - g.path[i - 1][0], g.path[i][1] - g.path[i - 1][1]));
      g.len = g.d[g.d.length - 1];
      g.daily = Object.fromEntries(Object.entries(g.hours).map(([k, a]) => [k, { in: a[0].reduce((s, v) => s + v, 0), out: a[1].reduce((s, v) => s + v, 0), heavy: a[2].reduce((s, v) => s + v, 0) }]));
    });
    const H = (g, day, j, t) => {                           // rate per hour at time t (s after midnight), blended between hour centres
      const a = g.hours[day][j], x = t / 3600 - .5, i = Math.floor(x), f = x - i, v = k => a[(k + 24) % 24];
      return v(i) * (1 - f) + v(i + 1) * f;
    };
    function at(c) {                                         // c from BUS.clock: { day: 'wk'|'sat'|'sun', t }
      return J.gates.map(g => ({ g, in: H(g, c.day, 0, c.t), out: H(g, c.day, 1, c.t), heavy: H(g, c.day, 2, c.t), hour: Math.floor(c.t / 3600) % 24 }));
    }
    const SPEED = 45;                                        // metres of model ground per second of screen time
    function dots(c, now = Date.now()) {
      const pts = [];
      at(c).forEach(({ g, in: v }) => {
        if (v < 1) return; const gap = Math.min(700, Math.max(22, 30000 / v)), off = (now / 1000 * SPEED) % gap;
        let j = 0;
        for (let s = off; s < g.len; s += gap) { while (j < g.d.length - 2 && g.d[j + 1] < s) j++; const f = (s - g.d[j]) / Math.max(1e-6, g.d[j + 1] - g.d[j]);
          pts.push([g.path[j][0] + (g.path[j + 1][0] - g.path[j][0]) * f, g.path[j][1] + (g.path[j + 1][1] - g.path[j][1]) * f]); }
      });
      return pts;
    }
    const sumDay = (day, j = 0) => J.gates.reduce((s, g) => s + g.hours[day][j].reduce((a, v) => a + v, 0), 0);
    const byHour = (day, j = 0) => Array.from({ length: 24 }, (_, h) => J.gates.reduce((s, g) => s + g.hours[day][j][h], 0));
    return { ...J, at, dots, sumDay, byHour, step: c => c.day + Math.floor(c.t / 900) };   // step: changes every 15 minutes, for redraws
  };
})();
