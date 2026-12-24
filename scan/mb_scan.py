#!/usr/bin/env python3
"""One-off look at Movebank's public feed, run by GitHub Actions (scan.yml).

1. Bald eagles and white storks: which animals are reporting, how much data each
   has and how far each has travelled.
2. The list of public studies, saved so it can be searched by name.
3. Colourful birds and primates: which studies answer, how many animals, how fresh.
Standard library only. Results go to scan/out4/.
"""
import csv, datetime as dt, json, math, os, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out4")
os.makedirs(OUT, exist_ok=True)
MB = "https://www.movebank.org/movebank/service/public/json"
UA = "animal-tracker-gift/1.0 (personal non-commercial gift site)"
T0 = time.time()
RUN = {}
try:
    with open(os.path.join(HERE, "run.txt"), encoding="utf-8") as _f:
        for _l in _f:
            if "=" in _l and not _l.startswith("#"):
                RUN[_l.split("=", 1)[0].strip()] = _l.split("=", 1)[1].strip()
except Exception:
    pass
BUDGET = float(RUN.get("SCAN_MINUTES", "44")) * 60
NOW = time.time()
CAP = 60_000_000
LOG = []
PHASES = set((RUN.get("SCAN_PHASES") or "eagles,storks,studies,cands").split(","))


def say(*a):
    line = "[%5.0fs] " % (time.time() - T0) + " ".join(str(x) for x in a)
    print(line, flush=True)
    LOG.append(line)


def left():
    return BUDGET - (time.time() - T0)


def save(name, obj):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, "log.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(LOG) + "\n")


_last = 0.0


def get(params, timeout=240, tries=3, label=""):
    """One request at a time, with a pause; Movebank refuses quick repeats."""
    global _last
    url = MB + "?" + urllib.parse.urlencode(params, doseq=True, quote_via=urllib.parse.quote)
    for i in range(tries):
        wait = 6 - (time.time() - _last)
        if wait > 0:
            time.sleep(wait)
        t = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read(CAP + 1)
            _last = time.time()
            if len(body) > CAP:
                say(label, "too big, stopped at", CAP, "bytes")
                return None
            head = body[:300].decode("utf-8", "replace")
            if "rate limiting" in head:
                say(label, "rate limited, sleeping 90 s")
                time.sleep(90)
                continue
            try:
                j = json.loads(body)
            except Exception:
                say(label, "not json:", len(body), "bytes:", head[:160].replace("\n", " "))
                return None
            say(label, "ok", len(body), "bytes", "%.1f s" % (_last - t))
            return j
        except Exception as e:  # noqa
            _last = time.time()
            say(label, "failed", repr(e)[:160], "%.1f s" % (time.time() - t))
            time.sleep(30 + 45 * i)
    return None


def hav(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dl = math.radians(b[1] - a[1])
    x = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 12742 * math.asin(min(1, math.sqrt(x)))


def iso(t):
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%d %H:%M")


def pts_of(locs):
    out = []
    for l in locs or []:
        try:
            la, lo, ts = float(l["location_lat"]), float(l["location_long"]), float(l["timestamp"]) / 1000
        except Exception:
            continue
        if abs(la) <= 90 and abs(lo) <= 180 and not (la == 0 and lo == 0):
            out.append((ts, la, lo))
    return sorted(out)


def stats(locs, vmax):
    pts = pts_of(locs)
    out = []
    for p in pts:
        if out:
            d = hav(out[-1][1:], p[1:])
            h = max((p[0] - out[-1][0]) / 3600, 1e-6)
            if d > 5 and d / h > vmax:
                continue
        out.append(p)
    if not out:
        return None
    days = {}
    for p in out:
        days.setdefault(int(p[0] // 86400), []).append(p)
    hourly = []
    for p in out:
        if not hourly or p[0] - hourly[-1][0] >= 3600:
            hourly.append(p)
    path = sum(hav(hourly[i][1:], hourly[i + 1][1:]) for i in range(len(hourly) - 1))
    lat = [p[1] for p in out]
    lon = [p[2] for p in out]
    per_day = sorted(len(v) for v in days.values())
    gaps = sorted(out[i + 1][0] - out[i][0] for i in range(len(out) - 1)) or [0]
    return {"n": len(out), "raw": len(pts), "first": iso(out[0][0]), "last": iso(out[-1][0]),
            "silent_days": round((NOW - out[-1][0]) / 86400, 1),
            "days_with_fixes": len(days), "span_days": round((out[-1][0] - out[0][0]) / 86400, 1),
            "median_fixes_per_day": per_day[len(per_day) // 2], "median_gap_min": round(gaps[len(gaps) // 2] / 60, 1),
            "path_km": round(path), "bbox_diag_km": round(hav((min(lat), min(lon)), (max(lat), max(lon)))),
            "bbox": [round(min(lat), 3), round(min(lon), 3), round(max(lat), 3), round(max(lon), 3)],
            "last_pos": [round(out[-1][1], 4), round(out[-1][2], 4)]}


def individuals(study):
    j = get({"entity_type": "individual", "study_id": study}, label="individuals %s" % study, tries=2)
    return [x.get("local_identifier") for x in j] if isinstance(j, list) else None


def events(study, names=None, label="", sensor="gps", timeout=240, tries=2, **kw):
    params = {"study_id": study}
    if names:
        params["individual_local_identifiers"] = names
    if sensor:
        params["sensor_type"] = sensor
    params.update(kw)
    j = get(params, timeout=timeout, tries=tries, label=label)
    if not isinstance(j, dict):
        return None
    res = {}
    for i in j.get("individuals", []):
        k = i.get("individual_local_identifier")
        cur = res.setdefault(k, {"sci": i.get("individual_taxon_canonical_name"), "locs": []})
        cur["locs"] += i.get("locations") or []
    return res


def deep_look(study, names, vmax, key, recent_days=90):
    """Latest fix for every animal, then recent and whole-life tracks for the fresh ones."""
    rows = {}
    for i in range(0, len(names), 8):
        got = events(study, names[i:i + 8], label="%s latest %d" % (key, i), max_events_per_individual=1) or {}
        for n in names[i:i + 8]:
            p = pts_of((got.get(n) or {}).get("locs"))
            rows[n] = {"last": iso(p[-1][0]) if p else None, "silent_days": round((NOW - p[-1][0]) / 86400, 1) if p else None,
                       "last_pos": [round(p[-1][1], 4), round(p[-1][2], 4)] if p else None}
        save(key + ".json", rows)
        if left() < 0:
            return rows
    fresh = [n for n in names if rows[n]["silent_days"] is not None and rows[n]["silent_days"] <= 10]
    say(key, "fresh animals:", fresh)
    start = int((NOW - recent_days * 86400) * 1000)
    for n in fresh:
        got = events(study, [n], label="%s recent %s" % (key, n[:14]), timestamp_start=start, timestamp_end=int(NOW * 1000))
        rows[n]["recent_%dd" % recent_days] = stats((got or {}).get(n, {}).get("locs"), vmax) if got else "no answer"
        save(key + ".json", rows)
    for n in fresh:
        got = events(study, [n], label="%s daily %s" % (key, n[:14]), event_reduction_profile="EURING_01")
        rows[n]["whole_life_daily"] = stats((got or {}).get(n, {}).get("locs"), vmax) if got else "no answer"
        save(key + ".json", rows)
    return rows


BIRDS_HIGH = ["macaw", "parrot", "parakeet", "cockatoo", "amazona", "lorikeet", "kea ", "kakapo", "psitta", "anodorhynchus",
              "toucan", "aracari", "ramphast", "hornbill", "turaco", "quetzal", "hummingbird", "bird of paradise", "flamingo",
              "oilbird", "peafowl", "peacock", "hoopoe", "bee-eater", "roller", "kingfisher", "puffin", "spoonbill"]
PRIMATES = ["monkey", "baboon", "capuchin", "macaque", "lemur", "sifaka", "gibbon", "orangutan", "chimp", "gorilla", "howler",
            "ateles", "cebus", "alouatta", "papio", "macaca", "rhinopithecus", "primate", "langur", "colobus", "vervet",
            "mandrill", "tamarin", "marmoset", "kinkajou", "frugivore", "sloth", "tapir", "giraffe", "zebra", "lion", "cheetah",
            "leopard", "wolf", "bear"]
BIRDS_MID = ["crane", "swan", "pelican", "ibis", "egret", "heron", "vulture", "condor", "albatross", "owl"]


def look_at_study(st, group, deep=False):
    sid = st["id"]
    row = {"id": sid, "name": st.get("name"), "group": group, "sensors": st.get("sensor_type_ids"), "terms_suspended": st.get("suspend_license_terms")}
    names = individuals(sid)
    row["animals"] = len(names) if names is not None else None
    if not names:
        return row
    got = None
    if len(names) <= 60:
        got = events(sid, None, label="latest all %s" % sid, timeout=70, tries=1, max_events_per_individual=1)
    if not got:
        got = {}
        for i in range(0, min(len(names), 24), 8):
            got.update(events(sid, names[i:i + 8], label="latest part %s" % sid, timeout=120, tries=1, max_events_per_individual=1) or {})
    if not got:
        got = events(sid, names[:8], label="latest any-sensor %s" % sid, sensor=None, timeout=120, tries=1, max_events_per_individual=1) or {}
        row["note"] = "no gps answer; tried without a sensor type"
    lasts = []
    for n, v in got.items():
        p = pts_of(v["locs"])
        if p:
            lasts.append((p[-1][0], n, p[-1][1], p[-1][2], v.get("sci")))
    lasts.sort(reverse=True)
    row["answered"] = len(got)
    row["latest_by_animal"] = {x[1]: [iso(x[0]), x[4]] for x in lasts[:45]}
    row["species"] = sorted({x[4] for x in lasts if x[4]})
    if lasts:
        row["newest"] = iso(lasts[0][0])
        row["oldest_of_latest"] = iso(lasts[-1][0])
        row["fresh_7d"] = sum(1 for x in lasts if NOW - x[0] <= 7 * 86400)
        row["freshest"] = [{"name": x[1], "last": iso(x[0]), "pos": [round(x[2], 3), round(x[3], 3)]} for x in lasts[:5]]
    if deep and names and left() > 300:
        tracks = []
        for n in names[:4]:
            g = events(sid, [n], label="daily %s %s" % (sid, str(n)[:12]), timeout=150, tries=1, event_reduction_profile="EURING_01")
            s = stats((g or {}).get(n, {}).get("locs"), 60) if g else None
            if s:
                tracks.append({"name": n, "first": s["first"], "last": s["last"], "days_with_fixes": s["days_with_fixes"], "path_km": s["path_km"], "bbox_diag_km": s["bbox_diag_km"], "n": s["n"]})
        row["sample_tracks"] = tracks
    return row


def fetch(url, timeout=60, cap=3_000_000, accept="application/json"):
    t = time.time()
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read(cap)
            say("fetch", r.status, len(body), "bytes", "%.1f s" % (time.time() - t), r.geturl()[:150])
            return body, r.geturl()
    except Exception as e:  # noqa
        say("fetch failed", repr(e)[:160], url[:150])
        return None, None


def round3():
    out = {"datacite": {}, "dspace": {}, "pages": {}}
    words = ["jaguar", "elephant", "baboon", "monkey", "vervet", "capuchin", "lemur", "orangutan", "hornbill", "toucan", "macaw",
             "parrot", "cockatoo", "stork", "crane", "flamingo", "swan", "sloth", "giraffe", "wolf", "eagle"]
    for w in words:
        b, _ = fetch("https://api.datacite.org/dois?prefix=10.5441&query=" + urllib.parse.quote(w) + "&page%5Bsize%5D=40")
        rows = []
        try:
            for d in json.loads(b)["data"]:
                a = d["attributes"]
                rows.append({"doi": a.get("doi"), "title": (a.get("titles") or [{}])[0].get("title"), "year": a.get("publicationYear"),
                             "rights": [r.get("rights") or r.get("rightsIdentifier") for r in a.get("rightsList") or []], "sizes": a.get("sizes"),
                             "url": a.get("url"), "version_of": [r.get("relatedIdentifier") for r in a.get("relatedIdentifiers") or [] if r.get("relationType") in ("IsVersionOf", "IsPartOf")][:2]})
        except Exception as e:  # noqa
            say("datacite", w, "unreadable", repr(e)[:100])
        out["datacite"][w] = rows
        say("datacite", w, len(rows))
        save("repo.json", out)
        time.sleep(1)
    base = "https://datarepository.movebank.org/server/api"
    for w in ["jaguar", "elephant Etosha", "baboon", "hornbill", "vervet", "white stork Bavaria", "black-necked crane"]:
        b, _ = fetch(base + "/discover/search/objects?dsoType=item&size=8&query=" + urllib.parse.quote(w))
        items = []
        try:
            objs = json.loads(b)["_embedded"]["searchResult"]["_embedded"]["objects"]
            for o in objs:
                it = o["_embedded"]["indexableObject"]
                md = it.get("metadata", {})
                row = {"uuid": it.get("uuid"), "name": it.get("name"), "handle": it.get("handle"),
                       "rights": [x.get("value") for x in md.get("dc.rights", []) + md.get("dc.rights.uri", [])],
                       "doi": [x.get("value") for x in md.get("dc.identifier.uri", []) + md.get("dc.identifier", [])][:3], "files": []}
                items.append(row)
        except Exception as e:  # noqa
            say("dspace", w, "unreadable", repr(e)[:100], (b or b"")[:200])
        for row in items[:5]:
            b2, _ = fetch(base + "/core/items/%s/bundles" % row["uuid"])
            try:
                for bu in json.loads(b2)["_embedded"]["bundles"]:
                    if bu.get("name") != "ORIGINAL":
                        continue
                    b3, _ = fetch(bu["_links"]["bitstreams"]["href"] + "?size=40")
                    for bs in json.loads(b3)["_embedded"]["bitstreams"]:
                        row["files"].append({"name": bs.get("name"), "bytes": bs.get("sizeBytes"), "content": bs["_links"]["content"]["href"]})
            except Exception as e:  # noqa
                say("dspace files", row["name"], "unreadable", repr(e)[:100])
            time.sleep(1)
        out["dspace"][w] = items
        save("repo.json", out)
    for doi in ["10.5441/001/1.625", "10.5441/001/1.v1cs4nn0_3"]:
        b, final = fetch("https://doi.org/" + doi, accept="text/html")
        out["pages"][doi] = {"final": final, "head": (b or b"")[:1500].decode("utf-8", "replace")}
    save("repo.json", out)
    names = individuals(21231406) or []
    say("sw germany storks listed", len(names))
    rows = {}
    for i in range(0, len(names), 8):
        got = events(21231406, names[i:i + 8], label="storks all latest %d" % i, max_events_per_individual=1) or {}
        for n in names[i:i + 8]:
            pp = pts_of((got.get(n) or {}).get("locs"))
            rows[n] = [iso(pp[-1][0]), round((NOW - pp[-1][0]) / 86400, 1), round(pp[-1][1], 3), round(pp[-1][2], 3)] if pp else None
        save("storks_all.json", rows)
    say("storks fresh in 10 days:", [n for n, v in rows.items() if v and v[1] <= 10])
    j = get({"entity_type": "individual", "study_id": 53460105}, label="baboons individuals", tries=1)
    say("baboons on the open feed:", len(j) if isinstance(j, list) else j)



def csv_stats(path, name):
    """Per-animal summary of a Movebank CSV (plain or zipped)."""
    import io, zipfile
    if name.endswith(".zip"):
        z = zipfile.ZipFile(path)
        inner = [n for n in z.namelist() if n.endswith(".csv")][0]
        f = io.TextIOWrapper(z.open(inner), encoding="utf-8", errors="replace")
    else:
        f = open(path, encoding="utf-8", errors="replace")
    rd = csv.DictReader(f)
    per = {}
    for r in rd:
        try:
            la, lo = float(r["location-lat"]), float(r["location-long"])
            t = dt.datetime.strptime(r["timestamp"][:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=dt.timezone.utc).timestamp()
        except Exception:
            continue
        if (r.get("visible") or "true").lower() == "false":
            continue
        k = r.get("individual-local-identifier") or "?"
        d = per.setdefault(k, {"sci": r.get("individual-taxon-canonical-name"), "sensor": r.get("sensor-type"), "locs": []})
        d["locs"].append({"timestamp": t * 1000, "location_lat": la, "location_long": lo})
    f.close()
    out = {}
    for k, d in per.items():
        st = stats(d["locs"], 150) or {}
        out[k] = {"sci": d["sci"], "sensor": d["sensor"], "n": st.get("n"), "first": st.get("first"), "last": st.get("last"), "days_with_fixes": st.get("days_with_fixes"),
                  "span_days": st.get("span_days"), "per_day": st.get("median_fixes_per_day"), "gap_min": st.get("median_gap_min"), "path_km": st.get("path_km"),
                  "bbox_diag_km": st.get("bbox_diag_km"), "bbox": st.get("bbox")}
    return out


def round4():
    base = "https://datarepository.movebank.org/server/api"
    out = {}
    wants = [("jaguar", "Jaguar movement database", ["Pantan"]), ("elephant Etosha", "African elephants in Etosha", ["2018).csv"]),
             ("baboon Laikipia", "Laikipia", ["gps.csv"]), ("hornbill", "Asian forest hornbills", ["India.csv"]),
             ("macaw", "Macaw", [".csv"]), ("toucan", "toucans", ["gps"]), ("chacma baboon Walton", "chacma", [".csv"]),
             ("whooper swan Latvia", "whooper swan", ["gps"]), ("cockatoo", "cockatoo", [".csv"]), ("lemur", "lemur", [".csv"]),
             ("capuchin", "capuchin", [".csv"]), ("spider monkey", "monkey", [".csv"]), ("kinkajou", "kinkajou", [".csv"]), ("sloth", "sloth", [".csv"])]
    for q, must, pats in wants:
        b, _ = fetch(base + "/discover/search/objects?dsoType=item&size=6&query=" + urllib.parse.quote(q))
        row = {"hits": []}
        out[q] = row
        try:
            objs = json.loads(b)["_embedded"]["searchResult"]["_embedded"]["objects"]
        except Exception as e:  # noqa
            say("search", q, "unreadable", repr(e)[:100])
            continue
        pick = None
        for o in objs:
            it = o["_embedded"]["indexableObject"]
            md = it.get("metadata", {})
            row["hits"].append({"name": it.get("name"), "handle": it.get("handle"), "rights": [x.get("value") for x in md.get("dc.rights", [])]})
            if pick is None and must.lower() in (it.get("name") or "").lower() and md.get("dc.rights"):
                pick = it
        if not pick:
            say("no match for", q)
            save("repo_tracks.json", out)
            continue
        row["picked"] = pick.get("name")
        row["rights"] = [x.get("value") for x in pick["metadata"].get("dc.rights", [])]
        files = []
        try:
            b2, _ = fetch(base + "/core/items/%s/bundles" % pick["uuid"])
            for bu in json.loads(b2)["_embedded"]["bundles"]:
                if bu.get("name") == "ORIGINAL":
                    b3, _ = fetch(bu["_links"]["bitstreams"]["href"] + "?size=40")
                    files = [(x.get("name"), x.get("sizeBytes"), x["_links"]["content"]["href"]) for x in json.loads(b3)["_embedded"]["bitstreams"]]
        except Exception as e:  # noqa
            say("files", q, "unreadable", repr(e)[:100])
        row["files"] = [[f[0], f[1]] for f in files]
        data = [f for f in files if "reference-data" not in f[0] and "-acc" not in f[0] and "README" not in f[0] and (f[0].endswith(".csv") or f[0].endswith(".csv.zip"))
                and any(p in f[0] for p in pats) and (f[1] or 0) < 130_000_000]
        row["tracks"] = {}
        for nm, size, href in data[:2]:
            tmp = os.path.join("/tmp", "dl_" + str(abs(hash(href))))
            try:
                req = urllib.request.Request(href, headers={"User-Agent": UA})
                t = time.time()
                with urllib.request.urlopen(req, timeout=300) as r, open(tmp, "wb") as fo:
                    while True:
                        chunk = r.read(1 << 20)
                        if not chunk:
                            break
                        fo.write(chunk)
                say("downloaded", nm[:60], os.path.getsize(tmp), "bytes", "%.0f s" % (time.time() - t))
                row["tracks"][nm] = csv_stats(tmp, nm)
                say("animals in", nm[:50], len(row["tracks"][nm]))
            except Exception as e:  # noqa
                say("download", nm[:60], "failed", repr(e)[:160])
                row["tracks"][nm] = "failed: " + repr(e)[:120]
            finally:
                if os.path.exists(tmp):
                    os.remove(tmp)
        save("repo_tracks.json", out)



def main():
    say("phases", sorted(PHASES), "budget min", BUDGET / 60)
    if "eagles" in PHASES:
        names = individuals(430263960) or []
        say("eagles listed", len(names))
        if names:
            deep_look(430263960, names, 140, "eagles")
    if "storks" in PHASES and left() > 0:
        names = individuals(21231406) or []
        alive = [n for n in names if " + " not in n]
        say("storks listed", len(names), "without a plus sign", alive)
        if alive:
            deep_look(21231406, alive, 120, "storks")
    studies = None
    if "studies" in PHASES and left() > 0:
        studies = get({"entity_type": "study"}, timeout=300, tries=2, label="study list")
        if isinstance(studies, list):
            say("studies listed", len(studies), "keys", sorted(studies[0].keys()) if studies else None)
            with open(os.path.join(OUT, "studies.json"), "w", encoding="utf-8") as f:
                json.dump(studies, f, ensure_ascii=False, separators=(",", ":"))
        else:
            studies = None
    if "cands" in PHASES and studies and left() > 0:
        rows, seen = [], set()
        plan = [("bird", BIRDS_HIGH, False, 8), ("primate", PRIMATES[:24], True, 6), ("bird2", BIRDS_MID, False, 5), ("mammal", PRIMATES[24:], False, 3)]
        for group, words, deep, cap in plan:
            for w in words:
                hits = [s for s in studies if w in (s.get("name") or "").lower() and s["id"] not in seen]
                say(group, repr(w), "matches", len(hits))
                for s in hits[:cap]:
                    if left() < 120:
                        break
                    seen.add(s["id"])
                    try:
                        rows.append(look_at_study(s, group + ":" + w.strip(), deep))
                    except Exception as e:  # noqa
                        say("study", s.get("id"), "error", repr(e)[:160])
                    save("candidates.json", rows)
                if left() < 120:
                    break
            if left() < 120:
                say("out of time in", group)
                break
        save("candidates.json", rows)
    if "round2" in PHASES:
        rows = []

        def storks(sid, key):
            names = individuals(sid) or []
            alive = [n for n in names if " + " not in n]
            say(key, "listed", len(names), "without a plus sign", len(alive))
            if alive:
                deep_look(sid, alive, 120, key)

        storks(212096177, "storks_oberschwaben")
        for sid, name, group, deep in [(6919912890, "Flamingo Sardinia", "bird", True), (6354078716, "Whooper Swan Iceland 2025", "bird", True),
                                       (2016993973, "Hornbill e-obs Cameroon", "bird", True), (37350671, "Hornbill northeast India", "bird-past", True),
                                       (9291121074, "Chacma baboon Walton", "primate-past", True), (17629305, "Laikipia leopards vervets baboons", "primate-past", True),
                                       (177002088, "Baboon troop Bonnell", "primate-past", True), (19411459, "Jaguar Pantanal", "past", True),
                                       (605129389, "Elephants Etosha", "past", True), (4124813, "Black-necked crane Bhutan", "bird-past", True)]:
            if left() < 600:
                say("skipping", name)
                continue
            try:
                rows.append(look_at_study({"id": sid, "name": name}, group, deep))
            except Exception as e:  # noqa
                say("study", sid, "error", repr(e)[:160])
            save("candidates2.json", rows)
        if left() > 120:
            storks(24442409, "storks_bavaria")
    if "round4" in PHASES:
        round4()
    if "round3" in PHASES:
        round3()
    save("done.json", {"finished": iso(time.time()), "seconds": round(time.time() - T0)})


if __name__ == "__main__":
    main()
