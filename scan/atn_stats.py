#!/usr/bin/env python3
"""Coverage stats for every NOAA ATN archive track; caches seal + false killer whale points."""
import csv, io, os, re, time, gzip, urllib.request, collections, statistics
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out3"); os.makedirs(OUT, exist_ok=True)
CACHE = os.path.join(os.path.dirname(HERE), "pipeline", "cache", "atn"); os.makedirs(CACHE, exist_ok=True)
UA = "animal-tracker-gift/0.1 (personal non-commercial project; github.com/CoachKevinGarcia/animal-tracker)"
E = "https://atn.ioos.us/erddap/tabledap/"
KEEP = ("bearded-seal", "false-killer-whale", "harbor-seal", "spotted-seal", "ribbon-seal", "short-finned-pilot-whale", "blainvilles-beaked-whale")
def fetch(url, timeout=120):
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:
            err = e; time.sleep(3 + attempt * 5)
    print("FAIL", url, err, flush=True); return b""
ids = [r[0] for r in csv.reader(open(os.path.join(HERE, "out2", "atn_all.csv"), encoding="utf-8", errors="replace"))][2:]
rows = []
for n, ds in enumerate(ids):
    m = re.match(r"atn_(\d+)_(.+?)_trajectory_(\d{8})-(\d{8})", ds)
    if not m: continue
    sp = m.group(2)
    b = fetch(E + ds + ".csv?time,latitude,longitude,location_class,animal,animal_sex,animal_life_stage,taxon_name")
    lines = list(csv.reader(io.StringIO(b.decode("utf-8", "replace"))))[2:]
    days = collections.Counter(l[0][:10] for l in lines if l and l[0])
    good = [l for l in lines if len(l) > 3 and l[3] not in ("Z",)]
    span = int(m.group(4)[:4]) * 372 + int(m.group(4)[4:6]) * 31 + int(m.group(4)[6:]) - (int(m.group(3)[:4]) * 372 + int(m.group(3)[4:6]) * 31 + int(m.group(3)[6:]))
    # longest run of days with gaps <= 3 days
    ds_sorted = sorted(days)
    import datetime as dt
    best = cur = 0; prev = None; best_start = cur_start = None
    for d in ds_sorted:
        t = dt.date.fromisoformat(d)
        if prev and (t - prev).days <= 3: cur += (t - prev).days
        else: cur = 1; cur_start = d
        if cur > best: best, best_start = cur, cur_start
        prev = t
    rows.append({"dataset": ds, "species": sp, "start": m.group(3), "end": m.group(4), "points": len(lines), "good_points": len(good),
                 "active_days": len(days), "median_per_active_day": statistics.median(days.values()) if days else 0,
                 "longest_dense_run_days": best, "dense_run_start": best_start or "",
                 "animal": lines[0][4] if lines and len(lines[0]) > 4 else "", "sex": lines[0][5] if lines and len(lines[0]) > 5 else "",
                 "stage": lines[0][6] if lines and len(lines[0]) > 6 else "", "taxon": lines[0][7] if lines and len(lines[0]) > 7 else "",
                 "lat0": lines[0][1] if lines else "", "lon0": lines[0][2] if lines else ""})
    if sp in KEEP and lines:
        with gzip.open(os.path.join(CACHE, ds + ".csv.gz"), "wt", encoding="utf-8", newline="") as f:
            w = csv.writer(f); w.writerow(["time", "lat", "lon", "lc"])
            for l in lines: w.writerow(l[:4])
    if n % 25 == 0: print(n, ds, len(lines), flush=True)
    time.sleep(0.4)
rows.sort(key=lambda r: (r["species"], -r["longest_dense_run_days"]))
with open(os.path.join(OUT, "atn_stats.csv"), "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
print("done", len(rows))
