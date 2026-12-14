#!/usr/bin/env python3
"""As Water Arrives: the exhibition's local web server, with "Ask the model" (typed or spoken questions).

    python3 exhibition/ask_server.py            then open http://localhost:8000/kiosk.html

It serves the website from this repository on 127.0.0.1 only, and answers POST /api/ask {"q": "..."}.
A question is sent to Claude Haiku, which may only reply with a plan in the site's own query language
(find buildings or census areas, show a water scenario, switch on a layer, or say it can't). The kiosk runs
the plan with its own query engine, so every number shown comes from the site's data, never from the model.

The API key never reaches the browser or the public site. Put it in the environment (ANTHROPIC_API_KEY) or in
exhibition/anthropic_key.txt (ignored by git). Limits and switches are in exhibition/config.json under "ask".
ASK_MOCK=1 answers from simple keyword rules without calling the API (for testing).
Standard library only: no packages to install.
"""
import http.server, socketserver, json, os, re, sys, time, threading, urllib.request, urllib.error, hashlib, datetime as dt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HERE = os.path.join(ROOT, "exhibition")
PORT = int(os.environ.get("ASK_PORT", "8000"))
MOCK = os.environ.get("ASK_MOCK") == "1"
DEFAULTS = {"model": "claude-haiku-5-5", "maxChars": 200, "perMinute": 8, "perDay": 1500, "logQuestions": False, "speakAnswers": True}

def cfg():
    try: c = json.load(open(os.path.join(HERE, "config.json"))).get("ask", {})
    except Exception: c = {}
    return {**DEFAULTS, **c}

def api_key():
    k = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not k:
        p = os.path.join(HERE, "anthropic_key.txt")
        if os.path.exists(p): k = open(p).read().strip()
    return k

# ---------------------------------------------------------------- the system prompt, built from the site's own query engine and data
LAYERS = {
    "water": "water today (river, harbour, bay, lake)", "tide": "the sea now: live tide at Rosses Point", "shore": "shoreline of the docks, land won from the sea 1837 to today",
    "opw": "OPW river flood maps", "sewer": "sewers (2008)", "watermains": "water mains (2007)", "roads": "roads", "arrive": "vehicles arriving by road on the N4, N15 and N16 (TII counters)",
    "buses": "town buses", "traffic": "traffic on the main roads", "cycle": "cycle routes", "areas": "census small areas coloured by an indicator", "zoning": "development plan zoning",
    "land": "vacant sites and zoned land for housing", "planning": "planning permissions since 2017", "newhomes": "new homes sold since 2010", "scheme": "proposed Garavogue river crossing",
    "power": "electricity: lines and substations", "niah": "architectural heritage (NIAH buildings)", "mon": "recorded monuments", "nature": "protected nature sites (SAC, SPA)",
    "relief": "shaded relief (shape of the land)", "grid": "the 52 printed tiles"}

def build_prompt():
    js = open(os.path.join(ROOT, "js", "query.js"), encoding="utf-8").read()
    def fields(name):
        block = re.search(name + r" = \{(.*?)\n  \};", js, re.S).group(1)
        return re.findall(r"(\w+): \{ l: '((?:[^'\\]|\\.)*)', t: '(\w+)'(?:, unit: '([^']*)')?", block)
    B = json.load(open(os.path.join(ROOT, "data", "buildings.json")))["features"]
    A = json.load(open(os.path.join(ROOT, "data", "areas.json")))["features"]
    def cats(rows, k):
        from collections import Counter
        return [v for v, _ in Counter(r["properties"].get(k) for r in rows).most_common() if v not in (None, "")]
    bl = "\n".join(f"- {k}: {l.replace(chr(92), '')} ({t}{', ' + u if u else ''})" + (f"; values: {', '.join(map(str, cats(B, k)))}" if t == "cat" else "") for k, l, t, u in fields("BF"))
    al = "\n".join(f"- {k}: {l.replace(chr(92), '')} ({t}{', ' + u if u else ''})" + (f"; values: {', '.join(map(str, cats(A, k)))}" if t == "cat" else "") for k, l, t, u in fields("AF"))
    layers = "\n".join(f"- {k}: {v}" for k, v in LAYERS.items())
    try:
        KP = json.load(open(os.path.join(ROOT, "data", "keyplaces.json")))
        keyn = "\n".join(f"- {c['n']}: " + "; ".join(p["name"] for p in KP["places"] if p["cat"] == k) for k, c in KP["cats"].items())
    except Exception: keyn = "(not available)"
    return f"""You turn a visitor's question into a plan for an interactive 3D-printed model of Sligo town, Ireland, at the A-IARG 2027 architecture conference "As Water Arrives" (ATU Sligo). The model is a circle one Irish mile (2 km) around the Lady Erin monument, with {len(B):,} buildings and {len(A)} census small areas. A projector lights up the answer on the model and a touch screen shows the numbers.

You never answer with facts or numbers yourself. You only choose a plan by calling the tool `plan`. The site works out the answer from its own data. Visitors are the public, including children: be neutral and kind, and never repeat offensive words.

Plan types:
1. "find": light up buildings (target "b") or census small areas (target "a") that meet ALL the conditions. Each condition is {{field, op, value}}; op is one of = != > >= < <= contains. Census-area fields can filter buildings by prefixing "a." (e.g. a.dep_cat). Optional sort_by and sort_desc. Add "flood" when the question is about a water scenario, so the water is shown too.
2. "water": show a water scenario only.
3. "layer": switch on one map layer.
4. "none": the question can't be answered from this data (for example street names, people, opinions, the future of a specific site, or anything off-topic). Give a short friendly reply in "reply" saying what visitors can ask instead.

Water scenarios ("flood"):
- {{"src":"sea","level":L}} the sea spreading over the ground at L m OD; L in 2, 2.5, 3, 3.5, 4, 5, 6. Matching buildings: fs <= L. Today's sea is about 0-2 m OD; today's 1-in-100-year storm tide about 3.1 m OD.
- {{"src":"lake","level":L}} Lough Gill rising to L m OD; L in 4.5, 5, 5.5, 6, 7, 8 (usual level 3.8). Buildings: fl <= L.
- {{"src":"opw","level":P,"fut":"now"}} OPW river flood maps, P = chance a year in %: 10 (1 in 10 years), 5 (1 in 20), 1 (1 in 100). Buildings: op >= P. Futures: "fut":"m" (mid-range) or "h" (high-end) with P in 10, 1, 0.1; buildings: om >= P or oh >= P.
- {{"src":"coast","level":R,"rp":N}} OPW coastal flood maps: sea-level rise R in 0 (today), 0.5 (mid-range, about 2100), 1 (high-end, about 2100), 1.5, 2; storm N in 2, 20, 100 (1-in-N-year). Buildings: cf2/cf20/cf100 <= R.
Prefer "coast" for sea-level rise and climate change, "sea" for "if the sea reached X metres", "opw" for river floods.

Building fields:
{bl}

Census small-area fields (Census 2022, with BER and a reconstructed deprivation index):
{al}

Layers:
{layers}

Key buildings (field kc = type, kn = name). Names as stored:
{keyn}

Rules:
- For a named place or a kind of key building ("the fire station", "the hospital", "Ursuline College", "nursing homes"), use kc and/or kn. For one place use kn with op "contains" and a distinctive part of its stored name, e.g. {{"field":"kn","op":"contains","value":"Fire Station"}}. Sligo University Hospital is also the ambulance base.
- "label" is a short plain-English description of what is shown (under 70 characters), starting with a capital, no full stop, e.g. "Homes the sea reaches with 1 m of sea-level rise".
- "say" is one short sentence (under 20 words) introducing the result without numbers, e.g. "Here are the homes that a once-a-century storm would reach around 2100."
- Use only the field names and values listed. Category values must be copied exactly.
- "homes" means nr > 0; "vacant" means nv/nvr/nvc > 0; "heritage" or "listed" means nhr >= 1; "by the water" means dw <= 100; "the docks" or "reclaimed land" means rc >= 1.
- Keep plans simple: at most 4 conditions.
- If the question is in Irish or another language, still answer in English.
"""

TOOL = {"name": "plan", "description": "The plan to show on the model.",
        "input_schema": {"type": "object", "properties": {
            "type": {"type": "string", "enum": ["find", "water", "layer", "none"]},
            "target": {"type": "string", "enum": ["b", "a"]},
            "conditions": {"type": "array", "maxItems": 4, "items": {"type": "object", "properties": {
                "field": {"type": "string"}, "op": {"type": "string", "enum": ["=", "!=", ">", ">=", "<", "<=", "contains"]}, "value": {"type": ["string", "number"]}},
                "required": ["field", "op", "value"]}},
            "sort_by": {"type": "string"}, "sort_desc": {"type": "boolean"},
            "flood": {"type": "object", "properties": {"src": {"type": "string", "enum": ["sea", "lake", "opw", "coast"]}, "level": {"type": "number"},
                                                        "rp": {"type": "number"}, "fut": {"type": "string", "enum": ["now", "m", "h"]}}, "required": ["src", "level"]},
            "layer": {"type": "string", "enum": list(LAYERS)},
            "label": {"type": "string"}, "say": {"type": "string"}, "reply": {"type": "string"}},
            "required": ["type", "label"]}}

PROMPT = None
def prompt():
    global PROMPT
    if PROMPT is None: PROMPT = build_prompt()
    return PROMPT

def ask_claude(q, c):
    body = {"model": c["model"], "max_tokens": 500,
            "system": [{"type": "text", "text": prompt(), "cache_control": {"type": "ephemeral"}}],
            "tools": [TOOL], "tool_choice": {"type": "tool", "name": "plan"},
            "messages": [{"role": "user", "content": q}]}
    req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=json.dumps(body).encode(), method="POST",
                                 headers={"x-api-key": api_key(), "anthropic-version": "2023-06-01", "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r: res = json.load(r)
    plan = next(b["input"] for b in res["content"] if b.get("type") == "tool_use")
    return plan, res.get("usage", {})

def ask_mock(q):
    t = q.lower()
    if "fire station" in t: return {"type": "find", "target": "b", "conditions": [{"field": "kn", "op": "contains", "value": "Fire Station"}, {"field": "cf100", "op": "<=", "value": 1}], "flood": {"src": "coast", "level": 1, "rp": 100}, "label": "The fire station, if the sea rises 1 m", "say": "This checks whether a once-a-century storm would reach the fire station around 2100."}
    if "tide" in t or "sea now" in t: return {"type": "layer", "layer": "tide", "label": "The sea now at Rosses Point", "say": "This is the sea at Rosses Point right now."}
    if "heritage" in t or "listed" in t: return {"type": "find", "target": "b", "conditions": [{"field": "nhr", "op": ">=", "value": 1}, {"field": "cf100", "op": "<=", "value": 1}], "flood": {"src": "coast", "level": 1, "rp": 100}, "label": "Heritage buildings the sea reaches 1 m higher", "say": "These historic buildings would be in a once-a-century sea flood around 2100."}
    if "school" in t: return {"type": "find", "target": "b", "conditions": [{"field": "fn", "op": "contains", "value": "School"}], "label": "Schools", "say": "Here are the schools inside the circle."}
    if "traffic" in t or "car" in t: return {"type": "layer", "layer": "arrive", "label": "Vehicles arriving by road", "say": "These are the cars and lorries arriving on the main roads."}
    if "flood" in t or "sea" in t or "rise" in t: return {"type": "find", "target": "b", "conditions": [{"field": "nr", "op": ">", "value": 0}, {"field": "cf100", "op": "<=", "value": 1}], "flood": {"src": "coast", "level": 1, "rp": 100}, "label": "Homes the sea reaches with 1 m of sea-level rise", "say": "Here are the homes a once-a-century storm would reach around 2100."}
    if "deprived" in t or "poor" in t: return {"type": "find", "target": "a", "conditions": [{"field": "dep_cat", "op": "<=", "value": 2}], "label": "The most deprived areas", "say": "These census areas score lowest on the deprivation index."}
    return {"type": "none", "label": "Not something the model knows", "reply": "I can't answer that from the model's data. Try asking about flooding, heritage, homes, traffic or the town's census areas."}

# ---------------------------------------------------------------- limits, cache and log
LOCK = threading.Lock(); RECENT = []; DAY = {"d": None, "n": 0}
CACHE_F = os.path.join(HERE, "ask_cache.json"); LOG_F = os.path.join(HERE, "ask_log.csv")
CACHE = json.load(open(CACHE_F)) if os.path.exists(CACHE_F) else {}
BLOCK = re.compile(r"\b(fuck|shit|cunt|bitch|nigg|fag|whore|slut|wank|bollocks|prick)\w*", re.I)
norm = lambda q: re.sub(r"[^a-z0-9 ]+", "", re.sub(r"\s+", " ", q.lower())).strip()

def answer(q):
    c = cfg(); q = re.sub(r"\s+", " ", (q or "")).strip()[: c["maxChars"]]
    if len(q) < 3: return 400, {"ok": False, "error": "empty"}
    if BLOCK.search(q): return 200, {"ok": True, "plan": {"type": "none", "label": "Let's keep it friendly", "reply": "Let's keep it friendly. Try asking about flooding, heritage, homes or traffic in Sligo."}, "q": q}
    key = hashlib.sha1((c["model"] + "|" + norm(q)).encode()).hexdigest()
    if key in CACHE: return 200, {"ok": True, "plan": CACHE[key], "q": q, "cached": True}
    now = time.time(); today = dt.date.today().isoformat()
    with LOCK:
        RECENT[:] = [t for t in RECENT if now - t < 60]
        if DAY["d"] != today: DAY.update(d=today, n=0)
        if len(RECENT) >= c["perMinute"]: return 429, {"ok": False, "error": "busy"}
        if DAY["n"] >= c["perDay"]: return 429, {"ok": False, "error": "daily limit"}
        RECENT.append(now); DAY["n"] += 1
    try:
        if MOCK: plan, usage = ask_mock(q), {}
        else:
            if not api_key(): return 503, {"ok": False, "error": "no key"}
            plan, usage = ask_claude(q, c)
    except urllib.error.HTTPError as e:
        try: msg = json.loads(e.read().decode()).get("error", {}).get("message", "")
        except Exception: msg = ""
        print(f"Ask the model: API error {e.code}: {msg}", flush=True)
        return 502, {"ok": False, "error": f"api {e.code}", "detail": msg[:300]}
    except Exception as e:
        return 502, {"ok": False, "error": "offline"}
    with LOCK:
        CACHE[key] = plan; json.dump(CACHE, open(CACHE_F, "w"))
        if c["logQuestions"]:
            new = not os.path.exists(LOG_F)
            with open(LOG_F, "a", encoding="utf-8") as f:
                if new: f.write("time,question,type,label\n")
                f.write(f'{dt.datetime.now().isoformat(timespec="seconds")},"{q.replace(chr(34), chr(39))}",{plan.get("type")},"{str(plan.get("label", "")).replace(chr(34), chr(39))}"\n')
    return 200, {"ok": True, "plan": plan, "q": q, "usage": usage}

# ---------------------------------------------------------------- the web server
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, fmt, *args):
        if "/api/" in (self.path or ""): sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))
    def end_headers(self):
        self.send_header("Cache-Control", "no-store"); super().end_headers()
    def _json(self, code, obj):
        b = json.dumps(obj).encode(); self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path.startswith("/api/ask/status"):
            c = cfg(); return self._json(200, {"ok": MOCK or bool(api_key()), "mock": MOCK, "model": c["model"], "left": max(0, c["perDay"] - (DAY["n"] if DAY["d"] == dt.date.today().isoformat() else 0)), "speak": c["speakAnswers"]})
        if any(s in self.path for s in ("anthropic_key", "ask_log", "ask_cache", ".git")): return self._json(404, {"ok": False})
        return super().do_GET()
    def do_POST(self):
        if not self.path.startswith("/api/ask"): return self._json(404, {"ok": False})
        if self.headers.get("Origin") not in (None, f"http://localhost:{PORT}", f"http://127.0.0.1:{PORT}"): return self._json(403, {"ok": False})
        n = min(int(self.headers.get("Content-Length") or 0), 4000)
        try: q = json.loads(self.rfile.read(n) or b"{}").get("q", "")
        except Exception: q = ""
        code, obj = answer(q); return self._json(code, obj)

class S(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True; allow_reuse_address = True

if __name__ == "__main__":
    if "--prompt" in sys.argv: print(prompt()); sys.exit()
    c = cfg()
    print(f"As Water Arrives: http://localhost:{PORT}/kiosk.html  ·  Ask the model: " + ("MOCK (no API calls)" if MOCK else (f"{c['model']}, up to {c['perDay']} questions a day" if api_key() else "off (no API key)")))
    S(("127.0.0.1", PORT), H).serve_forever()
