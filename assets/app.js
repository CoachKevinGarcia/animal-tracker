/* Animal Tracker — one page, no build step.
   Data comes from data/manifest.json, written each morning by pipeline/update.py. */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const DAY = 86400;
  const NOTES = {
    live: 'Positions come from research tags and can run a day or more behind.',
    past: 'Real journeys recorded by researchers in earlier years, replayed one day at a time.',
  };
  const SWAP_TEXT = 'You\u2019re now following a new animal.';
  const LAND_ZOOM = 15, SEA_ZOOM = 12;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const store = {
    get(k) { try { return localStorage.getItem('at:' + k); } catch (e) { return null; } },
    set(k, v) { try { v == null || v === '' ? localStorage.removeItem('at:' + k) : localStorage.setItem('at:' + k, v); } catch (e) { /* private mode */ } },
  };

  /* ---------------- small helpers ---------------- */
  const rad = (d) => d * Math.PI / 180;
  function km(a, b) {
    const p1 = rad(a[0]), p2 = rad(b[0]), dl = rad(b[1] - a[1]);
    const x = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  const unwrap = (lon, ref) => { while (lon - ref > 180) lon -= 360; while (lon - ref < -180) lon += 360; return lon; };
  const wrap = (lon) => ((lon + 540) % 360) - 180;
  const midnight = (y, m, d) => new Date(y, m, d).getTime() / 1000;
  const dayStart = (t) => { const d = new Date(t * 1000); return midnight(d.getFullYear(), d.getMonth(), d.getDate()); };
  const addDays = (ds, n) => { const d = new Date(ds * 1000); return midnight(d.getFullYear(), d.getMonth(), d.getDate() + n); };
  const dayDiff = (a, b) => Math.round((b - a) / DAY);
  const parseYMD = (s) => { const [y, m, d] = s.split('-').map(Number); return midnight(y, m - 1, d); };
  const ymd = (ds) => { const d = new Date(ds * 1000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const NOW = () => Date.now() / 1000;
  const fmtDay = (ds) => new Date(ds * 1000).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: new Date(ds * 1000).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  const fmtShort = (ds, withYear) => new Date(ds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: withYear ? 'numeric' : undefined });
  const fmtClock = (t) => new Date(t * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function dist(kmv) {
    const mi = kmv * 0.621371;
    const f = (v) => v >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1);
    return `${f(mi)} mi <span>(${f(kmv)} km)</span>`;
  }
  function dur(sec) {
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h ? `${h} h ${m} min` : `${m} min`;
  }

  /* ---------------- data ---------------- */
  let M = null;               // manifest
  let PLACES = [], SEAS = [];
  const S = { mode: 'live', subjects: { live: [], past: [] }, sel: null, day: 0, t: 0, playing: false, raf: 0 };

  const getJSON = (url) => fetch(url, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });

  function nameOf(sub) { return store.get('name:' + sub.key) || sub.defName; }

  function indexDays(sub) {
    const set = new Set();
    for (const p of sub.pts) set.add(dayStart(p[0]));
    sub.days = [...set].sort((a, b) => a - b);
  }

  function liveSubject(e, track, hist) {
    const sub = {
      kind: 'live', slot: e.slot, key: track.id, defName: track.name || e.name, species: track.species || e.species, sci: track.sci || e.sci,
      info: track.info || e.info || {}, photo: e.photo, source: e.source, group: e.group, pts: track.pts || [],
      since: parseYMD(hist ? hist.from : e.since), until: hist ? addDays(parseYMD(hist.to), 1) : null,
      entry: e, historic: !!hist, events: hist ? [] : (e.events || []), stopKm: 1.5, sea: !e.land,
      realT: (t) => t, recDay: () => null,
    };
    if (sub.until) sub.pts = sub.pts.filter((p) => p[0] < sub.until);
    indexDays(sub);
    return sub;
  }

  function pastSubject(p, file, segIdx, historic) {
    const seg = file.segments[segIdx];
    const a0 = adoption0();
    const startLocal = addDays(a0, seg.start_day);
    const reveal = historic ? Infinity : addDays(todayStart(), 1);
    const pts = [];
    let di = -1, base = 0;
    for (const q of seg.pts) {
      const d = Math.floor(q[0] / DAY);
      if (d !== di) { di = d; base = addDays(startLocal, d); }
      const t = base + (q[0] % DAY);
      if (t < reveal) pts.push([t, q[1], q[2]]);
    }
    const recStart = Date.UTC(...seg.rec_start.split('-').map((v, i) => i === 1 ? v - 1 : +v)) / 1000;
    const sub = {
      kind: 'past', slot: p.slot, key: `past:${p.slot}:${seg.tag}`, defName: p.species, species: p.species, sci: p.sci,
      info: {}, photo: p.photo, source: p.source, group: p.species, pts,
      since: startLocal, until: addDays(startLocal, seg.days), entry: p, file, segIdx, seg, historic: !!historic,
      events: segIdx > 0 && !historic ? [{ n: segIdx }] : [], stopKm: 1.5, sea: !p.land,
      realT: (t) => { const ds = dayStart(t); return recStart + dayDiff(startLocal, ds) * DAY + (t - ds); },
      recDay: (ds) => recStart + dayDiff(startLocal, ds) * DAY,
      recStart, recEnd: recStart + seg.days * DAY,
    };
    indexDays(sub);
    return sub;
  }

  function todayStart() { return dayStart(NOW()); }
  /* day 1 of the replay; before the gift date the site previews day 1 */
  function adoption0() { return Math.min(parseYMD(M.adoption_date), todayStart()); }
  function pastSegIndex(p) {
    const a0 = adoption0();
    let d = Math.max(0, dayDiff(a0, todayStart()));
    if (p.total_days) d = d % p.total_days;
    let i = p.segments.findIndex((s) => d >= s.start_day && d < s.start_day + s.days);
    return i < 0 ? 0 : i;
  }

  /* position at any moment, straight-line between fixes */
  function posAt(sub, t) {
    const a = sub.pts; if (!a.length) return null;
    if (t <= a[0][0]) return [a[0][1], a[0][2]];
    if (t >= a[a.length - 1][0]) return [a[a.length - 1][1], a[a.length - 1][2]];
    let lo = 0, hi = a.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; (a[mid][0] <= t ? (lo = mid) : (hi = mid)); }
    const p = a[lo], q = a[hi], f = (t - p[0]) / (q[0] - p[0] || 1);
    return [p[1] + (q[1] - p[1]) * f, wrap(p[2] + (unwrap(q[2], p[2]) - p[2]) * f)];
  }
  const lastT = (sub) => sub.pts.length ? sub.pts[sub.pts.length - 1][0] : 0;

  function dayTrack(sub, ds) {
    const de = Math.min(addDays(ds, 1), Math.max(lastT(sub), ds));
    const fixes = sub.pts.filter((p) => p[0] >= ds && p[0] < addDays(ds, 1));
    const out = [];
    const first = sub.pts.length && sub.pts[0][0] < ds ? posAt(sub, ds) : null;
    if (first) out.push([ds, first[0], first[1]]);
    out.push(...fixes);
    const end = posAt(sub, de);
    if (end && (!out.length || out[out.length - 1][0] < de)) out.push([de, end[0], end[1]]);
    return { pts: out, fixes, end: de };
  }

  function findStops(fixes, radiusKm) {
    const stops = []; let i = 0;
    while (i < fixes.length) {
      let j = i;
      while (j + 1 < fixes.length && km([fixes[i][1], fixes[i][2]], [fixes[j + 1][1], fixes[j + 1][2]]) <= radiusKm) j++;
      if (fixes[j][0] - fixes[i][0] >= 2 * 3600) {
        const seg = fixes.slice(i, j + 1);
        stops.push({ t0: fixes[i][0], t1: fixes[j][0], lat: seg.reduce((s, p) => s + p[1], 0) / seg.length, lon: seg[0][2] + seg.reduce((s, p) => s + (unwrap(p[2], seg[0][2]) - seg[0][2]), 0) / seg.length });
        i = j + 1;
      } else i++;
    }
    return stops;
  }
  const pathKm = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += km([pts[i - 1][1], pts[i - 1][2]], [pts[i][1], pts[i][2]]); return s; };

  /* ---------------- place names ---------------- */
  const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  function nearestPlace(lat, lon) {
    let best = null, bd = 1e9;
    const c = Math.cos(rad(lat));
    for (const p of PLACES) {
      const dy = p[3] - lat; if (dy > 12 || dy < -12) continue;
      const dx = unwrap(p[4], lon) - lon;
      const q = dy * dy + dx * dx * c * c;
      if (q < bd) { bd = q; best = p; }
    }
    if (!best) return null;
    const d = km([best[3], best[4]], [lat, lon]);
    const y = Math.sin(rad(lon - best[4])) * Math.cos(rad(lat));
    const x = Math.cos(rad(best[3])) * Math.sin(rad(lat)) - Math.sin(rad(best[3])) * Math.cos(rad(lat)) * Math.cos(rad(lon - best[4]));
    const dir = DIRS[Math.round(((Math.atan2(y, x) * 180 / Math.PI + 360) % 360) / 45) % 8];
    const region = best[2] === 'United States of America' ? best[1] : (best[2] === 'Canada' || best[2] === 'Australia') && best[1] ? `${best[1]}, ${best[2]}` : best[2];
    return { name: best[0] + (region && region !== best[0] ? ', ' + region : ''), km: d, dir };
  }
  function inRing(r, x, y) {
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function seaAt(lat, lon) {
    for (const s of SEAS) {
      if (lon < s.b[0] || lon > s.b[2] || lat < s.b[1] || lat > s.b[3]) continue;
      for (const r of s.r) if (inRing(r, lon, lat)) return s.n;
    }
    return '';
  }
  function placeHTML(lat, lon) {
    const p = nearestPlace(lat, lon), sea = seaAt(lat, lon);
    let line = '';
    if (p) {
      const mi = p.km * 0.621371;
      line = mi < 3 ? `Near ${esc(p.name)}` : `${Math.round(mi).toLocaleString()} mi (${Math.round(p.km).toLocaleString()} km) ${p.dir} of ${esc(p.name)}`;
    }
    return line + (sea ? `<small>${esc(sea)}</small>` : '') || '\u2014';
  }

  /* ---------------- weather and local time (Open-Meteo) ---------------- */
  const WMO = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail' };
  const wxCache = new Map();
  let wxToken = 0;
  function loadWeather() {
    const sub = S.sel; if (!sub) return;
    const noon = Math.min(S.day + DAY / 2, lastT(sub));
    const pos = posAt(sub, noon); if (!pos) return;
    const real = sub.realT(noon);
    const date = sub.kind === 'past' ? new Date(real * 1000).toISOString().slice(0, 10) : ymd(S.day);
    const lat = pos[0].toFixed(1), lon = pos[1].toFixed(1);
    const key = `${lat},${lon},${date}`;
    const token = ++wxToken;
    const show = (w) => {
      if (token !== wxToken) return;
      if (!w) { $('#wx').textContent = '\u2014'; return; }
      if (w.offset != null) { S.offset = w.offset; renderTime(); }
      if (w.hi == null) { $('#wx').textContent = '\u2014'; return; }
      const c = (f) => Math.round((f - 32) * 5 / 9);
      $('#wx').innerHTML = `${esc(WMO[w.code] || '')}${WMO[w.code] ? ', ' : ''}high ${Math.round(w.hi)}\u00b0F (${c(w.hi)}\u00b0C), low ${Math.round(w.lo)}\u00b0F (${c(w.lo)}\u00b0C)` +
        (w.wind != null ? `<small>Wind to ${Math.round(w.wind)} mph (${Math.round(w.wind * 1.609)} km/h)</small>` : '');
    };
    if (wxCache.has(key)) { show(wxCache.get(key)); return; }
    $('#wx').textContent = '\u2026';
    const age = (NOW() - real) / DAY;
    const host = age < 80 ? 'https://api.open-meteo.com/v1/forecast' : 'https://archive-api.open-meteo.com/v1/archive';
    const url = `${host}?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max&start_date=${date}&end_date=${date}&timezone=auto&temperature_unit=fahrenheit&wind_speed_unit=mph`;
    fetch(url).then((r) => r.ok ? r.json() : null).then((j) => {
      const d = j && j.daily;
      const w = j ? { offset: j.utc_offset_seconds, code: d && d.weather_code ? d.weather_code[0] : null, hi: d && d.temperature_2m_max ? d.temperature_2m_max[0] : null, lo: d && d.temperature_2m_min ? d.temperature_2m_min[0] : null, wind: d && d.wind_speed_10m_max ? d.wind_speed_10m_max[0] : null } : null;
      wxCache.set(key, w); show(w);
    }).catch(() => show(null));
  }

  /* ---------------- globe ---------------- */
  let globe = null, shade = null;
  function centroid(list) {
    let x = 0, y = 0, z = 0;
    for (const [la, lo] of list) { x += Math.cos(rad(la)) * Math.cos(rad(lo)); y += Math.cos(rad(la)) * Math.sin(rad(lo)); z += Math.sin(rad(la)); }
    return { lat: Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI, lng: Math.atan2(y, x) * 180 / Math.PI };
  }
  function subsolar(date) {
    const start = Date.UTC(date.getUTCFullYear(), 0, 0);
    const n = Math.floor((date - start) / 864e5);
    const g = 2 * Math.PI / 365 * (n - 1 + (date.getUTCHours() - 12) / 24);
    const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const eot = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const utcMin = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
    return { lat: decl * 180 / Math.PI, lng: (720 - utcMin - eot) / 4 };
  }
  function initGlobe() {
    const el = $('#globe');
    try {
      globe = new Globe(el, { animateIn: false })
        .backgroundColor('rgba(0,0,0,0)')
        .globeImageUrl('assets/img/earth-blue-marble.jpg')
        .bumpImageUrl('assets/img/earth-topology.png')
        .atmosphereColor('#8fd0e8').atmosphereAltitude(0.16)
        .htmlLat('lat').htmlLng('lng').htmlAltitude(0.012)
        .htmlElement((d) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'pin' + (d.up ? ' up' : ''); b.setAttribute('aria-label', d.name);
          b.innerHTML = `<i></i><b>${esc(d.name)}</b>`;
          b.addEventListener('click', () => select(d.sub));
          return b;
        })
        .htmlElementVisibilityModifier((node, visible) => { node.style.opacity = visible ? 1 : 0; node.style.pointerEvents = visible ? 'auto' : 'none'; })
        .pathPoints('pts').pathPointLat((p) => p[0]).pathPointLng((p) => p[1]).pathPointAlt(0.004)
        .pathColor(() => 'rgba(255,194,51,0.85)').pathStroke(1.6).pathDashLength(1).pathDashGap(0).pathTransitionDuration(0);
      const c = globe.controls(); c.autoRotate = false; c.minDistance = 115; c.maxDistance = 520; c.enablePan = false;
      const fit = () => globe.width(el.clientWidth).height(el.clientHeight);
      new ResizeObserver(fit).observe(el); fit();
      globe.onGlobeReady(() => { try { shadeGlobe(); } catch (e) { console.warn('day/night shading off', e); } });
    } catch (e) {
      console.warn('globe unavailable', e); globe = null;
    }
  }
  /* day and night: darken the half of the globe facing away from the sun */
  function shadeGlobe() {
    const mat = globe.globeMaterial();
    const lights = globe.lights ? globe.lights() : [];
    const amb = lights.find((l) => l.isAmbientLight);
    if (amb) { amb.intensity = 3.2; globe.lights([amb]); }
    const cam = globe.camera();
    const sunWorld = cam.position.clone(), sunView = cam.position.clone();
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.sunView = { value: sunView };
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'uniform vec3 sunView;\nvoid main() {')
        .replace('#include <dithering_fragment>', 'float lit = smoothstep(-0.12, 0.22, dot(normalize(vNormal), normalize(sunView)));\n gl_FragColor.rgb *= mix(0.22, 1.0, lit);\n#include <dithering_fragment>');
      shade = sh;
    };
    mat.needsUpdate = true;
    const tick = () => {
      const s = subsolar(new Date());
      const p = globe.getCoords(s.lat, s.lng, 0);
      sunWorld.set(p.x, p.y, p.z).normalize();
      sunView.copy(sunWorld).transformDirection(cam.matrixWorldInverse);
      requestAnimationFrame(tick);
    };
    tick();
  }
  function drawGlobe(fly) {
    if (!globe) return;
    const subs = S.subjects[S.mode].filter((s) => s.pts.length);
    const now = NOW();
    const pins = subs.map((s) => { const p = posAt(s, s.kind === 'past' ? now : lastT(s)); return { lat: p[0], lng: p[1], name: nameOf(s), sub: s }; });
    // labels of animals that sit close together take turns below and above their dot
    pins.forEach((p, i) => { p.up = pins.slice(0, i).some((q) => !q.up && km([p.lat, p.lng], [q.lat, q.lng]) < 700); });
    globe.htmlElementsData(pins);
    globe.pathsData(subs.map((s) => {
      const end = s.kind === 'past' ? now : lastT(s);
      return { pts: s.pts.filter((p) => p[0] > end - 30 * DAY && p[0] <= end).map((p) => [p[1], p[2]]) };
    }).filter((p) => p.pts.length > 1));
    if (pins.length && fly !== false) {
      const c = centroid(pins.map((p) => [p.lat, p.lng]));
      const spread = Math.max(...pins.map((p) => km([c.lat, c.lng], [p.lat, p.lng])));
      globe.pointOfView({ lat: c.lat, lng: c.lng, altitude: Math.min(2.4, Math.max(1.25, spread / 1800)) }, fly === 'jump' || reduceMotion ? 0 : 900);
    }
  }

  /* ---------------- map ---------------- */
  let map = null, layer = null, here = null, done = null, mapRef = 0;
  function initMap() {
    if (map) return;
    map = L.map('map', { zoomControl: false, worldCopyJump: true, zoomSnap: 0.25, minZoom: 2, maxZoom: 17 });
    L.control.zoom({ position: 'topright' }).addTo(map);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 17, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' }).addTo(map);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 17, opacity: 0.85 }).addTo(map);
    layer = L.layerGroup().addTo(map);
  }
  const LL = (p) => [p[1], unwrap(p[2], mapRef)];

  /* ---------------- rendering ---------------- */
  function renderRoster() {
    const box = $('#roster'); box.innerHTML = '';
    for (const s of S.subjects[S.mode]) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'animal';
      const ph = s.photo && M.photos[s.photo];
      const nm = nameOf(s);
      b.innerHTML = (ph ? `<img class="pic" src="data/${esc(ph.file)}" alt="">` : `<span class="pic" aria-hidden="true">${esc(nm.slice(0, 1))}</span>`) +
        `<span><b>${esc(nm)}</b><span>${esc(nm === s.species ? s.sci : s.species)}</span></span>`;
      b.addEventListener('click', () => select(s));
      box.appendChild(b);
    }
  }

  function metric(str, kind) {
    if (!str) return '';
    const n = str.replace(/,/g, '');
    if (kind === 'len') { const m = n.match(/(\d+)\s*ft\.?\s*(\d+)?/); if (!m) return esc(str); const inches = +m[1] * 12 + (+m[2] || 0); return `${m[1]} ft${m[2] ? ' ' + m[2] + ' in' : ''} (${(inches * 0.0254).toFixed(1)} m)`; }
    const m = n.match(/([\d.]+)/); if (!m) return esc(str);
    return `${Math.round(+m[1]).toLocaleString()} lb (${Math.round(+m[1] * 0.4536).toLocaleString()} kg)`;
  }

  function renderDetail() {
    const s = S.sel;
    $('#name').textContent = nameOf(s);
    $('#nameform').hidden = true; $('#rename').hidden = false;
    $('#species').innerHTML = `${nameOf(s) === s.species ? '' : esc(s.species) + ' '}${s.sci ? `<i>${esc(s.sci)}</i>` : ''}`;
    const ph = s.photo && M.photos[s.photo], fig = $('#photo');
    fig.hidden = !ph;
    if (ph) {
      fig.querySelector('img').src = 'data/' + ph.file;
      fig.querySelector('img').alt = s.species;
      fig.querySelector('figcaption').innerHTML = `${esc(/^[aeiou]/i.test(s.species) ? 'An' : 'A')} ${esc(s.species.toLowerCase())}. Photo: ${ph.page ? `<a href="${esc(ph.page)}" target="_blank" rel="noopener">` : ''}${esc(ph.artist || 'Wikimedia Commons')}${ph.page ? '</a>' : ''}, ${esc(ph.license)}`;
    }
    const rows = [];
    const i = s.info || {};
    if (i.length) rows.push(['Length', metric(i.length, 'len')]);
    if (i.weight) rows.push(['Weight', metric(i.weight, 'wt')]);
    if (i.gender) rows.push(['Sex', esc(i.gender)]);
    if (i.tagged) rows.push(['Tagged at', esc(i.tagged)]);
    if (s.kind === 'past') {
      const ok = (v) => v && v !== 'not specified';
      if (ok(s.seg.sex)) rows.push(['Sex', esc(s.seg.sex[0].toUpperCase() + s.seg.sex.slice(1))]);
      if (ok(s.seg.stage)) rows.push(['Age', esc(s.seg.stage[0].toUpperCase() + s.seg.stage.slice(1).replace(/-/g, ' '))]);
      rows.push(['Tag', esc(s.seg.tag)]);
      rows.push(['Recorded', `${fmtShort(s.recStart + 43200, true)} to ${fmtShort(s.recEnd - 43200, true)}`]);
    }
    rows.push(['Tracked by', esc(s.source)]);
    $('#facts').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    $('#s-total-label').textContent = s.kind === 'live' && !s.historic ? `Total since ${fmtShort(s.since)}` : 'Total';
    const upto = s.until || Infinity;
    $('#s-total').innerHTML = dist(pathKm(s.pts.filter((p) => p[0] >= s.since && p[0] < upto)));
    renderHistory();
  }

  function historyItems(s) {
    const items = [];
    if (s.kind === 'live') {
      const e = s.entry;
      (e.history || []).forEach((h) => items.push({ key: h.track, label: store.get('name:' + h.track) || h.name, when: `${fmtShort(parseYMD(h.from), true)} to ${fmtShort(parseYMD(h.to), true)}`, open: () => getJSON(`data/tracks/${h.track}.json`).then((t) => liveSubject(e, t, h)) }));
      const cur = S.subjects.live.find((x) => x.slot === s.slot);
      if (items.length && cur) items.push({ key: cur.key, label: nameOf(cur), when: `Since ${fmtShort(cur.since, true)}`, open: () => Promise.resolve(cur) });
    } else {
      const cur = S.subjects.past.find((x) => x.slot === s.slot);
      for (let i = 0; i < cur.segIdx; i++) {
        const seg = cur.file.segments[i], a0 = adoption0(), k = `past:${s.slot}:${seg.tag}`;
        items.push({ key: k, label: store.get('name:' + k) || s.species, when: `${fmtShort(addDays(a0, seg.start_day), true)} to ${fmtShort(addDays(a0, seg.start_day + seg.days - 1), true)}`, open: () => Promise.resolve(pastSubject(cur.entry, cur.file, i, true)) });
      }
      if (items.length) items.push({ key: cur.key, label: nameOf(cur), when: `Since ${fmtShort(cur.since, true)}`, open: () => Promise.resolve(cur) });
    }
    return items;
  }
  function renderHistory() {
    const s = S.sel, items = historyItems(s), box = $('#history'), ul = box.querySelector('ul');
    box.hidden = !items.length; ul.innerHTML = '';
    for (const it of items) {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.innerHTML = `<b>${esc(it.label)}</b><span>${esc(it.when)}</span>`;
      if (it.key === s.key) b.setAttribute('aria-current', 'true');
      b.addEventListener('click', () => it.open().then((sub) => select(sub, true)).catch(() => {}));
      li.appendChild(b); ul.appendChild(li);
    }
  }

  function renderDay(refit) {
    const s = S.sel; if (!s) return;
    const tr = dayTrack(s, S.day);
    S.track = tr;
    $('#daytext').textContent = fmtDay(S.day);
    const pick = $('#daypick'); pick.value = ymd(S.day); pick.min = ymd(s.days[0]); pick.max = ymd(s.days[s.days.length - 1]);
    const idx = s.days.indexOf(S.day);
    $('#prev').disabled = idx <= 0; $('#next').disabled = idx < 0 || idx >= s.days.length - 1;
    const rec = s.recDay(S.day);
    $('#recdate').textContent = rec ? `Recorded ${new Date(rec * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}` : '';

    const stops = findStops(tr.fixes, s.stopKm);
    S.stops = stops;
    $('#s-day').innerHTML = dist(pathKm(tr.pts));
    $('#s-rest').textContent = stops.length ? dur(Math.max(...stops.map((x) => x.t1 - x.t0))) : 'None';

    const ticks = $('#ticks');
    ticks.innerHTML = stops.map((x) => `<u style="left:${(x.t0 - S.day) / DAY * 100}%;width:${Math.max(0.6, (x.t1 - x.t0) / DAY * 100)}%"></u>`).join('') +
      tr.fixes.map((p) => `<i style="left:${(p[0] - S.day) / DAY * 100}%"></i>`).join('');

    if (map) {
      layer.clearLayers();
      mapRef = tr.pts.length ? tr.pts[0][2] : 0;
      const trail = s.pts.filter((p) => p[0] >= S.day - 6 * DAY && p[0] <= S.day);
      if (trail.length > 1) L.polyline(trail.map(LL), { color: '#ffffff', weight: 2, opacity: 0.4, interactive: false }).addTo(layer);
      if (tr.pts.length > 1) L.polyline(tr.pts.map(LL), { color: '#ffc233', weight: 3, opacity: 0.5, dashArray: '2 7', interactive: false }).addTo(layer);
      done = L.polyline([], { color: '#ffc233', weight: 4, opacity: 1, interactive: false }).addTo(layer);
      for (const p of tr.fixes) L.circleMarker(LL(p), { radius: 3.5, color: '#071824', weight: 1, fillColor: '#ffffff', fillOpacity: 1 }).bindTooltip(fmtClock(p[0]), { className: 'lbl', direction: 'top' }).addTo(layer);
      for (const x of stops) L.circleMarker([x.lat, unwrap(x.lon, mapRef)], { radius: 13, color: '#f0674f', weight: 3, fillColor: '#f0674f', fillOpacity: 0.25 }).bindTooltip(`Rested ${dur(x.t1 - x.t0)}`, { className: 'lbl', direction: 'bottom', offset: [0, 14], permanent: stops.length === 1 }).addTo(layer);
      here = L.marker([0, 0], { icon: L.divIcon({ className: '', html: '<div class="here"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }), interactive: false, zIndexOffset: 1000 }).addTo(layer);
      here.bindTooltip(nameOf(s), { className: 'lbl', direction: 'top', offset: [0, -12], permanent: true });
      if (refit !== false && tr.pts.length) {
        const b = L.latLngBounds(tr.pts.map(LL));
        const small = window.innerWidth <= 860;
        map.fitBounds(b.pad(0.25), { paddingBottomRight: [20, small ? 150 : 170], paddingTopLeft: [20, 20], maxZoom: s.sea ? SEA_ZOOM : LAND_ZOOM, animate: false });
      }
    }
    const mid = posAt(s, Math.min(S.day + DAY / 2, lastT(s)));
    S.offset = mid ? Math.round(mid[1] / 15) * 3600 : 0;      // rough, until the weather lookup returns the real zone
    renderTime();
    loadWeather();
  }

  function renderTime() {
    const s = S.sel; if (!s || !S.track) return;
    const t = Math.max(S.day, Math.min(S.t, S.track.end));
    const scrub = $('#scrub');
    const v = Math.round((t - S.day) / 60);
    scrub.value = v; scrub.style.setProperty('--p', (v / 1440 * 100) + '%');
    $('#clock').textContent = fmtClock(t);
    const pos = posAt(s, t); if (!pos) return;
    if (map && here) {
      here.setLatLng([pos[0], unwrap(pos[1], mapRef)]);
      const pts = S.track.pts.filter((p) => p[0] <= t).map(LL); pts.push([pos[0], unwrap(pos[1], mapRef)]);
      done.setLatLngs(pts);
    }
    $('#place').innerHTML = placeHTML(pos[0], pos[1]);
    const off = S.offset || 0, hrs = off / 3600;
    const local = new Date((s.realT(t) + off) * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
    $('#ltime').innerHTML = `${local}<small>UTC${hrs < 0 ? '\u2212' : '+'}${Math.abs(hrs) % 1 ? Math.abs(hrs).toFixed(1) : Math.abs(hrs)}</small>`;
  }

  /* ---------------- actions ---------------- */
  function setMode(mode) {
    stop();
    S.mode = mode; app.dataset.mode = mode; store.set('mode', mode);
    document.querySelectorAll('.modes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('#note').textContent = NOTES[mode];
    showGlobe();
    renderRoster(); drawGlobe();
    checkSwaps();
  }

  function showGlobe() {
    stop();
    S.sel = null;
    app.dataset.view = 'globe';
    $('#map').hidden = true; $('#deck').hidden = true; $('#detail').hidden = true; $('#roster').hidden = false;
    if (globe) { globe.resumeAnimation(); drawGlobe(false); }
  }

  function select(sub, direct) {
    stop();
    if (!sub.pts.length) return;
    S.sel = sub;
    const today = todayStart();
    let day = sub.days[sub.days.length - 1];
    if (sub.kind === 'past' && !sub.historic) { const le = sub.days.filter((d) => d <= today); if (le.length) day = le[le.length - 1]; }
    S.day = day;
    S.t = sub.kind === 'past' && !sub.historic && day === today ? Math.min(NOW(), addDays(day, 1)) : addDays(day, 1);
    $('#roster').hidden = true; $('#detail').hidden = false;
    renderDetail();
    $('#side').scrollTop = 0;
    const open = () => {
      if (S.sel !== sub) return;
      app.dataset.view = 'map';
      $('#map').hidden = false; $('#deck').hidden = false;
      if (globe) globe.pauseAnimation();
      initMap(); map.invalidateSize();
      renderDay();
    };
    const p = posAt(sub, S.t);
    if (globe && !direct && !reduceMotion && app.dataset.view === 'globe') {
      globe.pointOfView({ lat: p[0], lng: p[1], altitude: 0.45 }, 850);
      setTimeout(open, 900);
    } else open();
  }

  function gotoDay(ds, atEnd) {
    stop();
    const s = S.sel; if (!s || !s.days.length) return;
    let best = s.days[0];
    for (const d of s.days) if (Math.abs(d - ds) < Math.abs(best - ds)) best = d;
    S.day = best; S.t = atEnd ? addDays(best, 1) : best;
    renderDay();
  }
  function stepDay(n) {
    const s = S.sel, i = s.days.indexOf(S.day), j = i + n;
    if (j >= 0 && j < s.days.length) gotoDay(s.days[j], false);
  }

  function stop() {
    S.playing = false; cancelAnimationFrame(S.raf);
    const b = $('#play'); b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Play the day');
  }
  function play() {
    if (S.playing) { stop(); return; }
    if (!S.track) return;
    if (S.t >= S.track.end - 60) S.t = S.day;
    S.playing = true;
    const b = $('#play'); b.setAttribute('aria-pressed', 'true'); b.setAttribute('aria-label', 'Pause');
    let prev = performance.now();
    const speed = DAY / 24;                       // a full day plays in 24 seconds
    const frame = (now) => {
      if (!S.playing) return;
      S.t += (now - prev) / 1000 * speed; prev = now;
      if (S.t >= S.track.end) { S.t = S.track.end; renderTime(); stop(); return; }
      renderTime();
      S.raf = requestAnimationFrame(frame);
    };
    S.raf = requestAnimationFrame(frame);
  }

  /* "Tracker died" notice when a slot has moved on to a new animal */
  let swapQueue = [];
  function checkSwaps() {
    swapQueue = S.subjects[S.mode].filter((s) => s.events.length && +(store.get('ack:' + s.slot + ':' + s.kind) || 0) < s.events[s.events.length - 1].n);
    nextSwap();
  }
  function nextSwap() {
    const s = swapQueue[0], dlg = $('#swap');
    if (!s || !dlg.showModal || dlg.open) return;
    $('#swap-text').textContent = SWAP_TEXT;
    const inp = $('#swap-name'); inp.value = ''; inp.placeholder = s.defName;
    dlg.showModal();
  }
  $('#swap').addEventListener('close', () => {
    const s = swapQueue.shift(); if (!s) return;
    const v = $('#swap-name').value.trim();
    if (v) store.set('name:' + s.key, v);
    store.set('ack:' + s.slot + ':' + s.kind, String(s.events[s.events.length - 1].n));
    renderRoster(); drawGlobe(false);
    if (S.sel) renderDetail();
    nextSwap();
  });

  /* ---------------- wiring ---------------- */
  document.querySelectorAll('.modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('#back').addEventListener('click', showGlobe);
  $('#prev').addEventListener('click', () => stepDay(-1));
  $('#next').addEventListener('click', () => stepDay(1));
  $('#play').addEventListener('click', play);
  $('#daypick').addEventListener('change', (e) => { if (e.target.value) gotoDay(parseYMD(e.target.value), false); });
  $('#scrub').addEventListener('input', (e) => { stop(); S.t = S.day + e.target.value * 60; renderTime(); });
  $('#rename').addEventListener('click', () => {
    $('#nameform').hidden = false; $('#rename').hidden = true;
    const i = $('#nameinput'); i.value = nameOf(S.sel); i.focus(); i.select();
  });
  $('#nameform').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#nameinput').value.trim();
    store.set('name:' + S.sel.key, v && v !== S.sel.defName ? v : null);
    renderDetail(); renderRoster();
    if (here) here.setTooltipContent(nameOf(S.sel));
  });

  /* ---------------- start ---------------- */
  async function start() {
    initGlobe();
    try {
      M = await getJSON('data/manifest.json');
      const [liveTracks, pastFiles, places, seas] = await Promise.all([
        Promise.all(M.live.map((e) => getJSON(`data/tracks/${e.track}.json`).catch(() => ({ id: e.track, pts: [] })))),
        Promise.all(M.past.map((p) => getJSON('data/' + p.file).catch(() => ({ segments: [] })))),
        getJSON('data/geo/places.json').catch(() => []),
        getJSON('data/geo/seas.json').catch(() => []),
      ]);
      PLACES = places; SEAS = seas;
      S.subjects.live = M.live.map((e, i) => liveSubject(e, liveTracks[i]));
      S.subjects.past = M.past.map((p, i) => pastFiles[i].segments.length ? pastSubject(p, pastFiles[i], pastSegIndex(p)) : null).filter(Boolean);
      const sources = [...new Set([...S.subjects.live, ...S.subjects.past].map((s) => s.source))].join(', ');
      $('#credits').innerHTML = `Tracks: ${esc(sources)}. Imagery: Esri, NASA. Places: Natural Earth. Weather: Open-Meteo.<br>Updated ${new Date(M.generated).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`;
      const saved = store.get('mode');
      setMode(saved === 'past' && S.subjects.past.length ? 'past' : 'live');
      if (globe) drawGlobe('jump');
    } catch (e) {
      console.error(e);
      const d = document.createElement('div'); d.id = 'fail'; d.textContent = 'The tracker could not load its data. Reload the page to try again.';
      $('#stage').appendChild(d);
    }
  }
  start();
})();
