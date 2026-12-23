#!/usr/bin/env python3
"""Second discovery pass: feed details for the sources that answered."""
import json, os, re, time, urllib.request, datetime as dt
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out2"); os.makedirs(OUT, exist_ok=True)
UA = "animal-tracker-gift/0.1 (personal non-commercial project; github.com/CoachKevinGarcia/animal-tracker)"
log = []
def say(*a):
    s = " ".join(str(x) for x in a); print(s, flush=True); log.append(s)
def fetch(url, timeout=120):
    t0 = time.time()
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            b = r.read(); return r.status, b, round(time.time() - t0, 1)
    except urllib.error.HTTPError as e:
        return e.code, (e.read() or b"")[:2000], round(time.time() - t0, 1)
    except Exception as e:
        return 0, repr(e).encode(), round(time.time() - t0, 1)
def save(name, b):
    open(os.path.join(OUT, name), "wb").write(b if isinstance(b, bytes) else b.encode())
NOW = dt.datetime.now(dt.timezone.utc)

# --- Movebank no-login JSON on a few known public studies
MB = "https://www.movebank.org/movebank/service/public/json?"
for sid, label in [(2911040, "Galapagos Albatrosses"), (16880941, "Turkey vultures"), (21231406, "White Stork SW Germany"), (76367850, "White Stork RLP"), (173641633, "White Stork Bavaria")]:
    st, b, sec = fetch(MB + "study_id=%d&sensor_type=gps&max_events_per_individual=1" % sid, timeout=280)
    info = ""
    try:
        j = json.loads(b); inds = j.get("individuals", [])
        ts = sorted([(i["locations"][-1]["timestamp"], i.get("individual_local_identifier"), i.get("individual_taxon_canonical_name")) for i in inds if i.get("locations")], reverse=True)
        info = "%d individuals; newest: %s" % (len(inds), [(dt.datetime.fromtimestamp(t / 1000, dt.timezone.utc).strftime("%Y-%m-%d %H:%M"), n, x) for t, n, x in ts[:6]])
    except Exception:
        info = b[:160]
    say("movebank", sid, label, "->", st, sec, "s", len(b), "bytes;", info)
    time.sleep(2)

# --- OCEARCH (Mapotic): full list summary + track detail for the freshest animals
st, b, sec = fetch("https://www.mapotic.com/api/v1/maps/3413/pois.geojson/?page_size=2000")
say("ocearch pois", st, len(b))
animals = []
try:
    for f in json.loads(b)["features"]:
        p = f["properties"]
        animals.append({"id": p["id"], "name": p["name"], "species": p.get("species"), "cat": (p.get("category_name") or {}).get("en"),
                        "last_move": p.get("last_move_datetime"), "zping": p.get("zping_datetime"), "lonlat": f["geometry"]["coordinates"],
                        "length": p.get("length"), "weight": p.get("weight"), "gender": p.get("gender"), "tagged": p.get("tag_location"), "stage": p.get("stage_of_life")})
except Exception as e:
    say("ocearch parse fail", e)
animals.sort(key=lambda a: a["last_move"] or "", reverse=True)
save("ocearch_animals.json", json.dumps(animals, indent=0))
say("ocearch animals", len(animals), "top:", [(a["name"], a["cat"], a["last_move"]) for a in animals[:12]])
for a in animals[:3]:
    for path in ("pois/%d/motion/with-meta/", "pois/%d/motion/", "pois/%d/"):
        u = "https://www.mapotic.com/api/v1/maps/3413/" + path % a["id"]
        st, b, sec = fetch(u)
        say("ocearch", a["name"], path, "->", st, len(b))
        save("ocearch_%s_%s.json" % (a["name"].lower().replace(" ", "-"), path.replace("pois/%d/", "").strip("/").replace("/", "-") or "poi"), b[:600000])
        time.sleep(1)

# --- NOAA ATN ERDDAP: date coverage of every dataset + one sample
E = "https://atn.ioos.us/erddap/tabledap/"
st, b, sec = fetch(E + "allDatasets.csv?datasetID,title,minTime,maxTime,minLongitude,maxLongitude,minLatitude,maxLatitude&orderByMax(%22maxTime%22)")
st, b, sec = fetch(E + "allDatasets.csv?datasetID,title,minTime,maxTime,minLongitude,maxLongitude,minLatitude,maxLatitude")
say("atn allDatasets", st, len(b)); save("atn_all.csv", b)
st, b, sec = fetch(E + "atn_66983_bearded-seal_trajectory_20110618-20140626.csv")
say("atn sample", st, len(b)); save("atn_sample.csv", b[:20000])
st, b, sec = fetch("https://atn.ioos.us/erddap/info/atn_66983_bearded-seal_trajectory_20110618-20140626/index.csv")
save("atn_sample_info.csv", b[:60000])

# --- BTO cuckoos: find where the map data comes from
st, b, sec = fetch("https://www.bto.org/cuckoos")
h = b.decode("utf-8", "replace")
urls = sorted(set(re.findall(r'(?:src|href|data-[a-z-]+)="([^"]+)"', h)))
keep = [u for u in urls if re.search(r"json|ajax|api|track|cuckoo|map|leaflet|\.js", u, re.I)]
save("bto_urls.txt", "\n".join(keep))
idx = [m.start() for m in re.finditer(r"View routes starting|cuckoo-map|trackingMap|L\.map|positions", h)]
save("bto_snips.txt", "\n=====\n".join(h[max(0, i - 600): i + 1500] for i in idx[:8]))
say("bto", st, len(b), "urls kept", len(keep), "snips", len(idx))

# --- other candidates
for name, u in {"seaturtle_tag": "https://www.seaturtle.org/tracking/?tag_id=263323",
                "stc_active": "https://conserveturtles.org/trackingmap/",
                "snowstorm_home": "https://www.projectsnowstorm.org/",
                "pbi_tracker": "https://polarbearsinternational.org/polar-bears-changing-arctic/tracking/"}.items():
    st, b, sec = fetch(u, timeout=60)
    say("probe", name, st, len(b)); save("p_%s.html" % name, b[:300000]); time.sleep(1)
save("log.txt", "\n".join(log) + "\n")
