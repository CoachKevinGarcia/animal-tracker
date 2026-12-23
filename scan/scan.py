#!/usr/bin/env python3
"""One-off discovery scan: which animals have usable public tracks right now.
Runs on GitHub Actions. Writes plain files to scan/out/."""
import csv, io, json, os, sys, time, base64, urllib.request, urllib.parse, datetime as dt

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)
UA = "animal-tracker-gift/0.1 (personal non-commercial project; github.com/CoachKevinGarcia/animal-tracker)"
NOW = dt.datetime.now(dt.timezone.utc)
MB = "https://www.movebank.org/movebank/service/"
csv.field_size_limit(10**9)

def fetch(url, timeout=180, auth=None):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    if auth:
        req.add_header("Authorization", "Basic " + base64.b64encode(auth.encode()).decode())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers or {}), (e.read() or b"")[:4000]
    except Exception as e:
        return 0, {}, repr(e).encode()

def write(name, text):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        f.write(text)

log = []
def say(*a):
    s = " ".join(str(x) for x in a)
    print(s, flush=True); log.append(s)

def parse_ts(s):
    try:
        return dt.datetime.strptime(s[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=dt.timezone.utc)
    except Exception:
        return None

# ---------------- Movebank ----------------
auth = None
if os.environ.get("MOVEBANK_USER") and os.environ.get("MOVEBANK_PASS"):
    auth = os.environ["MOVEBANK_USER"] + ":" + os.environ["MOVEBANK_PASS"]

studies = []
for q in ("entity_type=study&i_have_download_access=true", "entity_type=study"):
    st, hd, body = fetch(MB + "direct-read?" + q, timeout=300, auth=auth)
    say("movebank study list", q, "->", st, len(body), "bytes")
    if st == 200 and body[:200].count(b",") > 5:
        studies = list(csv.DictReader(io.StringIO(body.decode("utf-8", "replace"))))
        say("  parsed", len(studies), "studies; columns:", ",".join(list(studies[0].keys())[:40]) if studies else "")
        break
    else:
        say("  body head:", body[:300])
    time.sleep(2)

WISH = {
 "eagle": ["haliaeetus", "aquila "], "osprey": ["pandion"], "stork": ["ciconia"], "snowy owl": ["bubo scandiacus", "nyctea"],
 "vulture": ["cathartes", "gyps", "neophron", "aegypius", "gypaetus", "coragyps", "vultur gryphus", "gymnogyps"],
 "cuckoo": ["cuculus"], "albatross": ["phoebastria", "diomedea", "thalassarche"], "crane": ["grus", "antigone"],
 "goose/swan": ["anser", "branta", "cygnus"], "falcon/kite/hawk": ["falco", "milvus", "buteo"], "pelican/flamingo": ["pelecanus", "phoenicopter"],
 "sea turtle": ["caretta", "chelonia", "dermochelys", "eretmochelys", "lepidochelys"],
 "seal": ["mirounga", "phoca", "halichoerus", "arctocephalus", "zalophus", "eumetopias", "monachus", "neomonachus", "leptonychotes", "callorhinus", "pusa"],
 "shark": ["carcharodon", "galeocerdo", "rhincodon", "isurus", "prionace", "carcharhinus", "sphyrna"],
 "whale/dolphin": ["megaptera", "balaenoptera", "eubalaena", "orcinus", "tursiops", "physeter", "eschrichtius", "delphin", "globicephala", "stenella"],
 "jaguar/big cat": ["panthera", "puma concolor", "acinonyx", "lynx", "leopardus"],
 "elephant": ["loxodonta", "elephas"],
 "primate": ["papio", "cebus", "sapajus", "ateles", "alouatta", "pongo", "gorilla", "pan troglodytes", "pan paniscus", "macaca", "chlorocebus", "colobus", "hylobates", "nasalis", "lemur", "propithecus", "theropithecus", "saimiri", "mandrillus", "cercopithecus"],
 "bear/wolf/other": ["ursus", "canis lupus", "giraffa", "equus", "connochaetes", "rangifer", "bison", "odobenus", "lycaon", "crocuta"],
 "fish": ["acipenser", "salvelinus", "sander", "esox", "thunnus", "mola"],
}
def groups_for(text):
    t = (text or "").lower()
    return [g for g, keys in WISH.items() if any(k in t for k in keys)]

rows = []
for s in studies:
    last = parse_ts(s.get("timestamp_last_deployed_location", "") or "")
    first = parse_ts(s.get("timestamp_first_deployed_location", "") or "")
    age = (NOW - last).total_seconds() / 86400 if last else None
    rows.append({
        "id": s.get("id"), "name": s.get("name"), "taxa": s.get("taxon_ids"), "sensors": s.get("sensor_type_ids"),
        "license": s.get("license_type"), "suspend_license_terms": s.get("suspend_license_terms"),
        "download": s.get("i_have_download_access"), "see": s.get("i_can_see_data"), "partial": s.get("there_are_data_which_i_cannot_see"),
        "n_ind": s.get("number_of_individuals"), "n_loc": s.get("number_of_deployed_locations"),
        "first": s.get("timestamp_first_deployed_location", "")[:10], "last": s.get("timestamp_last_deployed_location", "")[:10],
        "age_days": round(age, 1) if age is not None else "", "groups": "|".join(groups_for((s.get("taxon_ids") or "") + " ")),
        "lat": s.get("main_location_lat"), "lon": s.get("main_location_long"), "is_test": s.get("is_test"),
    })

def dump(name, rr):
    if not rr:
        write(name, ""); return
    buf = io.StringIO(); w = csv.DictWriter(buf, fieldnames=list(rr[0].keys())); w.writeheader(); w.writerows(rr)
    write(name, buf.getvalue())

dl = [r for r in rows if str(r["download"]).lower() == "true" and str(r["is_test"]).lower() != "true"]
say("studies with public download access:", len(dl))
live = [r for r in dl if r["age_days"] != "" and -2 <= r["age_days"] <= 10]
live.sort(key=lambda r: (r["groups"] == "", r["groups"], r["age_days"]))
say("...of those, last location within 10 days:", len(live))
dump("movebank_live_studies.csv", live)
past = [r for r in dl if r["groups"] and not (r["age_days"] != "" and r["age_days"] <= 10)
        and any(g in r["groups"] for g in ("jaguar/big cat", "elephant", "primate", "seal", "sea turtle", "whale/dolphin", "shark", "fish", "bear/wolf/other"))]
past.sort(key=lambda r: (r["groups"], -(int(r["n_loc"] or 0))))
dump("movebank_past_studies.csv", past)
say("past wish-list studies with download access:", len(past))
# also: live-looking studies we can SEE but not download (for reference)
seeonly = [r for r in rows if str(r["download"]).lower() != "true" and r["groups"] and r["age_days"] != "" and -2 <= r["age_days"] <= 10]
dump("movebank_live_no_download.csv", seeonly)

# per-individual check of live wish-list studies through the no-login JSON feed
def mb_json(study_id, sensor, extra=""):
    url = MB + "public/json?study_id=%s&sensor_type=%s%s" % (study_id, sensor, extra)
    st, hd, body = fetch(url, timeout=240)
    try:
        return st, json.loads(body.decode("utf-8", "replace"))
    except Exception:
        return st, {"_raw": body[:200].decode("utf-8", "replace")}

ind_rows = []
cands = [r for r in live if r["groups"]][:70]
since = int((NOW - dt.timedelta(days=3)).timestamp() * 1000)
for r in cands:
    sensors = []
    sl = (r["sensors"] or "").lower()
    if "gps" in sl: sensors.append("gps")
    if "argos" in sl: sensors.append("argos-doppler-shift")
    if not sensors: sensors = ["gps"]
    for sensor in sensors:
        st, js = mb_json(r["id"], sensor, "&max_events_per_individual=1")
        inds = js.get("individuals", []) if isinstance(js, dict) else []
        say("json", r["id"], r["name"][:50], sensor, "->", st, len(inds), "individuals", js.get("_raw", "") if isinstance(js, dict) else "")
        time.sleep(1.5)
        fresh = []
        for i in inds:
            locs = i.get("locations") or []
            if not locs: continue
            t = locs[-1].get("timestamp")
            age = (NOW.timestamp() * 1000 - t) / 86400000 if t else None
            row = {"study_id": r["id"], "study": r["name"], "license": r["license"], "groups": r["groups"], "sensor": sensor,
                   "animal": i.get("individual_local_identifier"), "taxon": i.get("individual_taxon_canonical_name"),
                   "last_utc": dt.datetime.fromtimestamp(t / 1000, dt.timezone.utc).strftime("%Y-%m-%d %H:%M") if t else "",
                   "age_days": round(age, 2) if age is not None else "", "lat": locs[-1].get("location_lat"), "lon": locs[-1].get("location_long"),
                   "fixes_last_3d": ""}
            ind_rows.append(row)
            if age is not None and age <= 3: fresh.append(row)
        # fix rate for the freshest few animals in this study
        if fresh:
            st2, js2 = mb_json(r["id"], sensor, "&timestamp_start=%d" % since)
            time.sleep(1.5)
            counts = {i.get("individual_local_identifier"): len(i.get("locations") or []) for i in (js2.get("individuals", []) if isinstance(js2, dict) else [])}
            for row in fresh:
                row["fixes_last_3d"] = counts.get(row["animal"], "")
ind_rows.sort(key=lambda x: (x["groups"], x["age_days"] if x["age_days"] != "" else 9e9))
dump("movebank_live_animals.csv", ind_rows)
say("live animal rows:", len(ind_rows), "| fresh within 3 days:", sum(1 for x in ind_rows if x["age_days"] != "" and x["age_days"] <= 3))

# ---------------- other sources: reachability probes ----------------
PROBES = {
 "ocearch_mapotic_pois": "https://www.mapotic.com/api/v1/maps/3413/pois.geojson/?page_size=500",
 "ocearch_mapotic_map": "https://www.mapotic.com/api/v1/maps/3413/",
 "ocearch_tracker_page": "https://www.ocearch.org/tracker/",
 "ocearch_old_ajax": "https://www.ocearch.org/tracker/ajax/filter-sharks",
 "atn_portal": "https://portal.atn.ioos.us/",
 "atn_erddap_stanford_info": "https://mola.stanford.edu/erddap/info/ATNSSMnetCDF/index.csv",
 "atn_erddap_stanford_recent": "https://mola.stanford.edu/erddap/tabledap/ATNSSMnetCDF.csv?commonName,toppID,time,latitude,longitude&time%3E=now-45days&orderByMax(%22toppID,time%22)",
 "atn_erddap_ioos": "https://atn.ioos.us/erddap/tabledap/index.csv?page=1&itemsPerPage=200",
 "bto_cuckoos": "https://www.bto.org/cuckoos",
 "snowstorm": "https://www.projectsnowstorm.org/snowstorm-owls/",
 "stc_turtles": "https://conserveturtles.org/stc-sea-turtle-tracking-active-sea-turtles/",
 "seaturtle_org": "https://www.seaturtle.org/tracking/",
 "movebank_env": "https://www.movebank.org/movebank/service/public/json?study_id=2911040&max_events_per_individual=1&sensor_type=gps",
}
probe_txt = []
for name, url in PROBES.items():
    st, hd, body = fetch(url, timeout=90)
    ct = hd.get("Content-Type", hd.get("content-type", ""))
    say("probe", name, "->", st, ct, len(body))
    probe_txt.append("=== %s\n%s\nstatus=%s type=%s bytes=%d\n" % (name, url, st, ct, len(body)))
    ext = "json" if "json" in ct else ("csv" if "csv" in ct else "html")
    with open(os.path.join(OUT, "probe_%s.%s" % (name, ext)), "wb") as f:
        f.write(body[:400000])
    time.sleep(1)
write("probes.txt", "\n".join(probe_txt))
write("log.txt", "\n".join(log) + "\n")
