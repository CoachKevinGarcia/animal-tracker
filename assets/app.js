/* Animal Tracker — one page, no build step.
   Data comes from data/manifest.json, written each morning by pipeline/update.py. */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const DAY = 86400;
  const NOTES = {
    live: '',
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
  const distText = (kmv) => { const mi = kmv * 0.621371, f = (v) => v >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1); return `${f(mi)} mi (${f(kmv)} km)`; };
  function dur(sec) {
    const mins = Math.round(sec / 60), h = Math.floor(mins / 60), m = mins % 60;
    return h ? `${h} h ${m} min` : `${m} min`;
  }

  /* ---------------- data ---------------- */
  let M = null;               // manifest
  let PLACES = [], SEAS = [], ABOUT = {}, WORDS = {};
  /* wording still waiting for an OK is marked "draft" in assets/words.json and only shows with ?preview on the address */
  const PREVIEW = /[?&]preview\b/.test(location.search);
  const words = (k) => WORDS[k] && (!WORDS.draft || PREVIEW) ? WORDS[k] : null;
  const S = { mode: 'live', subjects: { live: [], past: [] }, sel: null, day: 0, t: 0, span: 1, playing: false, raf: 0 };
  const FLIES = /eagle|stork|hornbill|swan|crane|osprey|vulture/i;

  const getJSON = (url) => fetch(url, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });

  function nameOf(sub) { return store.get('name:' + sub.key) || sub.defName; }

  /* ---------------- kept on this device: her favorite, and where things stood at her last visit ---------------- */
  const subId = (s) => s.kind + ':' + s.slot;
  const isFav = (s) => !s.historic && store.get('fav') === subId(s);
  const STAR = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="m10 2.2 2.4 4.9 5.4.8-3.9 3.8.9 5.4L10 14.5l-4.8 2.6.9-5.4L2.2 7.9l5.4-.8Z" fill="currentColor"/></svg>';
  const VISIT_GAP = 3 * 3600;      // coming back within three hours counts as the same visit
  let BASE = null, madeUp = false; // how things stood when her visit before this one ended (made up for a preview with no earlier visit)
  function snapshot() { const last = {}; for (const s of S.subjects.live) last[s.key] = lastT(s); return { t: Math.round(NOW()), ahead: ahead(), last }; }
  function saveSeen() { if (M) store.set('seen', JSON.stringify({ base: madeUp ? null : BASE, cur: snapshot() })); }
  function loadSeen() {
    let seen = null; try { seen = JSON.parse(store.get('seen') || 'null'); } catch (e) { /* start over */ }
    const ok = (x) => x && typeof x.t === 'number' ? x : null;
    const cur = seen && ok(seen.cur);
    BASE = cur && NOW() - cur.t >= VISIT_GAP ? cur : seen && ok(seen.base) || null;
    saveSeen();
    if (!BASE && PREVIEW) { madeUp = true; BASE = { t: NOW() - DAY, ahead: ahead(), last: {} }; }
  }
  /* how far an animal has gone since then; for a live animal that means the positions that have come in since */
  function movedSince(s) {
    s.moved = null; s.fresh = false;
    if (!BASE || !s.pts.length) return null;
    const past = s.kind === 'past';
    const a = past ? BASE.t + (BASE.ahead || 0) * DAY : (BASE.last && BASE.last[s.key]) || BASE.t;
    const b = past ? pastNow() : lastT(s) + 1;
    s.fresh = past || lastT(s) > a;
    s.moved = b > a ? pathKm(rangeTrack(s, a, b).pts) : 0;
    return s.moved;
  }
  /* the list of animals, with the one that moved the most since her last visit first */
  function rosterOrder() {
    const subs = S.subjects[S.mode].slice();
    let top = null, best = 0.2;
    for (const s of subs) { const d = movedSince(s); if (d != null && d > best) { best = d; top = s; } }
    if (BASE && words('recap')) return subs.sort((x, y) => (y.fresh ? y.moved : -1) - (x.fresh ? x.moved : -1));   // with the figures showing, most to least
    if (top) { subs.splice(subs.indexOf(top), 1); subs.unshift(top); }
    return subs;
  }
  const fmtWhen = (t) => new Date(t * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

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
      entry: e, historic: !!hist, events: hist ? [] : (e.events || []), stopKm: 1.5, sea: !e.land, flies: FLIES.test((e.group || '') + ' ' + (track.species || e.species || '')),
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
    const reveal = historic ? Infinity : addDays(pastToday(), 1);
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
      events: segIdx > 0 && !historic ? [{ n: segIdx }] : [], stopKm: 1.5, sea: !p.land, flies: FLIES.test(p.species || ''),
      realT: (t) => { const ds = dayStart(t); return recStart + dayDiff(startLocal, ds) * DAY + (t - ds); },
      recDay: (ds) => recStart + dayDiff(startLocal, ds) * DAY,
      recStart, recEnd: recStart + seg.days * DAY,
    };
    indexDays(sub);
    return sub;
  }

  function todayStart() { return dayStart(NOW()); }
  /* Past can be moved ahead a day at a time; how far is kept on this device */
  const ahead = () => Math.max(0, parseInt(store.get('ahead') || '0', 10) || 0);
  const pastToday = () => addDays(todayStart(), ahead());
  const pastNow = () => NOW() + (pastToday() - todayStart());
  /* day 1 of the replay; before the gift date the site previews day 1 */
  function adoption0() { return Math.min(parseYMD(M.adoption_date), todayStart()); }
  function pastSegIndex(p) {
    const a0 = adoption0();
    let d = Math.max(0, dayDiff(a0, pastToday()));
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

  /* first index whose time is at or after t */
  function lb(a, t) { let lo = 0, hi = a.length; while (lo < hi) { const mid = (lo + hi) >> 1; (a[mid][0] < t ? (lo = mid + 1) : (hi = mid)); } return lo; }
  function rangeTrack(sub, t0, t1) {
    const de = Math.min(t1, Math.max(lastT(sub), t0));
    const i0 = lb(sub.pts, t0), i1 = lb(sub.pts, t1);
    const fixes = sub.pts.slice(i0, i1);
    const out = [];
    const first = sub.pts.length && sub.pts[0][0] < t0 ? posAt(sub, t0) : null;
    if (first) out.push([t0, first[0], first[1]]);
    out.push(...fixes);
    const end = posAt(sub, de);
    if (end && (!out.length || out[out.length - 1][0] < de)) out.push([de, end[0], end[1]]);
    // the longest silence that touches this stretch
    let gap = 0;
    for (let i = Math.max(1, i0); i <= Math.min(i1, sub.pts.length - 1); i++) gap = Math.max(gap, sub.pts[i][0] - sub.pts[i - 1][0]);
    return { pts: out, fixes, start: t0, end: de, gap };
  }
  const dayTrack = (sub, ds) => rangeTrack(sub, ds, addDays(ds, 1));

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

  /* ---------------- reads worked out from the track ---------------- */
  /* is the sun up at this place and moment (real time, not replay time) */
  function sunUp(t, lat, lon) {
    const s = subsolar(new Date(t * 1000));
    return Math.sin(rad(lat)) * Math.sin(rad(s.lat)) + Math.cos(rad(lat)) * Math.cos(rad(s.lat)) * Math.cos(rad(lon - s.lng)) > -0.0145;
  }

  /* Traveling: ended the day far from where it began. Resting: never left a small patch. */
  function dayRead(sub, ds) {
    if (!sub.reads) sub.reads = new Map();
    if (sub.reads.has(ds)) return sub.reads.get(ds);
    const tr = dayTrack(sub, ds), p = tr.pts;
    let out = '';
    if (p.length >= 2 && tr.gap <= 36 * 3600) {
      const a = [p[0][1], p[0][2]];
      let reach = 0; for (const q of p) reach = Math.max(reach, km(a, [q[1], q[2]]));
      if (reach >= (sub.sea || sub.flies ? 25 : 8)) out = 'Likely traveling';
      else if (tr.fixes.length >= 3 && reach < (sub.sea ? 1.5 : 0.4)) out = 'Likely resting';
      else out = 'Likely staying close';
    }
    if (ds < todayStart() || sub.kind === 'past') sub.reads.set(ds, out);
    return out;
  }

  /* distance covered with the sun up and with it down */
  function dayNight(sub, tr) {
    const p = tr.pts, days = Math.max(1, (tr.end - tr.start) / DAY);
    if (p.length < 2 || tr.fixes.length / days < 4) return null;
    const o = { sun: 0, dark: 0, sunH: 0, darkH: 0 };
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i], dt = b[0] - a[0]; if (dt <= 0 || dt > 8 * 3600) continue;   // a long silence tells nothing about day or night
      const d = km([a[1], a[2]], [b[1], b[2]]), n = Math.min(48, Math.max(1, Math.ceil(dt / 900)));
      const lonB = unwrap(b[2], a[2]);
      for (let k = 0; k < n; k++) {
        const f = (k + 0.5) / n, up = sunUp(sub.realT(a[0] + dt * f), a[1] + (b[1] - a[1]) * f, a[2] + (lonB - a[2]) * f);
        if (up) { o.sun += d / n; o.sunH += dt / n / 3600; } else { o.dark += d / n; o.darkH += dt / n / 3600; }
      }
    }
    if (o.sunH + o.darkH < 0.6 * (tr.end - tr.start) / 3600) return null;
    o.read = '';
    if (o.sunH >= 2 && o.darkH >= 2 && o.sun + o.dark >= (sub.sea ? 5 : 2)) {
      const r = (o.sun / o.sunH + 1e-9) / (o.dark / o.darkH + 1e-9);
      o.read = r > 1.5 && o.sun >= o.dark ? 'Likely more active by day' : r < 1 / 1.5 && o.dark >= o.sun ? 'Likely more active after dark' : 'Likely active day and night';
    }
    return o;
  }

  /* stretches of the scrub bar when it is night where the animal is */
  function nightBands(sub, t0, t1) {
    const n = 288, step = (t1 - t0) / n, out = [];
    let from = -1;
    for (let i = 0; i <= n; i++) {
      const t = t0 + (i + 0.5) * step, pos = i < n ? posAt(sub, Math.min(t, lastT(sub))) : null;
      const night = pos ? !sunUp(sub.realT(t), pos[0], pos[1]) : false;
      if (night && from < 0) from = i;
      if (!night && from >= 0) { out.push([from / n, i / n]); from = -1; }
    }
    return out;
  }

  /* places the animal keeps coming back to */
  function favSpots(sub) {
    if (sub.spots && sub.spotsN === sub.pts.length) return sub.spots;
    const a = sub.pts, R = sub.sea ? 5 : 0.3, dLat = R / 111.2, cells = new Map();
    for (const p of a) {
      const iy = Math.floor(p[1] / dLat), ix = Math.floor(wrap(p[2]) / (dLat / Math.max(0.15, Math.cos(rad((iy + 0.5) * dLat)))));
      const k = iy + ':' + ix, d = Math.floor(p[0] / DAY);
      let c = cells.get(k); if (!c) cells.set(k, c = { n: 0, la: 0, lo: 0, lo0: p[2], days: 0, last: -1 });
      c.n++; c.la += p[1]; c.lo += unwrap(p[2], c.lo0) - c.lo0;
      if (d !== c.last) { c.days++; c.last = d; }
    }
    const cand = [...cells.values()].filter((c) => c.days >= 3).sort((x, y) => y.days - x.days || y.n - x.n).slice(0, 40)
      .map((c) => ({ lat: c.la / c.n, lon: wrap(c.lo0 + c.lo / c.n) }));
    for (const c of cand) {
      c.visits = 0; c.n = 0; c.night = 0; c.last = 0;
      let lastIn = -1e12, out = true;
      for (const p of a) {
        if (Math.abs(p[1] - c.lat) > dLat * 1.2 || km([c.lat, c.lon], [p[1], p[2]]) > R) { out = true; continue; }
        if (out && p[0] - lastIn >= 6 * 3600) c.visits++;
        out = false; lastIn = p[0]; c.last = p[0]; c.n++;
        if (!sunUp(sub.realT(p[0]), p[1], p[2])) c.night++;
      }
    }
    cand.sort((x, y) => y.visits - x.visits || y.n - x.n);
    const top = [];
    for (const c of cand) {
      if (c.visits < (sub.sea ? 5 : 3) || top.length >= 5) break;
      if (top.every((q) => km([q.lat, q.lon], [c.lat, c.lon]) > 2.5 * R)) top.push(c);
    }
    sub.spots = top; sub.spotsN = a.length;
    return top;
  }

  /* longest day, top speed, farthest from the first fix */
  function records(sub) {
    if (sub.recs && sub.recsN === sub.pts.length) return sub.recs;
    const a = sub.pts, out = [];
    if (a.length > 2 && sub.days.length >= 2) {
      let best = null;
      for (const ds of sub.days) { const tr = dayTrack(sub, ds); if (tr.gap > 36 * 3600 || (sub.sea && tr.fixes.length < 3)) continue; const d = pathKm(tr.pts); if (!best || d > best.v) best = { v: d, day: ds }; }
      if (best && best.v > 0) out.push({ label: 'Longest day', text: distText(best.v), day: best.day });
      const minDt = 1800, maxDt = 4 * 3600;
      let fast = null;
      // only for the fliers: at sea the positions are too rough, and on foot the fixes are too far apart
      for (let i = sub.flies ? 0 : a.length, j = 1; i < a.length - 1; i++) {
        if (j <= i) j = i + 1;
        while (j < a.length - 1 && a[j][0] - a[i][0] < minDt) j++;
        const dt = a[j][0] - a[i][0]; if (dt < minDt || dt > maxDt) continue;
        const v = km([a[i][1], a[i][2]], [a[j][1], a[j][2]]) / (dt / 3600);
        if (!fast || v > fast.v) fast = { v, day: dayStart(a[i][0]) };
      }
      if (fast && fast.v >= 0.5) out.push({ label: 'Top speed', text: `${(fast.v * 0.621371).toFixed(fast.v < 16 ? 1 : 0)} mph (${fast.v.toFixed(fast.v < 16 ? 1 : 0)} km/h)`, day: fast.day });
      let far = null; const o = [a[0][1], a[0][2]];
      for (const p of a) { const d = km(o, [p[1], p[2]]); if (!far || d > far.v) far = { v: d, day: dayStart(p[0]) }; }
      if (far && far.v > 0) out.push({ label: 'Farthest from start', text: distText(far.v), day: far.day });
    }
    sub.recs = out; sub.recsN = a.length;
    return out;
  }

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
    const noon = Math.min((S.cday || S.day) + DAY / 2, lastT(sub));
    const pos = posAt(sub, noon); if (!pos) return;
    const real = sub.realT(noon);
    const date = sub.kind === 'past' ? new Date(real * 1000).toISOString().slice(0, 10) : ymd(S.cday || S.day);
    const lat = pos[0].toFixed(1), lon = pos[1].toFixed(1);
    const key = `${lat},${lon},${date}`;
    const token = ++wxToken;
    const show = (w) => {
      if (token !== wxToken) return;
      if (!w) { $('#wx').textContent = '\u2014'; return; }
      if (w.offset != null) {
        S.offset = w.offset;
        // the zone at a live animal's newest position, for its clock right now
        if (sub.kind === 'live' && !sub.historic && (S.cday || S.day) === sub.days[sub.days.length - 1]) sub.zone = w.offset;
        renderTime();
      }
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

  /* ---------------- under the animal: water depth, sea temperature, ground height, nearest water ---------------- */
  const hereCache = new Map(), waterFiles = new Map();
  let hereToken = 0, hereTimer = 0;
  const feet = (m) => `${Math.round(m * 3.28084).toLocaleString()} ft (${Math.round(m).toLocaleString()} m)`;
  const once = (key, make) => { if (!hereCache.has(key)) hereCache.set(key, make().catch(() => null)); return hereCache.get(key); };
  const jget = (url) => fetch(url).then((r) => r.ok ? r.json() : null);
  function waterFor(sub) {
    if (sub.sea || sub.kind !== 'past') return Promise.resolve(null);
    if (!waterFiles.has(sub.slot)) waterFiles.set(sub.slot, fetch(`data/water/${sub.slot}.json`, { cache: 'no-cache' }).then((r) => r.ok ? r.json() : null).catch(() => null));
    return waterFiles.get(sub.slot);
  }
  function nearestWater(feats, lat, lon) {
    const c = Math.cos(rad(lat)); let best = 1e9, name = '';
    for (const f of feats) {
      const g = f.g; let d = 1e9;
      for (let i = 0; i < g.length; i++) {
        const ax = (g[i][1] - lon) * c, ay = g[i][0] - lat;
        if (i === g.length - 1) { d = Math.min(d, Math.hypot(ax, ay)); break; }
        const dx = (g[i + 1][1] - lon) * c - ax, dy = g[i + 1][0] - lat - ay, L = dx * dx + dy * dy;
        const u = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
        d = Math.min(d, Math.hypot(ax + u * dx, ay + u * dy));
      }
      if (d < best) { best = d; name = f.n || ''; }
    }
    return { km: best * 111.2, name };
  }
  function queueHere() { clearTimeout(hereTimer); if (!S.playing) hereTimer = setTimeout(loadHere, 400); }
  function loadHere() {
    const s = S.sel; if (!s || !S.track) return;
    const t = Math.max(S.w0, Math.min(S.t, S.track.end)), pos = posAt(s, t); if (!pos) return;
    const token = ++hereToken, lat = pos[0], lon = pos[1];
    const put = (id, p) => { $(id).textContent = '\u2026'; p.then((h) => { if (token === hereToken) $(id).innerHTML = h || '\u2014'; }); };
    if (s.sea) {
      const g = encodeURIComponent(JSON.stringify({ x: +lon.toFixed(3), y: +lat.toFixed(3), spatialReference: { wkid: 4326 } }));
      put('#h1', once(`d:${lat.toFixed(3)},${lon.toFixed(3)}`, () => jget(`https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer/identify?geometry=${g}&geometryType=esriGeometryPoint&returnGeometry=false&returnCatalogItems=false&f=json`)
        .then((j) => { const v = j ? parseFloat(j.value) : NaN; return v < -0.5 ? feet(-v) : null; })));
      const date = new Date(s.realT(t) * 1000).toISOString().slice(0, 10);
      const temp = (v) => v == null ? null : `${Math.round(v * 9 / 5 + 32)}\u00b0F (${Math.round(v)}\u00b0C)`;
      // past journeys read the day's sea temperature from NOAA's daily record, saved beside the track
      if (s.kind === 'past') put('#h2', once(`sst:${s.slot}`, () => fetch(`data/sst/${s.slot}.json`, { cache: 'no-cache' }).then((r) => r.ok ? r.json() : null))
        .then((f) => { const a = f && f[s.seg.tag]; return temp(a && a.length === s.seg.days ? a[dayDiff(s.since, dayStart(Math.min(t, s.until - 1)))] : null); }));
      else put('#h2', once(`t:${lat.toFixed(1)},${lon.toFixed(1)},${date}`, () => jget(`https://marine-api.open-meteo.com/v1/marine?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&daily=sea_surface_temperature_mean&start_date=${date}&end_date=${date}`)
        .then((j) => temp(j && j.daily && j.daily.sea_surface_temperature_mean ? j.daily.sea_surface_temperature_mean[0] : null))));
    } else {
      put('#h1', once(`e:${lat.toFixed(3)},${lon.toFixed(3)}`, () => jget(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`)
        .then((j) => j && j.elevation && j.elevation[0] != null ? feet(Math.max(0, j.elevation[0])) : null)));
      put('#h2', waterFor(s).then((feats) => {
        if (token === hereToken) $('#r-h2').hidden = !feats;
        if (!feats) return null;
        const w = nearestWater(feats, lat, lon);
        return `Likely ${w.km < 0.16 ? 'under 0.1 mi (0.2 km)' : distText(w.km)}` + (w.name ? `<small>${esc(w.name)}</small>` : '');
      }));
    }
  }

  /* ---------------- globe ---------------- */
  let globe = null, shade = null;
  /* every animal has its own colour on the globe, for its badge and its path, and a small picture of its kind.
     In a picture, {c} stands for the badge colour (details cut out of the dark shape). */
  const COLORS = { 'turtle-1': '#b6f24a', 'turtle-2': '#c7a6ff', 'shark-1': '#4dd8ff', 'shark-2': '#ffffff', 'eagle-1': '#ffc233', 'eagle-2': '#ff8a5c', 'stork-1': '#ff8fdc',
    seal: '#4dd8ff', whale: '#c7a6ff', baboon: '#b6f24a', jaguar: '#ffc233', elephant: '#ff8a5c' };
  const SPARE = ['#ffc233', '#4dd8ff', '#b6f24a', '#ff8a5c', '#c7a6ff', '#ff8fdc', '#ffffff'];
  const colorOf = (s) => COLORS[s.slot] || SPARE[Math.max(0, S.subjects[s.kind].findIndex((x) => x.slot === s.slot)) % SPARE.length];
  const KINDS = [['turtle', /turtle/i], ['shark', /shark/i], ['whale', /whale|dolphin/i], ['seal', /seal/i], ['eagle', /eagle/i], ['stork', /stork/i], ['elephant', /elephant/i], ['jaguar', /jaguar/i], ['baboon', /baboon/i]];
  const glyphOf = (s, color) => { const k = KINDS.find((x) => x[1].test((s.group || '') + ' ' + (s.species || ''))); return k ? GLYPHS[k[0]].replace(/\{c\}/g, color) : ''; };
  const GLYPHS = {
      "turtle": "<ellipse cx=\"16\" cy=\"17.2\" rx=\"7.4\" ry=\"8.8\"/><ellipse cx=\"16\" cy=\"6.4\" rx=\"2.7\" ry=\"3.3\"/><path d=\"M9.6 12.2C5.6 8.6 2.4 10.4 1.6 15.2c3-1.8 5.4-1.2 7.4.6ZM22.4 12.2c4-3.6 7.2-1.8 8 3-3-1.8-5.4-1.2-7.4.6ZM10.4 24c-2.6 1.6-4 3.8-3.6 6.4 2.6-.8 4.6-2.4 5.8-4.6ZM21.6 24c2.6 1.6 4 3.8 3.6 6.4-2.6-.8-4.6-2.4-5.8-4.6ZM15 25.6l1 4 1-4Z\"/><path d=\"M16 10.6l3.6 2.6v4.6L16 20.4l-3.6-2.6v-4.6ZM16 20.4v4.4M12.4 13.2l-3-1.4M19.6 13.2l3-1.4M12.4 17.8l-3.2 1.6M19.6 17.8l3.2 1.6\" fill=\"none\" stroke=\"{c}\" stroke-width=\"0.9\"/>",
      "shark": "<path d=\"M30.4 16.2C26.4 13.2 21.4 12 18 12L15.2 5.6c-1 2.4-1.8 4.6-2.2 6.8-2.8.6-5.4 1.8-7.4 3.2L1.8 8.6c1 3.2 1.6 5.8 1.8 8.4L1.4 23.4c2.6-1.4 4.4-2.8 5.6-4.6 3 1.2 5.8 1.8 8.4 1.8L13.8 25c2.8-.8 4.8-2.4 6.2-4.6 4-.4 7.8-1.8 10.4-4.2Z\"/><path d=\"M22.6 14.4v3.4M24.2 14.6v3.2M25.8 15v2.6\" fill=\"none\" stroke=\"{c}\" stroke-width=\"0.7\"/>",
      "whale": "<path d=\"M30.6 17.4c-.2-3.6-4.6-5.8-10-5.8l-2.8-4.4c.2 2.2-.6 3.8-2 4.8-4.4.6-8 2.4-10.6 5-1.2-1.6-2.8-2.4-4.6-2.4 1.4 1.6 2 3.2 1.8 4.6-.2 1.4-.8 2.6-1.8 3.8 2.4-.2 4.4-1.4 5.8-3.2 3.6 1.6 8.2 2.2 12 1.6l.8 3.4c1.8-.9 2.9-2.3 3.4-4 4-.4 7.8-1.4 8-3.4Z\"/><circle cx=\"27\" cy=\"15.8\" r=\"0.7\" fill=\"{c}\"/>",
      "seal": "<path d=\"M29.4 9.8c.3 2.4-1 4.6-3.2 5.7-1 3.8-5 7.2-11 7.7-4 .3-7.6-.500-10.2-2.2l-3.8 2.6 1.6-3.6-2-3.2 4.6 1.2c3.6-1.7 7.6-1.8 11.6-2.2 3-.4 4.5-3 5.5-5.5.900-2.5 3.5-3.5 5.3-2.7.900.5 1.4 1.2 1.6 2.2Z\"/><path d=\"M17.4 22.6l-2.4 4.8 5.8-2 .2-3.4Z\"/><circle cx=\"26.8\" cy=\"9.6\" r=\"0.7\" fill=\"{c}\"/>",
      "eagle": "<path d=\"M16 4.6c1.3 0 1.9 1.3 1.7 2.8l-.2 2c3.7-1 8.7-1.5 13.9 0l-1.7 2.1 1.7 1-2.2 1.5 1.1 1.5-2.7.7c-3.5.3-7 .6-9.3 2l1.9 7.5c-2.7 1.1-5.7 1.1-8.4 0l1.9-7.5c-2.3-1.4-5.8-1.7-9.3-2l-2.7-.7 1.1-1.5L.6 12.5l1.7-1L.6 9.4c5.2-1.5 10.2-1 13.9 0l-.2-2c-.2-1.5.4-2.8 1.7-2.8Z\"/><path d=\"M14.4 7.4h3.2\" fill=\"none\" stroke=\"{c}\" stroke-width=\"0.8\"/>",
      "stork": "<ellipse cx=\"12.6\" cy=\"14.4\" rx=\"7.2\" ry=\"4.5\" transform=\"rotate(-14 12.6 14.4)\"/><path d=\"M16.2 12.8c1.5-3 2.2-5.6 2.4-8.2l2.8.2c-.2 3.3-.9 6.3-2.2 9ZM5.8 14.6 1.8 20l7.6-1.8Z\"/><circle cx=\"20.3\" cy=\"4.2\" r=\"2.2\"/><path d=\"M21.8 3 31 5.9 21.8 5.7Z\"/><path d=\"M12.4 18.2h1.2l.3 10.6h2v1.2h-4.4v-1.2h1.2ZM15.4 18l1.2-.2 1.3 6.2-1.2 4.8h2.2V30h-4.2v-1.2h.9l1.1-4.8Z\"/>",
      "elephant": "<path d=\"M5 12.2C5 7.6 9 6 14 6c3.6 0 6 .4 7.6 1.5 3.4-1 6.6 1.2 6.6 5.3 0 3.4.6 6.4.4 9.8-.1 1.9 1.1 2.3 1.9 1.3l.9 1.5c-1.5 2.2-5 1.8-5.2-1.9-.1-3-.4-5-1.2-6.5-.8 1.5-2 2.6-3.4 3v7.5h-4.2v-6c-2 .7-4.4.7-6.4 0v6H6.8v-8c-1.2-2-1.8-4.5-1.8-7.3Z\"/><path d=\"M5.2 10.8c-1.9 1.6-2.3 4.2-1.9 6.8l1.1-.2c-.2-2.1.2-3.9 1.2-4.9Z\"/><path d=\"M17.4 8.8c3-.5 5 1.5 4.8 4.4-.2 3-2.3 4.6-4.5 4-1-2.5-1-5.9-.3-8.4Z\" fill=\"none\" stroke=\"{c}\" stroke-width=\"0.9\"/><circle cx=\"24.8\" cy=\"11.4\" r=\"0.6\" fill=\"{c}\"/>",
      "jaguar": "<path d=\"M30.2 11l-.7 1.7c-.8 1-2 1.3-3.2 1.3-.6 1.2-1.2 2.4-1.6 3.6l1 9h-2.3l-1.4-6.8c-2.5.8-6.5.8-9.2.2l-.6 6.6H9.9l-.4-5.6c-1-1.4-1.6-3-1.6-4.6-2 1-3.9 3-4.7 5.6-.3 1-1.7.8-1.5-.4.7-3.4 3.3-6.4 6.7-7.6 3.6-1.6 8.6-1.8 12.6-1.4 1.6-1.6 3.4-3 5-3.6l.4-1.4 1.2 1.2c1.2.4 2 1.2 2.6 2.2Z\"/><g fill=\"{c}\"><circle cx=\"12.6\" cy=\"15.4\" r=\"0.8\"/><circle cx=\"16\" cy=\"16.8\" r=\"0.8\"/><circle cx=\"19.4\" cy=\"15.2\" r=\"0.8\"/><circle cx=\"10.6\" cy=\"17.8\" r=\"0.7\"/><circle cx=\"22.4\" cy=\"16.8\" r=\"0.7\"/><circle cx=\"14\" cy=\"18.6\" r=\"0.6\"/><circle cx=\"27.4\" cy=\"10.8\" r=\"0.5\"/></g>",
      "baboon": "<path d=\"M29.8 13.6l-.6 2-2.8.6c-.4 1-1 2-1.6 2.8l.6 7.6h-2.2L22 20.8c-3-.6-6.4-1-9.4-.4l-.2 6.2h-2.2l-.8-6c-1-1.5-1.4-3.1-1.2-4.7-.8-1.8-1.4-3.8-1.6-5.8-.1-1.4-1.4-1.6-1.8-.4-.4 2-1 4.4-1.8 6.6l-1-.4c.8-2.6 1.4-5.2 1.8-7.2.600-2.6 4-2.4 4.2.8.2 2 .800 3.6 1.8 4.6 3.2-1.4 7.2-2.4 10.8-2.6 1-1.8 2.8-3.2 4.8-3.2 1.6 0 2.6 1.2 2.6 2.6Z\"/><circle cx=\"26.4\" cy=\"11.4\" r=\"0.55\" fill=\"{c}\"/>"
  };

  /* badges that would sit on top of each other are nudged apart; the nudge shrinks to nothing as the globe is zoomed in */
  const PIN_GAP = 42;
  function applyPin(d) {
    if (!d.el || d.ox == null) return;
    d.el.style.setProperty('--ox', d.ox.toFixed(1) + 'px'); d.el.style.setProperty('--oy', d.oy.toFixed(1) + 'px');
    d.el.classList.toggle('up', !!d.up);
  }
  function spreadPins() {
    const pins = S.pins || []; if (!globe || !pins.length) return;
    const alt = +globe.pointOfView().altitude || 2, H = $('#globe').clientHeight || 500;
    const pxKm = H / (0.9326 * (1 + alt)) / 6371, n = pins.length;
    // where pin b sits from pin a on the screen, roughly, in pixels (only trusted for neighbours)
    const gap = (a, b) => { const la = rad((a.lat + b.lat) / 2); return [(unwrap(b.lng, a.lng) - a.lng) * 111.2 * Math.cos(la) * pxKm, -(b.lat - a.lat) * 111.2 * pxKm]; };
    const o = pins.map(() => [0, 0]), near = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const g = gap(pins[i], pins[j]); if (Math.hypot(g[0], g[1]) < 4 * PIN_GAP) near.push([i, j, g]); }
    for (let it = 0; it < 60; it++) {
      for (const [i, j, g] of near) {
        let dx = g[0] + o[j][0] - o[i][0], dy = g[1] + o[j][1] - o[i][1], d = Math.hypot(dx, dy);
        if (d >= PIN_GAP) continue;
        if (d < 0.5) { dx = 1; dy = 0; d = 1; }
        const push = (PIN_GAP - d) / 2 * 0.6;
        o[i][0] -= dx / d * push; o[i][1] -= dy / d * push; o[j][0] += dx / d * push; o[j][1] += dy / d * push;
      }
    }
    pins.forEach((p, i) => { p.ox = Math.max(-70, Math.min(70, o[i][0])); p.oy = Math.max(-70, Math.min(70, o[i][1])); p.vote = 0; });
    // a name goes above its badge when a neighbour sits below it (or, side by side, for the one on the right)
    for (const [i, j, g] of near) {
      const dx = g[0] + pins[j].ox - pins[i].ox, dy = g[1] + pins[j].oy - pins[i].oy;
      if (Math.abs(dx) > 100 || Math.abs(dy) > 70) continue;
      const v = dy > 12 ? 1 : dy < -12 ? -1 : dx > 0 ? -1 : 1;
      pins[i].vote += v; pins[j].vote -= v;
    }
    pins.forEach((p) => { p.up = p.vote > 0; });
    pins.forEach(applyPin);
  }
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
          b.type = 'button'; b.className = 'pin'; b.setAttribute('aria-label', d.name);
          b.style.setProperty('--c', d.color);
          b.innerHTML = `<i>${d.glyph ? `<svg viewBox="0 0 32 32" aria-hidden="true">${d.glyph}</svg>` : ''}</i><b>${esc(d.name)}</b>`;
          b.addEventListener('click', () => select(d.sub));
          d.el = b; applyPin(d);
          return b;
        })
        .htmlElementVisibilityModifier((node, visible) => { node.style.opacity = visible ? 1 : 0; node.style.pointerEvents = visible ? 'auto' : 'none'; })
        .pathPoints('pts').pathPointLat((p) => p[0]).pathPointLng((p) => p[1]).pathPointAlt(0.004)
        .pathColor((d) => d.color || '#ffc233').pathStroke(1.6).pathDashLength(1).pathDashGap(0).pathTransitionDuration(0);
      const c = globe.controls(); c.autoRotate = false; c.minDistance = 115; c.maxDistance = 520; c.enablePan = false;
      let queued = false;
      if (c.addEventListener) c.addEventListener('change', () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; try { spreadPins(); } catch (e) { /* badges stay where they are */ } }); });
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
    const now = pastNow();
    const pins = subs.map((s) => { const p = posAt(s, s.kind === 'past' ? now : lastT(s)), color = colorOf(s); return { lat: p[0], lng: p[1], name: nameOf(s), sub: s, color, glyph: glyphOf(s, color) }; });
    S.pins = pins;
    try { spreadPins(); } catch (e) { console.warn('badges not spread', e); }
    globe.htmlElementsData(pins);
    globe.pathsData(subs.map((s) => {
      const end = s.kind === 'past' ? now : lastT(s);
      return { pts: s.pts.filter((p) => p[0] > end - 30 * DAY && p[0] <= end).map((p) => [p[1], p[2]]), color: colorOf(s) };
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
    const subs = rosterOrder(), rc = BASE && words('recap');
    if (rc) {
      const h = document.createElement('p'); h.id = 'since';
      h.innerHTML = `<b>${esc(rc.title)}</b><span>${esc(fmtWhen(BASE.t))}</span>`;
      box.appendChild(h);
    }
    for (const s of subs) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'animal';
      const ph = s.photo && M.photos[s.photo];
      const nm = nameOf(s);
      b.style.setProperty('--c', colorOf(s));
      b.innerHTML = (ph ? `<img class="pic" src="data/${esc(ph.file)}" alt="">` : `<span class="pic" aria-hidden="true">${esc(nm.slice(0, 1))}</span>`) +
        `<span><b>${esc(nm)}${isFav(s) ? STAR : ''}</b><span>${esc(nm === s.species ? s.sci : s.species)}</span>` +
        (rc && s.moved != null ? `<em>${s.fresh ? distText(s.moved) : esc(rc.none)}</em>` : '') + '</span>';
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
    $('#fav').hidden = s.historic; $('#fav').setAttribute('aria-pressed', String(isFav(s)));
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
    $('#h1-label').textContent = s.sea ? 'Water depth' : 'Ground elevation';
    $('#h2-label').textContent = s.sea ? 'Sea temperature' : 'Nearest water';
    $('#h1').textContent = $('#h2').textContent = '\u2026';
    $('#r-h2').hidden = !s.sea; hereToken++;
    renderAbout();
    renderHistory();
    renderExtras();
  }

  /* fact card for the kind of animal, with a line for the time of year (wording lives in assets/about.json) */
  function seasonLine(a, t) {
    const d = new Date(t * 1000), md = String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
    for (const [from, to, text] of a.seasons || []) if (from <= to ? md >= from && md <= to : md >= from || md <= to) return text;
    return '';
  }
  function renderAbout() {
    const s = S.sel, a = ABOUT[s.sci], box = $('#about');
    box.hidden = !a; if (!a) return;
    box.querySelector('h3').textContent = a.title || '';
    box.querySelector('dl').innerHTML = (a.rows || []).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('') +
      ((a.seasons || []).length ? `<div id="r-season"><dt>${esc((ABOUT._labels || {}).season || '')}</dt><dd id="season"></dd></div>` : '');
  }
  function renderSeason(ds) {
    const s = S.sel, a = s && ABOUT[s.sci], el = $('#season'); if (!a || !el) return;
    const line = seasonLine(a, s.realT(ds + DAY / 2));
    el.textContent = line; $('#r-season').hidden = !line;
  }

  /* favorite spots and records for the animal on screen */
  function toMap() { if (window.innerWidth <= 860) $('#stage').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }); }
  function renderExtras() {
    const s = S.sel;
    const fill = (box, items, make) => {
      const ul = box.querySelector('ul'); ul.innerHTML = ''; box.hidden = !items.length;
      items.forEach((it, i) => {
        const li = document.createElement('li'), b = document.createElement('button');
        b.type = 'button'; make(b, it, i); li.appendChild(b); ul.appendChild(li);
      });
    };
    fill($('#spots'), favSpots(s), (b, x, i) => {
      const share = x.night / x.n;
      b.innerHTML = `<b><i class="num">${i + 1}</i>${x.visits.toLocaleString()} visits</b><span>${share >= 0.7 ? 'Mostly at night' : share <= 0.3 ? 'Mostly by day' : ''}</span>`;
      b.addEventListener('click', () => { stop(); if (map) { map.setView([x.lat, unwrap(x.lon, mapRef)], Math.max(map.getZoom(), s.sea ? 9 : 14), { animate: !reduceMotion }); if (x.mark) x.mark.openTooltip(); } toMap(); });
    });
    fill($('#records'), records(s), (b, x) => {
      b.innerHTML = `<b>${x.label}</b><span>${x.text}<small>${fmtShort(x.day, true)}</small></span>`;
      b.addEventListener('click', () => { S.span = 1; gotoDay(x.day, true); toMap(); });
    });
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

  /* the stretch on screen: one day, or the week or month that ends with it */
  function windowOf(s) {
    const w1 = addDays(S.day, 1);
    return [S.span > 1 ? Math.max(addDays(S.day, 1 - S.span), s.days[0]) : S.day, w1];
  }
  const SPAN_WORD = { 1: 'day', 7: 'week', 30: 'month' };

  function renderDay(refit) {
    const s = S.sel; if (!s) return;
    const [w0, w1] = windowOf(s), wide = S.span > 1 && w0 < S.day, len = w1 - w0;
    const tr = rangeTrack(s, w0, w1);
    S.track = tr; S.w0 = w0; S.w1 = w1; S.wide = wide; S.cday = null;
    document.querySelectorAll('.spans button').forEach((b) => { b.setAttribute('aria-pressed', String(+b.dataset.span === S.span)); b.disabled = +b.dataset.span > 1 && s.days.length < 2; });
    const thisYear = new Date(S.day * 1000).getFullYear() === new Date().getFullYear();
    $('#daytext').textContent = wide ? `${fmtShort(w0)} to ${fmtShort(S.day, !thisYear)}` : fmtDay(S.day);
    const pick = $('#daypick'); pick.value = ymd(S.day); pick.min = ymd(s.days[0]); pick.max = ymd(s.days[s.days.length - 1]);
    const idx = s.days.indexOf(S.day);
    $('#prev').disabled = wide ? w0 <= s.days[0] : idx <= 0; $('#next').disabled = idx < 0 || idx >= s.days.length - 1;
    const rec = s.recDay(S.day), recFmt = (r, y) => new Date(r * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: y ? 'numeric' : undefined, timeZone: 'UTC' });
    $('#recdate').textContent = rec ? `Recorded ${wide ? recFmt(s.recDay(w0), false) + ' to ' : ''}${recFmt(rec, true)}` : '';

    const stops = findStops(tr.fixes, s.stopKm);
    S.stops = stops;
    $('#s-day-label').textContent = `Distance this ${SPAN_WORD[wide ? S.span : 1]}`;
    $('#s-day').innerHTML = dist(pathKm(tr.pts));
    $('#s-rest').textContent = stops.length ? dur(Math.max(...stops.map((x) => x.t1 - x.t0))) : 'None';
    const dn = dayNight(s, tr);
    $('#r-dn').hidden = !dn || !dn.read; $('#r-sun').hidden = $('#r-dark').hidden = !dn;
    if (dn) { $('#s-dn').textContent = dn.read; $('#s-sun').innerHTML = dist(dn.sun); $('#s-dark').innerHTML = dist(dn.dark); }

    const pct = (t) => (t - w0) / len * 100;
    let marks = nightBands(s, w0, w1).map(([x, y]) => `<s style="left:${x * 100}%;width:${(y - x) * 100}%"></s>`).join('') +
      stops.map((x) => `<u style="left:${pct(x.t0)}%;width:${Math.max(0.6, (x.t1 - x.t0) / len * 100)}%"></u>`).join('');
    if (wide) { for (let d = addDays(w0, 1); d < w1; d = addDays(d, 1)) marks += `<i class="d" style="left:${pct(d)}%"></i>`; }
    else marks += tr.fixes.map((p) => `<i style="left:${pct(p[0])}%"></i>`).join('');
    $('#ticks').innerHTML = marks;
    const scrub = $('#scrub'); scrub.max = Math.round(len / 60);

    if (map) {
      layer.clearLayers();
      mapRef = tr.pts.length ? tr.pts[0][2] : 0;
      const trail = s.pts.slice(lb(s.pts, w0 - 6 * DAY), lb(s.pts, w0) + 1);
      if (trail.length > 1) L.polyline(trail.map(LL), { color: '#ffffff', weight: 2, opacity: 0.4, interactive: false }).addTo(layer);
      const col = colorOf(s), pic = glyphOf(s, col);    // the animal's own colour and picture, as on the globe
      if (tr.pts.length > 1) L.polyline(tr.pts.map(LL), { color: col, weight: 3, opacity: 0.55, dashArray: '2 7', interactive: false }).addTo(layer);
      done = L.polyline([], { color: col, weight: 4, opacity: 1, interactive: false }).addTo(layer);
      if (tr.fixes.length <= 300) for (const p of tr.fixes) L.circleMarker(LL(p), { radius: 3.5, color: '#071824', weight: 1, fillColor: '#ffffff', fillOpacity: 1 }).bindTooltip(wide ? `${fmtShort(p[0])}, ${fmtClock(p[0])}` : fmtClock(p[0]), { className: 'lbl', direction: 'top' }).addTo(layer);
      for (const x of stops) L.circleMarker([x.lat, unwrap(x.lon, mapRef)], { radius: wide ? 9 : 13, color: '#f0674f', weight: wide ? 2 : 3, fillColor: '#f0674f', fillOpacity: 0.25 }).bindTooltip(`Rested ${dur(x.t1 - x.t0)}`, { className: 'lbl', direction: 'bottom', offset: [0, 14], permanent: !wide && stops.length === 1 }).addTo(layer);
      favSpots(s).forEach((x, i) => {
        x.mark = L.marker([x.lat, unwrap(x.lon, mapRef)], { icon: L.divIcon({ className: '', html: `<div class="spot">${i + 1}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }), zIndexOffset: 500 })
          .bindTooltip(`${x.visits.toLocaleString()} visits`, { className: 'lbl', direction: 'top', offset: [0, -12] }).addTo(layer);
      });
      here = L.marker([0, 0], { icon: L.divIcon({ className: '', html: `<div class="here" style="--c:${col}">${pic ? `<svg viewBox="0 0 32 32" aria-hidden="true">${pic}</svg>` : ''}</div>`, iconSize: [39, 39], iconAnchor: [19.5, 19.5] }), interactive: false, zIndexOffset: 1000 }).addTo(layer);
      here.bindTooltip(nameOf(s), { className: 'lbl', direction: 'top', offset: [0, -22], permanent: true });
      if (refit !== false && tr.pts.length) {
        const b = L.latLngBounds(tr.pts.map(LL));
        const small = window.innerWidth <= 860;
        map.fitBounds(b.pad(0.25), { paddingBottomRight: [20, small ? 250 : window.innerWidth <= 1280 ? 250 : 170], paddingTopLeft: [20, 20], maxZoom: s.sea ? SEA_ZOOM : LAND_ZOOM, animate: false });
      }
    }
    const mid = posAt(s, Math.min(S.day + DAY / 2, lastT(s)));
    S.offset = mid ? Math.round(mid[1] / 15) * 3600 : 0;      // rough, until the weather lookup returns the real zone
    renderTime();
  }

  /* the day under the scrub handle: its read, and its weather once playback rests */
  function syncDay(t) {
    const s = S.sel, cd = S.wide ? Math.max(S.w0, dayStart(Math.min(t, S.track.end - 1))) : S.day;
    if (cd !== S.cday) {
      S.cday = cd;
      const read = dayRead(s, cd);
      $('#s-act').innerHTML = read ? esc(read) + (S.wide ? `<small>${fmtShort(cd)}</small>` : '') : '\u2014';
      S.wxDay = null;
      renderSeason(cd);
    }
    if (!S.playing && S.wxDay !== cd) { S.wxDay = cd; clearTimeout(S.wxTimer); if (S.wide) S.wxTimer = setTimeout(loadWeather, 350); else loadWeather(); }
  }

  function renderTime() {
    const s = S.sel; if (!s || !S.track) return;
    const t = Math.max(S.w0, Math.min(S.t, S.track.end));
    const scrub = $('#scrub');
    const v = Math.round((t - S.w0) / 60);
    scrub.value = v; scrub.style.setProperty('--p', (v / (+scrub.max || 1440) * 100) + '%');
    $('#clock').innerHTML = fmtClock(t) + (S.wide ? `<small>${fmtShort(Math.min(t, S.w1 - 1))}</small>` : '');
    syncDay(t);
    const pos = posAt(s, t); if (!pos) return;
    if (map && here) {
      here.setLatLng([pos[0], unwrap(pos[1], mapRef)]);
      const pts = S.track.pts.filter((p) => p[0] <= t).map(LL); pts.push([pos[0], unwrap(pos[1], mapRef)]);
      done.setLatLngs(pts);
    }
    $('#place').innerHTML = placeHTML(pos[0], pos[1]);
    S.shownT = t; renderLocal();
    queueHere();
  }

  /* Local time: for a live animal, the clock right now where it is (its newest position), whatever the play bar shows;
     for a recorded journey, the animal's clock at the play bar's moment */
  function renderLocal() {
    const s = S.sel; if (!s || !S.track) return;
    const now = s.kind === 'live' && !s.historic, last = s.pts[s.pts.length - 1];
    const off = now ? (s.zone != null ? s.zone : last ? Math.round(last[2] / 15) * 3600 : 0) : (S.offset || 0), hrs = off / 3600;
    const local = new Date(((now ? NOW() : s.realT(S.shownT)) + off) * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
    $('#ltime').innerHTML = `${local}<small>UTC${hrs < 0 ? '\u2212' : '+'}${Math.abs(hrs) % 1 ? Math.abs(hrs).toFixed(1) : Math.abs(hrs)}</small>`;
  }
  setInterval(() => { try { if (S.sel && S.sel.kind === 'live' && !S.sel.historic) renderLocal(); } catch (e) { /* the row keeps its last reading */ } }, 20000);

  /* ---------------- actions ---------------- */
  function setMode(mode) {
    stop();
    S.mode = mode; app.dataset.mode = mode; store.set('mode', mode);
    document.querySelectorAll('.modes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('#note').textContent = NOTES[mode];
    renderAhead();
    showGlobe();
    renderRoster(); drawGlobe();
    checkSwaps();
  }

  function renderAhead() {
    $('#aheadrow').hidden = S.mode !== 'past' || !S.subjects.past.length;
    $('#aheadday').textContent = fmtShort(pastToday(), pastToday() - todayStart() > 300 * DAY);
  }
  function buildPast() { S.subjects.past = M.past.map((p, i) => S.pastFiles[i].segments.length ? pastSubject(p, S.pastFiles[i], pastSegIndex(p)) : null).filter(Boolean); }
  function nextDay() {
    stop();
    const slot = S.sel && S.sel.kind === 'past' && !S.sel.historic ? S.sel.slot : null;
    store.set('ahead', String(ahead() + 1));
    buildPast(); renderAhead(); saveSeen();
    const sub = slot && S.subjects.past.find((x) => x.slot === slot);
    if (sub) select(sub, true);
    else if (!S.sel) { renderRoster(); drawGlobe(false); }
    checkSwaps();
  }

  function showGlobe() {
    stop();
    S.sel = null;
    app.dataset.view = 'globe';
    $('#map').hidden = true; $('#deck').hidden = true; $('#detail').hidden = true; $('#back').hidden = true; $('#roster').hidden = false;
    if (globe) { globe.resumeAnimation(); drawGlobe(false); }
  }

  function select(sub, direct) {
    stop();
    if (!sub.pts.length) return;
    S.sel = sub; S.span = 1;
    const today = sub.kind === 'past' ? pastToday() : todayStart();
    let day = sub.days[sub.days.length - 1];
    if (sub.kind === 'past' && !sub.historic) { const le = sub.days.filter((d) => d <= today); if (le.length) day = le[le.length - 1]; }
    S.day = day;
    S.t = sub.kind === 'past' && !sub.historic && day === today ? Math.min(pastNow(), addDays(day, 1)) : addDays(day, 1);
    $('#roster').hidden = true; $('#detail').hidden = false; $('#back').hidden = false;
    renderDetail();
    $('#side').scrollTop = 0;
    if (window.innerWidth <= 860) window.scrollTo(0, 0);   // on a phone the list sits below the globe: bring the map back into view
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
    S.day = best; S.t = atEnd ? addDays(best, 1) : windowOf(s)[0];
    renderDay();
  }
  function stepDay(n) {
    const s = S.sel, i = s.days.indexOf(S.day), j = i + n;
    if (S.span > 1) {
      const first = Math.min(S.day, addDays(s.days[0], S.span - 1));
      gotoDay(Math.max(first, addDays(S.day, n * S.span)), false);
    } else if (j >= 0 && j < s.days.length) gotoDay(s.days[j], false);
  }
  function setSpan(n) {
    if (!S.sel || n === S.span) return;
    stop();
    S.span = n; S.t = addDays(S.day, 1);
    renderDay();
  }

  function stop() {
    S.playing = false; cancelAnimationFrame(S.raf);
    const b = $('#play'); b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Play');
  }
  function play() {
    if (S.playing) { stop(); syncDay(S.t); queueHere(); return; }
    if (!S.track) return;
    if (S.t >= S.track.end - 60) S.t = S.w0;
    S.playing = true; hereToken++; clearTimeout(hereTimer);
    $('#h1').textContent = $('#h2').textContent = '\u2026';
    const b = $('#play'); b.setAttribute('aria-pressed', 'true'); b.setAttribute('aria-label', 'Pause');
    let prev = performance.now();
    const nDays = (S.w1 - S.w0) / DAY;
    const speed = (S.w1 - S.w0) / (24 + (nDays - 1) * 1.6);   // a day plays in 24 seconds, a week in about 34, a month in about 70
    const frame = (now) => {
      if (!S.playing) return;
      S.t += (now - prev) / 1000 * speed; prev = now;
      if (S.t >= S.track.end) { S.t = S.track.end; stop(); renderTime(); return; }
      renderTime();
      S.raf = requestAnimationFrame(frame);
    };
    S.raf = requestAnimationFrame(frame);
  }

  /* "Tracker died" notice when a slot has moved on to a new animal */
  let swapQueue = [], touring = false;
  function checkSwaps() {
    if (touring) return;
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
  $('#ahead').addEventListener('click', nextDay);
  $('#prev').addEventListener('click', () => stepDay(-1));
  $('#next').addEventListener('click', () => stepDay(1));
  $('#play').addEventListener('click', play);
  $('#daypick').addEventListener('change', (e) => { if (e.target.value) gotoDay(parseYMD(e.target.value), false); });
  $('#scrub').addEventListener('input', (e) => { stop(); S.t = S.w0 + e.target.value * 60; renderTime(); });
  document.querySelectorAll('.spans button').forEach((b) => b.addEventListener('click', () => setSpan(+b.dataset.span)));
  $('#rename').addEventListener('click', () => {
    $('#nameform').hidden = false; $('#rename').hidden = true;
    const i = $('#nameinput'); i.value = nameOf(S.sel); i.focus(); i.select();
  });
  $('#fav').addEventListener('click', () => {
    const id = subId(S.sel);
    store.set('fav', store.get('fav') === id ? null : id);
    $('#fav').setAttribute('aria-pressed', String(isFav(S.sel)));
    renderRoster();
  });
  $('#nameform').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#nameinput').value.trim();
    store.set('name:' + S.sel.key, v && v !== S.sel.defName ? v : null);
    renderDetail(); renderRoster();
    if (here) here.setTooltipContent(nameOf(S.sel));
  });

  /* ---------------- first-visit walk-through (its wording lives in assets/words.json) ---------------- */
  function startTour() {
    const tw = words('tour');
    if (!tw || (store.get('tour') && !PREVIEW)) return;
    const first = S.subjects.live.find((s) => s.pts.length);
    const home = () => { if (S.mode !== 'live') setMode('live'); else if (S.sel) showGlobe(); };
    const prep = {
      modes: () => { home(); return '.modes'; },
      list: () => { home(); return '#roster .animal'; },
      play: () => { home(); select(first, true); return '#deck'; },
      ahead: () => { setMode('past'); return '#aheadrow'; },
    };
    const steps = (tw.steps || []).filter((st) => prep[st.at] && (st.at !== 'play' || first) && (st.at !== 'ahead' || S.subjects.past.length));
    if (!steps.length) return;
    touring = true;
    const box = document.createElement('div'); box.id = 'tour';
    box.innerHTML = '<div class="ring"></div><div class="say" role="dialog"><p></p><div><span></span><button type="button"></button></div></div>';
    document.body.appendChild(box);
    const ring = box.querySelector('.ring'), say = box.querySelector('.say'), btn = say.querySelector('button');
    let i = 0, target = null;
    const place = () => {
      if (!target) return;
      const r = target.getBoundingClientRect(), pad = 6, vh = window.innerHeight, h = say.offsetHeight;
      ring.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + 2 * pad}px;height:${r.height + 2 * pad}px`;
      const below = r.bottom + pad + 14, above = r.top - pad - 14 - h;
      say.style.top = (below + h <= vh - 8 ? below : above >= 8 ? above : Math.max(8, vh - h - 12)) + 'px';
    };
    const show = () => {
      const st = steps[i];
      target = document.querySelector(prep[st.at]());
      say.querySelector('p').textContent = st.text;
      say.querySelector('span').textContent = `${i + 1} / ${steps.length}`;
      btn.textContent = i === steps.length - 1 ? tw.done : tw.next;
      if (target) target.scrollIntoView({ block: 'center' });
      place(); setTimeout(place, 80); setTimeout(place, 450);
    };
    const end = () => {
      touring = false; store.set('tour', '1');
      window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
      box.remove();
      setMode('live'); window.scrollTo(0, 0);
    };
    btn.addEventListener('click', () => { if (++i >= steps.length) end(); else show(); });
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    show();
  }

  /* opened from the home screen there is no reload button: come back after a while and the page fetches fresh data */
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); saveSeen(); }
    else if (hiddenAt && Date.now() - hiddenAt > 30 * 60000) location.reload();
  });

  /* ---------------- start ---------------- */
  async function start() {
    initGlobe();
    try {
      M = await getJSON('data/manifest.json');
      const [liveTracks, pastFiles, places, seas, about, wording] = await Promise.all([
        Promise.all(M.live.map((e) => getJSON(`data/tracks/${e.track}.json`).catch(() => ({ id: e.track, pts: [] })))),
        Promise.all(M.past.map((p) => getJSON('data/' + p.file).catch(() => ({ segments: [] })))),
        getJSON('data/geo/places.json').catch(() => []),
        getJSON('data/geo/seas.json').catch(() => []),
        getJSON('assets/about.json').catch(() => ({})),
        getJSON('assets/words.json').catch(() => ({})),
      ]);
      PLACES = places; SEAS = seas; ABOUT = about || {}; WORDS = wording || {};
      S.subjects.live = M.live.map((e, i) => liveSubject(e, liveTracks[i]));
      S.pastFiles = pastFiles; buildPast();
      try { loadSeen(); } catch (e) { console.warn('last visit not read', e); BASE = null; }
      const sources = [...new Set([...S.subjects.live, ...S.subjects.past].map((s) => s.source))].join(', ');
      $('#credits').innerHTML = `Tracks: ${esc(sources)}. Imagery: Esri, NASA. Places: Natural Earth. Weather, sea temperature and elevation: Open-Meteo, NOAA. Water depth: NOAA NCEI. Water map: \u00a9 OpenStreetMap contributors.<br>Updated ${new Date(M.generated).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`;
      const saved = store.get('mode');
      /* her starred animal opens first; without one the globe does */
      const favId = store.get('fav'), fav = favId && [...S.subjects.live, ...S.subjects.past].find((s) => subId(s) === favId && s.pts.length);
      setMode(fav ? fav.kind : saved === 'past' && S.subjects.past.length ? 'past' : 'live');
      if (globe) drawGlobe('jump');
      if (fav) select(fav, true);
      try { startTour(); } catch (e) { console.warn('walk-through off', e); touring = false; const t = $('#tour'); if (t) t.remove(); }
    } catch (e) {
      console.error(e);
      const d = document.createElement('div'); d.id = 'fail'; d.textContent = 'The tracker could not load its data. Reload the page to try again.';
      $('#stage').appendChild(d);
    }
  }
  start();
})();
