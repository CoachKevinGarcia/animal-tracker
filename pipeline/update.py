#!/usr/bin/env python3
"""Daily data pull for the animal tracker. Standard library only.

Live animals: pulls each animal's track, cleans it, merges it into data/tracks/.
If an animal has been silent longer than `silent_days`, its slot moves to another
animal of the same species and the old one is kept in the slot's history.
Past animals: builds data/past/<slot>.json once from cached archive tracks.
"""
import calendar, csv, datetime as dt, glob, gzip, html, io, json, math, os, re, statistics, sys, time, urllib.parse, urllib.request, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
CACHE = os.path.join(ROOT, "pipeline", "cache")
UA = "animal-tracker-gift/1.0 (personal non-commercial gift site; github.com/CoachKevinGarcia/animal-tracker)"
NOW = dt.datetime.now(dt.timezone.utc)
OFFLINE = os.environ.get("TRACKER_OFFLINE")  # local testing with sample files

def fetch(url, timeout=120, tries=3):
    err = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa
            err = e
            time.sleep(4 + 6 * i)
    print("  fetch failed:", url, repr(err), flush=True)
    return None

def jload(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default

def jsave(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))

def hav_km(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dl = math.radians(b[1] - a[1])
    x = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 12742 * math.asin(min(1, math.sqrt(x)))

def clean(pts, vmax_kmh, bin_s=600):
    """pts: [t_sec, lat, lon]. Merge fixes that arrive within the same 10 minutes,
    then drop fixes that would need an impossible swimming or flying speed."""
    pts = sorted((p for p in pts if p[1] is not None and p[2] is not None and abs(p[1]) <= 90 and abs(p[2]) <= 180 and not (p[1] == 0 and p[2] == 0)), key=lambda p: p[0])
    bins, cur = [], []
    for p in pts:
        if cur and p[0] - cur[0][0] > bin_s:
            bins.append(cur); cur = []
        cur.append(p)
    if cur: bins.append(cur)
    merged = [[int(statistics.median(q[0] for q in b)), statistics.median(q[1] for q in b), statistics.median(q[2] for q in b)] for b in bins]
    out, skipped = [], 0
    for p in merged:
        if not out:
            out.append(p); continue
        d = hav_km(out[-1][1:], p[1:]); h = max((p[0] - out[-1][0]) / 3600.0, 1e-6)
        if d > 4 and d / h > vmax_kmh and skipped < 4:
            skipped += 1; continue
        skipped = 0
        out.append(p)
    # remove out-and-back spikes: a fix far off the line between its neighbours
    for _ in range(3):
        keep, i, changed = [], 0, False
        while i < len(out):
            if 0 < i < len(out) - 1 and out[i + 1][0] - keep[-1][0] < 8 * 3600:
                a, b, c = keep[-1], out[i], out[i + 1]
                direct = hav_km(a[1:], c[1:]); detour = hav_km(a[1:], b[1:]) + hav_km(b[1:], c[1:])
                if detour > 2.5 * direct + 3:
                    changed = True; i += 1; continue
            keep.append(out[i]); i += 1
        out = keep
        if not changed: break
    return [[p[0], round(p[1], 4), round(p[2], 4)] for p in out]

def merge(old, new):
    seen = {p[0]: p for p in (old or [])}
    for p in new: seen[p[0]] = p
    return [seen[k] for k in sorted(seen)]

# ---------------------------------------------------------------- OCEARCH
OC = "https://www.mapotic.com/api/v1/maps/3413/"
_oc_list = None
def oc_list():
    global _oc_list
    if _oc_list is None:
        if OFFLINE:
            _oc_list = {a["id"]: a for a in jload(os.path.join(ROOT, "scan", "out2", "ocearch_animals.json"), [])}
            return _oc_list
        b = fetch(OC + "pois.geojson/?page_size=2000")
        _oc_list = {}
        try:
            for f in json.loads(b)["features"]:
                p = f["properties"]
                _oc_list[p["id"]] = {"id": p["id"], "name": p.get("name"), "species": p.get("species"), "cat": (p.get("category_name") or {}).get("en"),
                                     "last_move": p.get("last_move_datetime"), "length": p.get("length"), "weight": p.get("weight"),
                                     "gender": p.get("gender"), "tagged": p.get("tag_location"), "stage": p.get("stage_of_life")}
        except Exception as e:
            print("  ocearch list unreadable:", e)
    return _oc_list

def oc_track(aid):
    if OFFLINE:
        name = (oc_list().get(aid) or {}).get("name", "").lower()
        j = jload(os.path.join(ROOT, "scan", "out2", "ocearch_%s_motion-with-meta.json" % name))
        if j is None: j = jload(os.path.join(ROOT, "scan", "out2", "ocearch_%s_motion-with-meta.json" % ("pesto" if "urtle" in ((oc_list().get(aid) or {}).get("species") or "") else "breton")))
    else:
        b = fetch(OC + "pois/%d/motion/with-meta/" % aid, timeout=180)
        try: j = json.loads(b)
        except Exception: return None
    pts = []
    for m in (j or {}).get("motion", []):
        try:
            t = dt.datetime.fromisoformat(m["dt_move"].replace("Z", "+00:00")).timestamp()
            lon, lat = m["point"]["coordinates"][:2]
            pts.append([t, lat, lon])
        except Exception:
            pass
    return pts

def split_species(s):
    m = re.match(r"\s*(.*?)\s*\((.*?)\)\s*$", s or "")
    return (m.group(1), m.group(2)) if m else ((s or "").strip(), "")

def parse_iso(s):
    try: return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except Exception: return None

# ---------------------------------------------------------------- Movebank
MB = "https://www.movebank.org/movebank/service/public/json"
MB_UA = "animal-tracker-gift/1.0 (personal non-commercial gift site)"
_mb_last = 0.0
MB_TEST = None  # tests swap this for a stand-in

def mb_get(params, timeout=240, tries=3):
    """Movebank's public feed. One request at a time with a pause: it refuses quick repeats."""
    global _mb_last
    if MB_TEST: return MB_TEST(params)
    if OFFLINE: return None
    url = MB + "?" + urllib.parse.urlencode(params, doseq=True, quote_via=urllib.parse.quote)
    for i in range(tries):
        wait = 6 - (time.time() - _mb_last)
        if wait > 0: time.sleep(wait)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": MB_UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read()
            _mb_last = time.time()
            if b"rate limiting" in body[:300]:
                print("  movebank: asked to slow down, waiting 90 s", flush=True); time.sleep(90); continue
            return json.loads(body)
        except Exception as e:  # noqa
            _mb_last = time.time()
            print("  movebank fetch failed:", repr(e)[:160], flush=True)
            time.sleep(30 + 45 * i)
    return None

def mb_locs(study, names, **kw):
    """{name: [[t_sec, lat, lon], ...]} for the named animals, or None when Movebank did not answer."""
    j = mb_get(dict({"study_id": study, "individual_local_identifiers": names, "sensor_type": "gps"}, **kw))
    if not isinstance(j, dict): return None
    out = {n: [] for n in names}
    for ind in j.get("individuals", []):
        lst = out.setdefault(ind.get("individual_local_identifier"), [])
        for l in ind.get("locations") or []:
            try: lst.append([l["timestamp"] / 1000.0, float(l["location_lat"]), float(l["location_long"])])
            except Exception: pass
    return out

def mb_names(study):
    j = mb_get({"entity_type": "individual", "study_id": study}, tries=2)
    return [x.get("local_identifier") for x in j if x.get("local_identifier")] if isinstance(j, list) else []

def mb_tid(study, name):
    return "mb-%s-%s" % (study, re.sub(r"[^a-z0-9]+", "-", str(name).lower()).strip("-")[:40])

def mb_display(name):
    """'Louis / DER AU050 (eobs 3264)' is shown as 'Louis'."""
    return re.sub(r"\s*\+\s*$", "", str(name).split(" / ")[0]).strip() or str(name)

def mb_track(c, name):
    study = c["study"]
    tid = mb_tid(study, name)
    path = os.path.join(DATA, "tracks", tid + ".json")
    old = jload(path, {})
    have = old.get("pts") or []
    start = have[-1][0] - 86400 if have else NOW.timestamp() - c.get("history_days", 45) * 86400
    life = bool(old.get("life"))
    if c.get("life_daily") and not life:
        # once: the whole life at about one fix a day, so years of travel fit in a small file
        g0 = mb_locs(study, [name], event_reduction_profile="EURING_01")
        r0 = (g0 or {}).get(name)
        if r0:
            first = have[0][0] if have else start
            have = merge(clean([q for q in r0 if q[0] < first], c["vmax_kmh"], bin_s=3600), have)
            life = True
    got = mb_locs(study, [name], timestamp_start=int(start * 1000), timestamp_end=int(NOW.timestamp() * 1000))
    raw = (got or {}).get(name)
    if raw:
        pts = merge([p for p in have if p[0] < start], clean(raw, c["vmax_kmh"], bin_s=c.get("bin_s", 900)))
    else:
        pts = have
        if got is None: print("  movebank gave no answer for", name, "- keeping what we have", flush=True)
    rec = {"id": tid, "name": mb_display(name), "species": c["species"], "sci": c["sci"], "group": c["group"],
           "info": {"name": mb_display(name), "tag": str(name)}, "source": c["credit"], "pts": pts}
    if life: rec["life"] = True
    jsave(path, rec)
    return rec

def mb_fresh(c, used, days=5):
    """Another animal in the same study that reported in the last few days: (name, last_t) or None."""
    names = [n for n in mb_names(c["study"]) if n not in used and " + " not in n]
    best = None
    for i in range(0, min(len(names), 48), 8):
        got = mb_locs(c["study"], names[i:i + 8], max_events_per_individual=1) or {}
        for n, pts in got.items():
            if pts and n in names:
                t = max(p[0] for p in pts)
                if NOW.timestamp() - t <= days * 86400 and (best is None or t > best[1]): best = (n, t)
    return best

# ---------------------------------------------------------------- photos
def wiki_photo(title, photos):
    """Lead photo of the species' Wikipedia article, saved with its credit."""
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    if slug in photos and os.path.exists(os.path.join(DATA, "photos", slug + ".jpg")): return slug
    if OFFLINE: return None
    b = fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + urllib.parse.quote(title.replace(" ", "_")), timeout=40)
    try:
        j = json.loads(b); src = (j.get("originalimage") or j.get("thumbnail"))["source"]
    except Exception as e:
        print("  photo: no summary image for", title, repr(e), (b or b"")[:120]); return None
    time.sleep(1.5)
    src = src.split("?")[0]
    fname = urllib.parse.unquote(src.split("/")[-1])
    if "/thumb/" in src: fname = urllib.parse.unquote(src.split("/thumb/")[1].split("/")[2])
    if not fname.lower().endswith((".jpg", ".jpeg", ".png")):
        print("  photo: skipping non-photo file", fname); return None
    meta = fetch("https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=extmetadata%7Curl&iiurlwidth=640&titles=File:" + urllib.parse.quote(fname), timeout=40)
    try:
        page = next(iter(json.loads(meta)["query"]["pages"].values())); ii = page["imageinfo"][0]; em = ii.get("extmetadata", {})
        artist = re.sub(r"<[^>]+>", "", html.unescape((em.get("Artist") or {}).get("value", ""))).strip()
        lic = (em.get("LicenseShortName") or {}).get("value", "")
        img = fetch(ii.get("thumburl") or ii["url"], timeout=60)
        if not img or not lic:
            print("  photo: missing image or license for", title, bool(img), lic); return None
        time.sleep(1.5)
        os.makedirs(os.path.join(DATA, "photos"), exist_ok=True)
        with open(os.path.join(DATA, "photos", slug + ".jpg"), "wb") as f: f.write(img)
        photos[slug] = {"file": "photos/%s.jpg" % slug, "artist": artist[:120], "license": lic, "page": ii.get("descriptionurl", "")}
        return slug
    except Exception as e:
        print("  photo failed for", title, e); return None

# ---------------------------------------------------------------- past (archive) animals
def build_past(cfg_slot, adoption):
    out_path = os.path.join(DATA, "past", cfg_slot["slot"] + ".json")
    prev = jload(out_path)
    if prev and prev.get("key") == cfg_slot["key"] and prev.get("v") == 4: return prev
    segs = []
    extra = {}
    try:
        with open(os.path.join(ROOT, "scan", "out3", "atn_stats.csv"), encoding="utf-8") as f:
            for r in csv.DictReader(f): extra[r["dataset"]] = r
    except Exception:
        pass
    for path in sorted(glob.glob(os.path.join(CACHE, "atn", "atn_*_%s_trajectory_*.csv.gz" % cfg_slot["key"]))):
        with gzip.open(path, "rt", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        # satellite fixes come graded; each day keeps its best grades and only
        # falls back to rough ones when the day would otherwise be nearly empty
        byday = {}
        for r in rows:
            lc = r.get("lc")
            if lc in ("Z", "nan", ""): continue
            try: p = [dt.datetime.fromisoformat(r["time"].replace("Z", "+00:00")).timestamp(), float(r["lat"]), float(r["lon"])]
            except Exception: continue
            byday.setdefault(int(p[0] // 86400), []).append((0 if lc in ("G", "3", "2", "1") else 1 if lc in ("0", "A") else 2, p))
        pts = []
        for d, lst in byday.items():
            chosen = [p for g, p in lst if g == 0]
            if len(chosen) < 6: chosen += [p for g, p in lst if g == 1]
            if len(chosen) < 4: chosen += [p for g, p in lst if g == 2]
            pts += chosen
        pts = clean(pts, cfg_slot["vmax_kmh"])
        if len(pts) < 30: continue
        # keep the longest stretch with no silence longer than 4 days
        runs, cur = [], [pts[0]]
        for p in pts[1:]:
            if p[0] - cur[-1][0] > 4 * 86400: runs.append(cur); cur = []
            cur.append(p)
        runs.append(cur)
        run = max(runs, key=lambda r: r[-1][0] - r[0][0])
        day0 = int(run[0][0] // 86400 * 86400) + 86400      # start at the first full day
        run = [p for p in run if p[0] >= day0]
        if len(run) < 30: continue
        days = int((run[-1][0] - day0) // 86400)             # full days only
        if days < 14: continue
        run = [p for p in run if p[0] < day0 + days * 86400]
        ptt = re.search(r"atn_(\d+)_", os.path.basename(path)).group(1)
        ex = extra.get(os.path.basename(path)[:-7], {})
        segs.append({"tag": ptt, "sex": ex.get("sex", ""), "stage": ex.get("stage", ""), "rec_start": dt.datetime.fromtimestamp(day0, dt.timezone.utc).strftime("%Y-%m-%d"), "days": days,
                     "pts": [[int(p[0] - day0), p[1], p[2]] for p in run], "per_day": round(len(run) / days, 1)})
    # densest long recordings first, so the first animal she meets is a good one
    segs.sort(key=lambda s: -(s["days"] * min(s["per_day"], 6)))
    start = 0
    for s in segs:
        s["start_day"] = start; start += s["days"]
    out = {"v": 4, "slot": cfg_slot["slot"], "key": cfg_slot["key"], "species": cfg_slot["species"], "sci": cfg_slot["sci"], "total_days": start, "segments": segs}
    jsave(out_path, out)
    print("past", cfg_slot["slot"], "segments", len(segs), "total days", start, "first:", [(s["tag"], s["days"], s["per_day"]) for s in segs[:5]])
    return out

def past_segments(c, tracks):
    """tracks: (name, [[t, lat, lon], ...]) pairs. Each animal's longest unbroken stretch, one after another."""
    segs, total = [], 0
    for n, raw in tracks:
        pts = clean(raw, c["vmax_kmh"], bin_s=c.get("bin_s", 3600))
        if len(pts) < 30: continue
        runs, cur = [], [pts[0]]
        for q in pts[1:]:
            if q[0] - cur[-1][0] > c.get("max_gap_days", 4) * 86400: runs.append(cur); cur = []
            cur.append(q)
        runs.append(cur)
        run = max(runs, key=lambda r: r[-1][0] - r[0][0])
        day0 = int(run[0][0] // 86400 * 86400) + 86400
        run = [q for q in run if q[0] >= day0]
        if len(run) < 30: continue
        days = int((run[-1][0] - day0) // 86400)
        if days < c.get("min_days", 14): continue
        days = min(days, c.get("max_days_each", 400))
        run = [q for q in run if q[0] < day0 + days * 86400]
        segs.append({"tag": n, "sex": "", "stage": "", "rec_start": dt.datetime.fromtimestamp(day0, dt.timezone.utc).strftime("%Y-%m-%d"), "days": days,
                     "pts": [[int(q[0] - day0), round(q[1], 5), round(q[2], 5)] for q in run], "per_day": round(len(run) / days, 1)})
        total += days
        print("  past", c["slot"], n, "days", days, "points", len(run), flush=True)
        if total >= c.get("max_days", 1500): break
    return segs

def past_save(c, segs, prev):
    out_path = os.path.join(DATA, "past", c["slot"] + ".json")
    if not segs:
        print("  past", c["slot"], "has no usable tracks yet", flush=True)
        return prev or {"v": 4, "slot": c["slot"], "key": c["key"], "species": c["species"], "sci": c["sci"], "total_days": 0, "segments": []}
    segs.sort(key=lambda s: -(s["days"] * min(s["per_day"], 6)))
    start = 0
    for sg in segs:
        sg["start_day"] = start; start += sg["days"]
    out = {"v": 4, "slot": c["slot"], "key": c["key"], "species": c["species"], "sci": c["sci"], "total_days": start, "segments": segs}
    jsave(out_path, out)
    print("past", c["slot"], "segments", len(segs), "total days", start)
    return out

def build_past_mb(c):
    """Past animals from a Movebank study on the open feed."""
    prev = jload(os.path.join(DATA, "past", c["slot"] + ".json"))
    if prev and prev.get("key") == c["key"] and prev.get("v") == 4 and prev.get("segments"): return prev
    names = c.get("animals") or mb_names(c["study"])
    def tracks():
        for n in names[:c.get("max_animals", 12)]:
            raw = (mb_locs(c["study"], [n]) or {}).get(n)
            if raw: yield mb_display(n), raw
            else: print("  past", c["slot"], "nothing for", n, flush=True)
    return past_save(c, past_segments(c, tracks()), prev)

def repo_csv(c):
    """Path of the dataset's track file, downloaded once from the Movebank Data Repository."""
    path = os.path.join(CACHE, "repo", c["slot"] + (".csv.zip" if c.get("zip") else ".csv"))
    if os.path.exists(path) and os.path.getsize(path) > 1000: return path
    if OFFLINE: return None
    os.makedirs(os.path.dirname(path), exist_ok=True)
    try:
        req = urllib.request.Request(c["url"], headers={"User-Agent": MB_UA})
        with urllib.request.urlopen(req, timeout=300) as r, open(path + ".part", "wb") as f:
            while True:
                chunk = r.read(1 << 20)
                if not chunk: break
                f.write(chunk)
        os.replace(path + ".part", path)
        print("  past", c["slot"], "downloaded", os.path.getsize(path), "bytes", flush=True)
        return path
    except Exception as e:
        print("  past", c["slot"], "download failed:", repr(e)[:160], flush=True)
        return None

def build_past_repo(c):
    """Past animals from a published Movebank Data Repository file (plain or zipped CSV)."""
    prev = jload(os.path.join(DATA, "past", c["slot"] + ".json"))
    if prev and prev.get("key") == c["key"] and prev.get("v") == 4 and prev.get("segments"): return prev
    path = repo_csv(c)
    if not path: return prev or {"v": 4, "slot": c["slot"], "key": c["key"], "species": c["species"], "sci": c["sci"], "total_days": 0, "segments": []}
    if c.get("zip"):
        z = zipfile.ZipFile(path)
        f = io.TextIOWrapper(z.open([n for n in z.namelist() if n.endswith(".csv")][0]), encoding="utf-8", errors="replace")
    else:
        f = open(path, encoding="utf-8", errors="replace")
    per, step = {}, c.get("bin_s", 3600) / 4.0      # thin very dense tags while reading, to keep memory small
    with f:
        for r in csv.DictReader(f):
            if (r.get("visible") or "true").lower() == "false": continue
            if c.get("sci") and r.get("individual-taxon-canonical-name") not in (None, "", c["sci"]): continue
            try:
                ts = r["timestamp"]
                t = calendar.timegm((int(ts[0:4]), int(ts[5:7]), int(ts[8:10]), int(ts[11:13]), int(ts[14:16]), int(ts[17:19])))
                la, lo = float(r["location-lat"]), float(r["location-long"])
            except Exception:
                continue
            lst = per.setdefault(r.get("individual-local-identifier") or "?", [])
            if lst and 0 <= t - lst[-1][0] < step: continue
            lst.append([t, la, lo])
    order = sorted(per.items(), key=lambda kv: -len(kv[1]))[:c.get("max_animals", 12)]
    return past_save(c, past_segments(c, order), prev)

# ---------------------------------------------------------------- main
def main():
    cfg = jload(os.path.join(ROOT, "pipeline", "config.json"))
    state = jload(os.path.join(DATA, "state.json"), {"slots": {}, "photos": {}})
    photos = state.setdefault("photos", {})
    adoption = cfg["adoption_date"]
    today = NOW.strftime("%Y-%m-%d")
    listing = oc_list() or {}
    used = set()
    for s in state["slots"].values():
        used.add(s["current"]["id"]); used.update(h["id"] for h in s.get("history", []))
    used.update(c["id"] for c in cfg["live"])
    live_out = []
    for c in cfg["live"]:
        src = c["source"]
        slot = state["slots"].setdefault(c["slot"], {"current": {"source": src, "id": c["id"], "since": max(adoption, today) if today > adoption else adoption}, "history": [], "events": []})
        cur = slot["current"]

        def pull(aid):
            if src == "movebank": return mb_track(c, aid)
            raw = oc_track(aid)
            path = os.path.join(DATA, "tracks", "oc-%d.json" % aid)
            old = jload(path, {})
            pts = merge(old.get("pts"), clean(raw, c["vmax_kmh"])) if raw else (old.get("pts") or [])
            info = listing.get(aid) or old.get("info") or {}
            common, sci = split_species(info.get("species"))
            rec = {"id": "oc-%d" % aid, "name": info.get("name") or old.get("name") or "", "species": common, "sci": sci, "group": c["group"],
                   "info": {k: info.get(k) for k in ("name", "species", "cat", "length", "weight", "gender", "tagged", "stage")},
                   "source": "OCEARCH", "pts": pts}
            jsave(path, rec)
            return rec

        def another():
            """A fresh animal of the same kind for this slot: (id, name) or None."""
            if src == "movebank":
                f = mb_fresh(c, used)
                return (f[0], mb_display(f[0])) if f else None
            if not listing: return None
            want = (listing.get(cur["id"]) or rec["info"]).get("species"); cat = (listing.get(cur["id"]) or rec["info"]).get("cat")
            def fresh(a):
                t = parse_iso(a.get("last_move") or ""); return t is not None and (NOW - t).days <= 5 and a["id"] not in used
            cands = [a for a in listing.values() if fresh(a) and a.get("species") == want] or [a for a in listing.values() if fresh(a) and a.get("cat") == cat]
            if not cands: return None
            new = max(cands, key=lambda a: a["last_move"])
            return (new["id"], new["name"])

        try:
            rec = pull(cur["id"])
            last_t = rec["pts"][-1][0] if rec["pts"] else 0
            silent = (NOW.timestamp() - last_t) / 86400 if last_t else 9999
            print(c["slot"], rec["name"], "points", len(rec["pts"]), "silent days", round(silent, 1), flush=True)
            if silent > cfg["silent_days"]:
                new = another()
                if new:
                    slot["history"].append({"id": cur["id"], "track": rec["id"], "name": rec["name"], "species": rec["species"], "from": cur["since"], "to": today})
                    slot["events"].append({"n": len(slot["events"]) + 1, "date": today, "from": rec["name"], "to": new[1]})
                    slot["current"] = cur = {"source": src, "id": new[0], "since": today}
                    used.add(new[0])
                    rec = pull(new[0])
                    print("  swapped to", rec["name"], flush=True)
        except Exception as e:  # one animal's trouble must not stop the others
            print("  ", c["slot"], "failed:", repr(e)[:200], flush=True)
            prev = next((x for x in (jload(os.path.join(DATA, "manifest.json"), {}) or {}).get("live", []) if x.get("slot") == c["slot"]), None)
            if prev: live_out.append(prev)
            continue
        if not rec["pts"] and src == "movebank":
            print("  ", c["slot"], "has no track yet; leaving it off the page this time", flush=True)
            continue
        photo = wiki_photo(cfg["wiki"].get(rec["sci"], rec["species"]), photos) if rec["sci"] or rec["species"] else None
        live_out.append({"slot": c["slot"], "group": c["group"], "track": rec["id"], "name": rec["name"], "species": rec["species"], "sci": rec["sci"],
                         "info": rec["info"], "since": cur["since"], "last": rec["pts"][-1] if rec["pts"] else None, "photo": photo,
                         "history": slot["history"], "events": slot["events"], "source": rec["source"], "land": bool(c.get("land"))})
        time.sleep(1)
    past_out = []
    for c in cfg["past"]:
        try:
            p = build_past_mb(c) if c.get("source") == "movebank" else build_past_repo(c) if c.get("source") == "repo" else build_past(c, adoption)
        except Exception as e:  # noqa
            print("  past", c["slot"], "failed:", repr(e)[:200], flush=True); continue
        if not p.get("segments"): continue
        photo = wiki_photo(c.get("wiki", c["species"]), photos)
        past_out.append({"slot": c["slot"], "species": c["species"], "sci": c["sci"], "file": "past/%s.json" % c["slot"], "total_days": p["total_days"],
                         "segments": [{"tag": s["tag"], "sex": s.get("sex", ""), "stage": s.get("stage", ""), "rec_start": s["rec_start"], "days": s["days"], "start_day": s["start_day"]} for s in p["segments"]],
                         "photo": photo, "source": c.get("credit", "NOAA Animal Telemetry Network"), "land": bool(c.get("land"))})
    jsave(os.path.join(DATA, "state.json"), state)
    jsave(os.path.join(DATA, "manifest.json"), {"generated": NOW.strftime("%Y-%m-%dT%H:%M:%SZ"), "adoption_date": adoption, "silent_days": cfg["silent_days"],
                                                "live": live_out, "past": past_out, "photos": photos})
    print("manifest written:", len(live_out), "live,", len(past_out), "past")

if __name__ == "__main__":
    main()
