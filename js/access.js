/* Section switches. Reads access.json (edited on admin.html) and says which parts of the exhibition are open:
   the kiosk's tabs, water sources, question groups and layers, the story loop, and website pages.
   An item is open when it is switched on, or its opening date has come, and its parent is open.
   A kiosk can override the published switches from its staff panel; those are kept in that browser only.
   If access.json can't be read, everything stays open.
   Website pages (model.html, data.html) that are off show a notice, and links to them are hidden.
   The home page, the kiosk, the projector windows, the story screen and admin.html are never locked. */
(function () {
  var AW = window.AW = window.AW || {};
  var LKEY = 'aw-access-local';
  var today = (function () { var t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); })();
  var ls = {
    get: function () { try { return JSON.parse(localStorage.getItem(LKEY) || '{}') || {}; } catch (e) { return {}; } },
    set: function (o) { try { Object.keys(o).length ? localStorage.setItem(LKEY, JSON.stringify(o)) : localStorage.removeItem(LKEY); } catch (e) { } }
  };
  var A = AW.access = { cfg: null, byId: {}, local: ls.get(), today: today };

  // published state of one item, ignoring this browser's overrides
  A.published = function (id) {
    var it = A.byId[id]; if (!it) return true;
    var self = !!(it.on || (it.from && today >= it.from));
    return self && (!it.parent || A.published(it.parent));
  };
  // what this browser shows: an override for the item (or its parent) wins over the published switch
  A.open = function (id) {
    var it = A.byId[id]; if (!it) return true;
    var self = id in A.local ? !!A.local[id] : !!(it.on || (it.from && today >= it.from));
    return self && (!it.parent || A.open(it.parent));
  };
  A.setLocal = function (o) { A.local = o || {}; ls.set(A.local); };
  A.items = function () { return A.cfg ? A.cfg.items : []; };

  A.ready = fetch('access.json?t=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw 0; return r.json(); })
    .then(function (c) { A.cfg = c; (c.items || []).forEach(function (it) { A.byId[it.id] = it; }); return A; })
    .catch(function () { return A; });

  // ---------- website pages
  var page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  if (/^(kiosk|project|screen|admin|record)\.html$/.test(page)) return;
  var d = document.documentElement; d.classList.add('acc-wait');
  var css = document.createElement('style');
  css.textContent = 'html.acc-wait body{visibility:hidden}.acc-off{display:none!important}' +
    '.acc-lock{max-width:640px;margin:14vh auto;padding:0 24px;font-family:"IBM Plex Sans",Arial,sans-serif}' +
    '.acc-lock span{font:500 12px "IBM Plex Mono",monospace;letter-spacing:.1em;text-transform:uppercase;color:#d9822b}' +
    '.acc-lock h1{font-family:Fraunces,Georgia,serif;font-size:clamp(28px,5vw,44px);line-height:1.1;margin:.4em 0 .3em}' +
    '.acc-lock p{font-size:18px;color:#44575d}.acc-lock a{color:#1f5f6b;font-weight:600}';
  document.head.appendChild(css);
  var done = function () { d.classList.remove('acc-wait'); };
  setTimeout(done, 3000);                                           // never leave a page blank
  A.ready.then(function () {
    var apply = function () {
      var shut = (A.cfg && A.cfg.items || []).filter(function (it) { return it.pages && !A.open(it.id); });
      shut.forEach(function (it) {
        it.pages.forEach(function (p) {
          document.querySelectorAll('a[href^="' + p + '"]').forEach(function (a) { (a.closest('.card') || a).classList.add('acc-off'); });
          if (p.toLowerCase() === page) {
            var when = it.from ? 'It opens on ' + new Date(it.from + 'T12:00:00').toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric' }) + '.' : (it.note || A.cfg.message || 'This part of the exhibition opens later.');
            document.querySelectorAll('main').forEach(function (m) { m.classList.add('acc-off'); });
            var box = document.createElement('div'); box.className = 'acc-lock';
            box.innerHTML = '<span>As Water Arrives</span><h1></h1><p></p><p><a href="index.html">Back to the model</a></p>';
            box.querySelector('h1').textContent = it.label.replace(/\s*\(.*\)$/, '') + ' is not open yet';
            box.querySelector('p').textContent = when;
            (document.querySelector('main') || document.body.firstChild).insertAdjacentElement('afterend', box);
          }
        });
      });
      done();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply); else apply();
  });
})();
