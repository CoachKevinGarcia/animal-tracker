"""One-off probe of outside data sources, run on GitHub Actions. Not part of the site."""
import json, math, os, sys, time, urllib.request, urllib.parse, glob
OUT = "probe/out"
os.makedirs(OUT, exist_ok=True)
LOG = []
ORIGIN = "https://coachkevingarcia.github.io"
def log(*a):
    s = " ".join(str(x) for x in a); print(s, flush=True); LOG.append(s)
def get(url, data=None, timeout=90, headers=None):
    h = {"User-Agent": "animal-tracker-gift/1.0", "Origin": ORIGIN}
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, headers=h)
    t = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
            return r.status, dict(r.headers), body, time.time() - t
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read(), time.time() - t
    except Exception as e:
        return 0, {}, repr(e).encode(), time.time() - t
def show(name, url, **kw):
    st, hd, body, dt = get(url, **kw)
    cors = hd.get("Access-Control-Allow-Origin") or hd.get("access-control-allow-origin")
    log(f"## {name}: status {st}, {len(body)} bytes, {dt:.1f}s, CORS={cors}")
    log("   ", body[:600].decode("utf-8", "replace").replace("\n", " "))
    return st, body
def km(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0]); dl = math.radians(b[1] - a[1])
    x = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 12742 * math.asin(min(1, math.sqrt(x)))

phase = os.environ.get("PHASES", "abcdef")
if "a" in phase:
    show("open-meteo elevation", "https://api.open-meteo.com/v1/elevation?latitude=-19.24,0.318,-16.87,49.0956&longitude=16.30,36.91,-57.54,-122.9982")
if "b" in phase:
    M = "https://marine-api.open-meteo.com/v1/marine?"
    for nm, la, lo, d in [("now Priscilla", 32.77, -79.67, "2026-12-22"), ("2026-06", 27.0, -79.9, "2026-06-10"), ("2024-04", 34.0, -74.0, "2024-04-03"), ("2020-11", 45.0, -59.0, "2020-11-20"), ("2013-10 whale", 21.0, -157.5, "2013-10-24"), ("2009-12 whale", 20.07, -156.16, "2009-12-12"), ("2009-06 seal", 66.44, -162.66, "2009-06-24"), ("2005-09 seal", 66.44, -162.66, "2005-09-26"), ("2010-01 seal ice", 62.0, -170.0, "2010-01-20")]:
        for host, var in [(M, "daily=sea_surface_temperature_mean"), ("https://archive-api.open-meteo.com/v1/archive?", "hourly=sea_surface_temperature")]:
            st, hd, body, dt = get(f"{host}latitude={la}&longitude={lo}&{var}&start_date={d}&end_date={d}")
            try:
                j = json.loads(body); v = (j.get("daily") or j.get("hourly") or {})
                vals = v.get("sea_surface_temperature_mean") or v.get("sea_surface_temperature")
                log(f"## sst {nm} {host[8:22]}: status {st} vals {vals[:3] if vals else vals} n={len(vals) if vals else 0} nonnull={sum(1 for x in (vals or []) if x is not None)}")
            except Exception as e:
                log(f"## sst {nm} {host[8:22]}: status {st} {body[:200]}")
            time.sleep(0.3)
if "c" in phase:
    show("opentopodata gebco2020", "https://api.opentopodata.org/v1/gebco2020?locations=32.77,-79.67|24.6934,-80.9505|34.1698,-74.1945|66.4408,-162.663|20.071,-156.158")
    time.sleep(1.2)
    show("opentopodata etopo1", "https://api.opentopodata.org/v1/etopo1?locations=32.77,-79.67|24.6934,-80.9505|34.1698,-74.1945")
if "d" in phase:
    g = urllib.parse.quote(json.dumps({"x": -74.1945, "y": 34.1698, "spatialReference": {"wkid": 4326}}))
    show("NOAA NCEI DEM_all identify", f"https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer/identify?geometry={g}&geometryType=esriGeometryPoint&returnGeometry=false&returnCatalogItems=false&f=json")
    mp = urllib.parse.quote(json.dumps({"points": [[-74.1945, 34.1698], [-80.9505, 24.6934], [-162.663, 66.4408]], "spatialReference": {"wkid": 4326}}))
    show("NOAA NCEI DEM_all getSamples", f"https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer/getSamples?geometry={mp}&geometryType=esriGeometryMultipoint&returnFirstValueOnly=true&f=json")
    show("NOAA ETOPO 2022 getSamples", f"https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/ETOPO1_bedrock/ImageServer/getSamples?geometry={mp}&geometryType=esriGeometryMultipoint&returnFirstValueOnly=true&f=json")
if "e" in phase:
    show("ERDDAP OISST 2009 point", "https://coastwatch.pfeg.noaa.gov/erddap/griddap/ncdcOisst21Agg_LonPM180.json?sst%5B(2009-12-12T12:00:00Z)%5D%5B(0.0)%5D%5B(20.125)%5D%5B(-156.125)%5D")
    show("ERDDAP etopo point", "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.json?altitude%5B(34.17)%5D%5B(-74.19)%5D")
if "f" in phase:
    OV = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
    def seg_km(p, a, b):
        c = math.cos(math.radians(p[0])); ax = (a[1] - p[1]) * c; ay = a[0] - p[0]; bx = (b[1] - p[1]) * c; by = b[0] - p[0]
        dx = bx - ax; dy = by - ay; L = dx * dx + dy * dy
        t = 0 if L == 0 else max(0, min(1, -(ax * dx + ay * dy) / L))
        return math.hypot(ax + t * dx, ay + t * dy) * 111.2
    for f in ["baboon", "jaguar", "elephant"]:
        d = json.load(open(f"data/past/{f}.json"))
        pts = [p for s in d["segments"] for p in s["pts"]]
        la = [p[1] for p in pts]; lo = [p[2] for p in pts]
        box = (min(la) - 0.05, min(lo) - 0.05, max(la) + 0.05, max(lo) + 0.05)
        log(f"## overpass {f}: bbox {box}, {len(pts)} fixes")
        bb = ",".join(f"{v:.4f}" for v in box)
        q = f"""[out:json][timeout:170];
(
  nwr["natural"="water"]({bb});
  nwr["natural"="spring"]({bb});
  nwr["man_made"~"^(water_well|watering_place)$"]({bb});
  nwr["amenity"="watering_place"]({bb});
  nwr["landuse"~"^(reservoir|basin)$"]({bb});
  way["waterway"~"^(river|stream|canal)$"]({bb});
);
out tags geom qt;"""
        body = None
        for ov in OV:
            st, hd, body, dt = get(ov, data=urllib.parse.urlencode({"data": q}).encode(), timeout=200)
            log(f"   {ov}: status {st}, {len(body)} bytes, {dt:.1f}s")
            if st == 200: break
            time.sleep(5)
        if not body or st != 200:
            log("   ", body[:300]); continue
        els = json.loads(body).get("elements", [])
        kinds = {}; lines = []; names = set()
        def thin(g, step_km=0.04):
            out = [g[0]]
            for p in g[1:-1]:
                if km(out[-1], p) >= step_km: out.append(p)
            if len(g) > 1: out.append(g[-1])
            return [[round(p[0], 5), round(p[1], 5)] for p in out]
        for e in els:
            t = e.get("tags", {})
            k = t.get("waterway") or t.get("water") or t.get("natural") or t.get("man_made") or t.get("amenity") or t.get("landuse") or "other"
            if t.get("intermittent") == "yes" or t.get("seasonal") == "yes": k += "~"
            kinds[k] = kinds.get(k, 0) + 1
            nm = t.get("name", "")
            if nm: names.add(nm)
            geoms = []
            if e["type"] == "node": geoms.append([[e["lat"], e["lon"]]])
            elif e["type"] == "way" and e.get("geometry"): geoms.append([[g["lat"], g["lon"]] for g in e["geometry"]])
            elif e["type"] == "relation":
                for m in e.get("members", []):
                    if m.get("geometry") and m.get("role") != "inner": geoms.append([[g["lat"], g["lon"]] for g in m["geometry"]])
            for g in geoms:
                lines.append({"k": k, "n": nm, "g": thin(g)})
        log("   kinds:", json.dumps(dict(sorted(kinds.items(), key=lambda x: -x[1]))))
        log("   names:", sorted(names)[:80])
        nseg = sum(max(1, len(l["g"]) - 1) for l in lines)
        json.dump(lines, open(f"{OUT}/water_{f}.json", "w"), separators=(",", ":"))
        log(f"   features {len(lines)}, segments {nseg}, file {os.path.getsize(f'{OUT}/water_{f}.json')} bytes")
        # how close do the animals get? sample fixes, perennial-looking features only vs all
        import random
        random.seed(1); samp = random.sample(pts, min(1500, len(pts)))
        def nearest(p, feats):
            best = 1e9
            for l in feats:
                g = l["g"]
                if abs(g[0][0] - p[0]) > 0.6 and abs(g[-1][0] - p[0]) > 0.6: continue
                if len(g) == 1: best = min(best, km(p, g[0]))
                else:
                    for i in range(len(g) - 1): best = min(best, seg_km(p, g[i], g[i + 1]))
            return best
        for label, feats in [("all", lines), ("no streams, no intermittent", [l for l in lines if not l["k"].endswith("~") and l["k"] != "stream"])]:
            ds = sorted(nearest([p[1], p[2]], feats) for p in samp)
            qq = lambda f: round(ds[int(f * (len(ds) - 1))], 2)
            log(f"   distance to water ({label}, {len(feats)} feats): p5 {qq(.05)} p25 {qq(.25)} p50 {qq(.5)} p75 {qq(.75)} p95 {qq(.95)} km; within 0.2 km: {sum(1 for x in ds if x <= 0.2) / len(ds):.0%}")
        time.sleep(3)

if "g" in phase:
    import datetime
    E = "https://coastwatch.pfeg.noaa.gov/erddap/griddap/ncdcOisst21Agg_LonPM180.csv0?sst"
    snap = lambda v: round(round((v - 0.125) / 0.25) * 0.25 + 0.125, 3)
    for slot in ["seal", "whale"]:
        d = json.load(open(f"data/past/{slot}.json")); out = {}; nreq = 0; nnull = 0; ntot = 0; t00 = time.time()
        for s in d["segments"]:
            y, m, dd = map(int, s["rec_start"].split("-")); base = datetime.date(y, m, dd)
            per = {}
            for p in s["pts"]:
                k = p[0] // 86400
                per.setdefault(k, []).append(p)
            pos = {}
            for k, ps in per.items():
                q = min(ps, key=lambda p: abs(p[0] % 86400 - 43200)); pos[k] = (q[1], q[2])
            # days without a fix borrow the nearest day's place
            keys = sorted(pos); vals = [None] * s["days"]
            place = [pos[min(keys, key=lambda k: abs(k - i))] for i in range(s["days"])] if keys else []
            i = 0
            while i < len(place):
                j = i; la0 = la1 = place[i][0]; lo0 = lo1 = place[i][1]
                while j + 1 < len(place) and j + 1 - i < 20:
                    a, b = place[j + 1]
                    if max(la1, a) - min(la0, a) > 6 or max(lo1, b) - min(lo0, b) > 12: break
                    j += 1; la0 = min(la0, a); la1 = max(la1, a); lo0 = min(lo0, b); lo1 = max(lo1, b)
                A0, A1 = max(-89.875, snap(la0) - 0.5), min(89.875, snap(la1) + 0.5); B0, B1 = max(-179.875, snap(lo0) - 0.5), min(179.875, snap(lo1) + 0.5)
                d0 = base + datetime.timedelta(days=i); d1 = base + datetime.timedelta(days=j)
                url = E + urllib.parse.quote(f"[({d0}T12:00:00Z):1:({d1}T12:00:00Z)][(0.0)][({A0}):1:({A1})][({B0}):1:({B1})]")
                st, hd, body, dt_ = get(url, timeout=120); nreq += 1
                if st != 200:
                    time.sleep(3); st, hd, body, dt_ = get(url, timeout=120); nreq += 1
                grid = {}
                if st == 200:
                    for line in body.decode("utf-8", "replace").splitlines():
                        c = line.split(",")
                        if len(c) < 5 or c[4] in ("", "NaN"): continue
                        grid.setdefault(c[0][:10], []).append((float(c[2]), float(c[3]), float(c[4])))
                else:
                    log(f"   {slot} {s['tag']} days {i}-{j}: status {st} {body[:120]}")
                for k in range(i, j + 1):
                    cells = grid.get(str(base + datetime.timedelta(days=k)))
                    if cells:
                        a, b = place[k]; best = min(cells, key=lambda c: (c[0] - a) ** 2 + ((c[1] - b) * math.cos(math.radians(a))) ** 2)
                        if km((a, b), (best[0], best[1])) <= 80: vals[k] = round(best[2], 1)
                i = j + 1
                time.sleep(0.15)
            out[s["tag"]] = vals; ntot += len(vals); nnull += sum(1 for v in vals if v is None)
        json.dump(out, open(f"{OUT}/sst_{slot}.json", "w"), separators=(",", ":"))
        first = d["segments"][0]["tag"]
        log(f"## oisst {slot}: {nreq} requests, {ntot} days, {nnull} without a value, {time.time() - t00:.0f}s; first days of {first}: {out[first][:8]}")

open(f"{OUT}/log.txt", "w").write("\n".join(LOG) + "\n")
