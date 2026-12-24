"""One-off probe of outside data sources, run on GitHub Actions. Not part of the site."""
import json, math, os, sys, time, urllib.request, urllib.parse, glob
OUT = "probe/out"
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
    show("marine hourly now (Priscilla)", M + "latitude=32.77&longitude=-79.67&hourly=sea_surface_temperature&start_date=2026-12-22&end_date=2026-12-22&temperature_unit=fahrenheit")
    show("marine daily mean now", M + "latitude=32.77&longitude=-79.67&daily=sea_surface_temperature_mean&start_date=2026-12-22&end_date=2026-12-22")
    show("marine hourly 2026-06 (6 months back)", M + "latitude=27.0&longitude=-79.9&hourly=sea_surface_temperature&start_date=2026-06-10&end_date=2026-06-10")
    show("marine hourly 2024-04", M + "latitude=34.0&longitude=-74.0&hourly=sea_surface_temperature&start_date=2024-04-03&end_date=2024-04-03")
    show("marine hourly 2020-11", M + "latitude=45.0&longitude=-59.0&hourly=sea_surface_temperature&start_date=2020-11-20&end_date=2020-11-20")
    show("marine hourly 2009-12 (whale)", M + "latitude=20.07&longitude=-156.16&hourly=sea_surface_temperature&start_date=2009-12-12&end_date=2009-12-12")
    show("marine hourly 2005-09 (seal)", M + "latitude=66.44&longitude=-162.66&hourly=sea_surface_temperature&start_date=2005-09-26&end_date=2005-09-26")
    show("archive era5 sst 2009?", "https://archive-api.open-meteo.com/v1/archive?latitude=20.07&longitude=-156.16&hourly=sea_surface_temperature&start_date=2009-12-12&end_date=2009-12-12")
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
    for f in ["baboon", "jaguar", "elephant"]:
        d = json.load(open(f"data/past/{f}.json"))
        pts = [p for s in d["segments"] for p in s["pts"]]
        la = [p[1] for p in pts]; lo = [p[2] for p in pts]
        box = (min(la) - 0.03, min(lo) - 0.03, max(la) + 0.03, max(lo) + 0.03)
        log(f"## overpass {f}: bbox {box}, {len(pts)} fixes")
        bb = ",".join(f"{v:.4f}" for v in box)
        q = f"""[out:json][timeout:120];
(
  nwr["natural"="water"]({bb});
  nwr["natural"="spring"]({bb});
  nwr["man_made"~"^(water_well|watering_place|water_tap|reservoir_covered)$"]({bb});
  nwr["amenity"~"^(watering_place|drinking_water)$"]({bb});
  nwr["landuse"~"^(reservoir|basin)$"]({bb});
  way["waterway"~"^(river|stream|canal)$"]({bb});
  nwr["natural"="wetland"]({bb});
);
out tags center qt;"""
        body = None
        for ov in OV:
            st, hd, body, dt = get(ov, data=urllib.parse.urlencode({"data": q}).encode(), timeout=180)
            log(f"   {ov}: status {st}, {len(body)} bytes, {dt:.1f}s")
            if st == 200: break
            time.sleep(5)
        if not body or st != 200:
            log("   ", body[:300]); continue
        els = json.loads(body).get("elements", [])
        kinds = {}
        feats = []
        for e in els:
            t = e.get("tags", {})
            k = t.get("waterway") and "waterway=" + t["waterway"] or t.get("natural") and "natural=" + t["natural"] + ("/" + t.get("water", "") if t.get("water") else "") + ("/intermittent" if t.get("intermittent") == "yes" else "") or t.get("man_made") and "man_made=" + t["man_made"] or t.get("amenity") and "amenity=" + t["amenity"] or t.get("landuse") and "landuse=" + t["landuse"] or "other"
            kinds[k] = kinds.get(k, 0) + 1
            c = e.get("center") or ({"lat": e["lat"], "lon": e["lon"]} if "lat" in e else None)
            if c: feats.append([round(c["lat"], 5), round(c["lon"], 5), k, t.get("name", "")])
        log("   kinds:", json.dumps(dict(sorted(kinds.items(), key=lambda x: -x[1]))))
        log("   named:", [x[3] for x in feats if x[3]][:60])
        json.dump(feats, open(f"{OUT}/water_{f}.json", "w"))
        time.sleep(3)

open(f"{OUT}/log.txt", "w").write("\n".join(LOG) + "\n")
