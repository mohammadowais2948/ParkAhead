const P = window.PARK;
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, "0");
// Arrival time is any minute of the day; parking is judged at that minute.
const AMMAN = [31.955, 35.89];
// Quick picks across Amman (coordinates from OpenStreetMap). PSUT's two come from data.js.
const PLACES = [
  { id: "abdali", name: "Abdali Boulevard", lat: 31.96424, lng: 35.90665 },
  { id: "rainbow", name: "Rainbow Street", lat: 31.94955, lng: 35.93187 },
  { id: "wakalat", name: "Wakalat Street", lat: 31.95661, lng: 35.8608 },
  { id: "taj", name: "Taj Mall", lat: 31.94122, lng: 35.88805 },
  { id: "citymall", name: "City Mall", lat: 31.98052, lng: 35.83799 },
];
const DESTS = [...P.destinations, ...PLACES];
// Lucide line icons (ISC licence), inlined so the page works offline.
const svg = (d) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  good: svg('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
  mid: svg('<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>'),
  bad: svg('<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>'),
  off: svg('<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>'),
  alert: svg('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>'),
  nav: svg('<polygon points="3 11 22 2 13 21 11 13 3 11"/>'),
  minus: svg('<path d="M5 12h14"/>'),
  plus: svg('<path d="M5 12h14"/><path d="M12 5v14"/>'),
};
const LOOK = {
  good: { word: "Likely free", icon: ICON.good, color: "#15803d" },
  mid:  { word: "Maybe",       icon: ICON.mid,  color: "#b45309" },
  bad:  { word: "Likely full", icon: ICON.bad,  color: "#b91c1c" },
  off:  { word: "",            icon: ICON.off,  color: "#8b93a1" },
};
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// dest: chosen place { name, lat, lng } or null; area: OpenStreetMap data around it; origin: the driver's last known position.
const state = { top: [], dest: null, area: null, origin: null, day: new Date().getDay(), walk: 5, focus: null };
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
// Arrival time is minutes after midnight (0–1439).
const hhmm = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
const fmtTime = (m) => { const h = Math.floor(m / 60) % 24; return `${(h + 11) % 12 + 1}:${pad(m % 60)} ${h < 12 ? "a.m." : "p.m."}`; };
console.assert(hhmm(17 * 60 + 38) === "17:38" && fmtTime(17 * 60 + 38) === "5:38 p.m.", "time helpers");

function metres([a, b], [c, d]) {
  const r = Math.PI / 180, x = (d - b) * r * Math.cos(((a + c) / 2) * r), y = (c - a) * r;
  return 6371000 * Math.hypot(x, y);
}
// Walking speed: 70 m a minute (4.2 km/h), a little under flat-ground pace because of Amman's hills.
// Walks are measured along streets, footpaths and stairs (see walkNetwork); a straight line x 1.3 is only the fallback.
const WALK = 3; // footpaths and stairs (fetch_osm.street_class): used for walking routes only
const WALK_M_PER_MIN = 70, WALK_MAX_M = 10 * WALK_M_PER_MIN;
const walkMin = (m) => Math.max(1, Math.round(m / WALK_M_PER_MIN));
const walkTo = (pt, d) => walkMin(metres(pt, [d.lat, d.lng]) * 1.3);

// ---- traffic and busyness estimates (no live data: opening-hour patterns and Amman's rush hours) ----
// Jordan's weekend is Friday and Saturday.
const weekend = (day) => day === 5 || day === 6;
// How much slower than empty roads Amman's traffic usually is at this hour.
// shortcut: fixed rush-hour factors, not live traffic; replace with a traffic feed or our own logged trip times.
function rush(hour, day) {
  if (day === 5) return hour >= 11 && hour < 14 ? 1.2 : 1.05; // Friday: quiet except around Friday prayer
  if (weekend(day)) return hour >= 17 && hour < 22 ? 1.3 : 1.1;
  if (hour >= 7 && hour < 9.5) return 1.5;
  if (hour >= 14 && hour < 18) return 1.6;
  if (hour >= 18 && hour < 21) return 1.3;
  return 1.1;
}
// How busy one nearby place usually is at this hour (0 to 1; Friday prayer counts triple).
function activity(kind, hour, day) {
  const we = weekend(day);
  switch (kind) {
    case "shop": return hour >= 10 && hour < 23 ? (hour >= 17 ? 1 : 0.6) : 0;
    case "food": return hour >= 19 || hour < 1 ? 1 : hour >= 12 && hour < 15 ? 0.7 : hour >= 9 ? 0.4 : 0;
    case "office": return !we && hour >= 8 && hour < 16 ? 1 : 0;
    case "school": return !we && hour >= 7 && hour < 15 ? 1 : 0;
    case "health": return hour >= 8 && hour < 20 ? 0.8 : 0.2;
    case "worship": return day === 5 && hour >= 11.5 && hour < 13.5 ? 3 : 0.1;
    default: return hour >= 9 && hour < 22 ? 0.5 : 0.1;
  }
}
function busyness(area, hour, day) {
  const score = area.pois.reduce((t, p) => t + (p.close === false ? 0 : activity(p.k ?? p, hour, day)), 0);
  const cls = score < 15 ? "good" : score < 45 ? "mid" : "bad";
  return { score, cls, word: { good: "Probably easy", mid: "Hard", bad: "Very hard" }[cls] };
}
console.assert(busyness({ pois: Array(80).fill("shop") }, 19, 4).cls === "bad" && busyness({ pois: Array(80).fill("office") }, 19, 4).cls === "good", "busyness");

// ---- OpenStreetMap data around the destination (made by tools/fetch_osm.py) ----
const A = window.AMMAN || { lots: [], pois: [], kinds: [], cell: 0.01 };
const PARK = 0, CHECK = 1, NO = 2; // street classes from fetch_osm.street_class
const CELLS = new Map(); // street squares already downloaded this visit
async function cellRows(a, b) {
  const key = `${a}_${b}`;
  if (!CELLS.has(key)) CELLS.set(key, fetch(`streets/${key}.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []));
  return CELLS.get(key);
}
// Car parks within 900 m, busy places within 400 m, and every street with a point within 500 m.
// Cut a street line into stretches of about `target` metres (equal lengths, at least one), so each part of a long
// street gets its own colour, signs, spaces and chance. Returns [{ path, ends }] where ends lists the real street
// ends (junctions) inside that stretch, which need a clear corner.
const STRETCH_M = 50;
function splitPath(path, target = STRETCH_M) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + metres(path[i - 1], path[i]));
  const total = cum[cum.length - 1], n = Math.max(1, Math.round(total / target)), step = total / n;
  const at = (s) => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const f = cum[i] > cum[i - 1] ? (s - cum[i - 1]) / (cum[i] - cum[i - 1]) : 0, a = path[i - 1], b = path[i];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  return Array.from({ length: n }, (_, k) => {
    const s0 = k * step, s1 = (k + 1) * step;
    const pts = [at(s0), ...path.filter((_, i) => cum[i] > s0 && cum[i] < s1), at(s1)];
    return { path: pts, len: step, s0, s1, ends: [...(k === 0 ? [path[0]] : []), ...(k === n - 1 ? [path[path.length - 1]] : [])] };
  });
}
console.assert((() => {
  const parts = splitPath([[31.95, 35.9], [31.95, 35.90127]]); // ~120 m straight street
  return parts.length === 2 && Math.abs(parts[0].len - 60) < 1 && parts[0].ends.length === 1 && parts[1].ends.length === 1;
})(), "splitPath");

// Street names: OpenStreetMap's name, else a name TomTom's address lookup found (NAMES, by OSM way id), else the
// street described by the nearest named street it joins ("Side street off X"), so no street shows as unnamed.
const NAMES = new Map(), ASKED = new Set();
const norm = (n) => (n || "").toLowerCase().replace(/[^a-z\u0600-\u06ff]/g, ""); // "Khaleel Al-Saket St" = "Khaleel Al Saket St"
const streetName = (st) => st.name || NAMES.get(st.way) || st.alias;
function describeUnnamed(streets) {
  const named = streets.filter((st) => st.name);
  const byWay = new Map();
  for (const st of streets) if (!st.name) (byWay.get(st.way) || byWay.set(st.way, []).get(st.way)).push(st);
  for (const parts of byWay.values()) {
    const ends = parts.flatMap((st) => st.ends), probe = ends.length ? ends : [parts[0].mid];
    let best = null, dist = 80;
    for (const n of named) for (const p of probe) { const m = lineDist(p, n.path); if (m < dist) { dist = m; best = n; } }
    const alias = best ? `Side street off ${best.name}` : "Side street";
    for (const st of parts) st.alias = alias;
  }
}
// Ask TomTom's free address lookup for the real name of an unnamed street (once per street), then redraw.
async function lookUpName(st) {
  if (!TT || st.name || ASKED.has(st.way)) return;
  ASKED.add(st.way);
  try {
    const [la, ln] = st.mid;
    const r = await fetch(`https://api.tomtom.com/search/2/reverseGeocode/${la},${ln}.json?key=${TT}&radius=25&language=en-GB`);
    const name = r.ok && (await r.json()).addresses?.[0]?.address?.streetName;
    // TomTom snaps to the nearest road it knows, often the big street next to an alley. A name that already
    // belongs to a nearby mapped street is that street, not this one, so keep the "side street" description.
    const taken = state.area?.streets.some((x) => x.name && norm(x.name) === norm(name));
    if (name && !taken) { NAMES.set(st.way, name); render(); }
  } catch { /* keep the side-street description */ }
}

// Shortest walking distance in metres from the destination to every street corner (node) nearby, along streets,
// footpaths and stairs (Dijkstra). Ways share a node where they meet, so equal coordinates join them.
// Returns { dist: Map(nodeKey -> m), nodes: Map(nodeKey -> [lat, lng]) }.
const nodeKey = (p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
function walkNetwork(ways, d) {
  const adj = new Map(), nodes = new Map(), link = (a, b, w) => (adj.get(a) || adj.set(a, []).get(a)).push([b, w]);
  for (const w of ways) for (let i = 1; i < w.path.length; i++) {
    const a = nodeKey(w.path[i - 1]), b = nodeKey(w.path[i]), m = metres(w.path[i - 1], w.path[i]);
    nodes.set(a, w.path[i - 1]); nodes.set(b, w.path[i]); link(a, b, m); link(b, a, m);
  }
  // Step from the destination onto the nearest point of a street or footpath (the only straight-line part), then
  // along that line to its two corners. Jumping straight to any corner nearby would cut through buildings and fences.
  const D = [d.lat, d.lng], k = 111320, cs = Math.cos(d.lat * Math.PI / 180);
  // Start from the nearest point on the nearest street (and any other street within 30 m of that, e.g. at a corner),
  // like a router does. Footpaths are not starts: inside a campus or mall they often join no street.
  const snaps = [];
  for (const w of ways) {
    if (w.cls === WALK) continue;
    let snap = null;
    for (let i = 1; i < w.path.length; i++) {
      const a = w.path[i - 1], b = w.path[i];
      const ax = (a[1] - D[1]) * k * cs, ay = (a[0] - D[0]) * k, dx = (b[1] - a[1]) * k * cs, dy = (b[0] - a[0]) * k;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1))), off = Math.hypot(ax + t * dx, ay + t * dy);
      if (!snap || off < snap.off) snap = { off, a, b, t, len: Math.hypot(dx, dy) };
    }
    if (snap) snaps.push(snap);
  }
  snaps.sort((x, y) => x.off - y.off);
  const start = snaps.filter((x) => x.off <= snaps[0].off + 30).slice(0, 4)
    .flatMap((x) => [[nodeKey(x.a), x.off + x.t * x.len], [nodeKey(x.b), x.off + (1 - x.t) * x.len]]);
  // Binary min-heap of [metres, nodeKey]: thousands of corners within 1 km.
  const dist = new Map(), heap = [];
  const push = (x) => { heap.push(x); for (let i = heap.length - 1, p; i > 0 && heap[p = (i - 1) >> 1][0] > heap[i][0]; i = p) [heap[i], heap[p]] = [heap[p], heap[i]]; };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]]; i = m;
      }
    }
    return top;
  };
  for (const [key, m] of start) push([m, key]);
  while (heap.length) {
    const [m, key] = pop();
    if (dist.has(key) || m > WALK_MAX_M + 200) continue;
    dist.set(key, m);
    for (const [k2, w] of adj.get(key) || []) if (!dist.has(k2)) push([m + w, k2]);
  }
  return { dist, nodes };
}
console.assert((() => {
  // Destination at one end of an L-shaped street: the far end is 100 m + 100 m away on foot, not the 141 m diagonal.
  const L1 = [[31.95, 35.9], [31.9509, 35.9]], L2 = [[31.9509, 35.9], [31.9509, 35.90106]];
  const { dist } = walkNetwork([{ path: L1 }, { path: L2 }], { lat: 31.95, lng: 35.9 });
  return Math.abs(dist.get(nodeKey(L2[1])) - 200) < 3;
})(), "walkNetwork");

// The lettered streets get TomTom's real walking route (it knows campus walls and gates the map lacks), once each.
// The free key allows about 5 requests a second, so routes go one after another, and a refused one (429) is retried.
const ROUTES = new Map(), PENDING = new Set(); // "lat,lng|stretch id" -> metres walked
let ttQueue = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function routeWalk(st, d) {
  const key = `${d.lat},${d.lng}|${st.id}`;
  const apply = (m) => { st.walkM = m; st.walk = walkMin(m); st.routed = true; };
  if (ROUTES.has(key)) { if (!st.routed) apply(ROUTES.get(key)); return; }
  if (!TT || PENDING.has(key)) return;
  PENDING.add(key);
  ttQueue = ttQueue.then(async () => {
    try {
      if (state.dest !== d) return;
      for (let tries = 0; tries < 3; tries++) {
        const r = await fetch(`https://api.tomtom.com/routing/1/calculateRoute/${d.lat},${d.lng}:${st.at[0]},${st.at[1]}/json?key=${TT}&travelMode=pedestrian`).catch(() => null);
        await sleep(250);
        if (r?.status === 429) { await sleep(1000); continue; }
        const m = r?.ok && (await r.json()).routes?.[0]?.summary?.lengthInMeters;
        if (!m) { if (r?.ok) ROUTES.set(key, st.walkM); return; } // no walking route: keep the street-network estimate
        ROUTES.set(key, m);
        if (state.dest === d) { apply(m); render(); }
        return;
      }
    } finally { PENDING.delete(key); } // refused or left: asked again on a later render
  });
}

async function loadArea(d) {
  const signsP = signsNear(d).catch(() => null); // start the slow sign request now; null = Mapillary unreachable
  const near = (pt, m) => metres(pt, [d.lat, d.lng]) <= m, c = A.cell, keys = [];
  for (let a = Math.floor((d.lat - 0.009) / c); a <= Math.floor((d.lat + 0.009) / c); a++)
    for (let b = Math.floor((d.lng - 0.01) / c); b <= Math.floor((d.lng + 0.01) / c); b++) keys.push([a, b]);
  const seen = new Set(), ways = [];
  for (const rows of await Promise.all(keys.map(([a, b]) => cellRows(a, b)))) {
    for (const [id, cls, name, flat] of rows) {
      if (seen.has(id)) continue;
      seen.add(id);
      const path = [];
      for (let i = 0; i < flat.length; i += 2) path.push([flat[i], flat[i + 1]]);
      if (path.length >= 2 && path.some((p) => near(p, 1000))) ways.push({ id, cls, name, path });
    }
  }
  // Each stretch's walk: from the best-reached corner of its street, along the street to the stretch.
  const { dist, nodes } = walkNetwork(ways, d), streets = [];
  for (const w of ways) {
    if (w.cls === WALK) continue; // footpaths and stairs only carry walkers
    const cum = [0];
    for (let i = 1; i < w.path.length; i++) cum.push(cum[i - 1] + metres(w.path[i - 1], w.path[i]));
    const reach = w.path.map((p, i) => [dist.get(nodeKey(p)), cum[i], p]).filter(([m]) => m !== undefined);
    if (!reach.length) continue;
    splitPath(w.path).forEach((part, k) => {
      let best = Infinity, at = part.path[0];
      for (const [m, s, p] of reach) {
        const off = Math.max(0, part.s0 - s, s - part.s1), total = m + off;
        if (total < best) { best = total; at = s < part.s0 ? part.path[0] : s > part.s1 ? part.path[part.path.length - 1] : p; }
      }
      if (best > WALK_MAX_M) return;
      const mid = part.path[Math.floor(part.path.length / 2)];
      streets.push({ id: `${w.id}-${k}`, way: w.id, cls: w.cls, name: w.name, path: part.path, len: part.len, ends: part.ends,
        at, walkM: Math.round(best), walk: walkMin(best), mid });
    });
  }
  // Car parks: walk to the nearest reached street corner within 80 m, else the straight-line fallback.
  const lotWalk = (p) => {
    let best = Infinity;
    for (const [k, m] of dist) { const x = metres(nodes.get(k), p); if (x <= 80 && m + x < best) best = m + x; }
    return best < Infinity ? walkMin(best) : walkTo(p, d);
  };
  describeUnnamed(streets);
  return {
    signs: undefined, signsP, lots: A.lots.filter(([la, ln]) => near([la, ln], 900))
      .map(([la, ln, name, fee, cap]) => ({ name: name || "Car park", lat: la, lng: ln, fee, cap, walk: lotWalk([la, ln]) }))
      .sort((a, b) => a.walk - b.walk),
    pois: A.pois.filter(([la, ln]) => near([la, ln], 900)).map(([la, ln, k]) => ({ at: [la, ln], k: A.kinds[k], close: near([la, ln], 400) })),
    streets,
  };
}
// Traffic signs that AI found in street-level photos (Mapillary, free token in key.js), within the area around d.
// Returns [{ at: [lat, lng], kind: "no" | "yes", value }]. Values look like "regulatory--no-parking--g2".
const MLY = window.MAPILLARY_TOKEN || "";
const SIGNS = new Map();
function signsNear(d) {
  const key = `${d.lat},${d.lng}`;
  if (!SIGNS.has(key)) SIGNS.set(key, fetchSigns(d).catch((e) => { SIGNS.delete(key); throw e; }));
  return SIGNS.get(key);
}
async function fetchSigns(d) {
  if (!MLY) return [];
  const box = [d.lng - 0.009, d.lat - 0.008, d.lng + 0.009, d.lat + 0.008].map((x) => x.toFixed(5)).join(",");
  const r = await fetch(`https://graph.mapillary.com/map_features?access_token=${encodeURIComponent(MLY)}&fields=id,object_value,geometry&bbox=${box}&limit=2000`);
  if (!r.ok) throw new Error("mapillary " + r.status);
  return ((await r.json()).data || []).flatMap((f) => {
    const v = f.object_value || "";
    const kind = /no-parking|no-stopping|no-standing/.test(v) ? "no" : /^(regulatory|information)--parking/.test(v) ? "yes" : null;
    const [ln, la] = f.geometry?.coordinates || [];
    return kind && la ? [{ at: [la, ln], kind, value: v }] : [];
  });
}
// Distance in metres from point p to the line of a street (not just its stored corner points, which can be far apart).
function lineDist(p, path) {
  const k = 111320, c = Math.cos(p[0] * Math.PI / 180);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const ax = (path[i - 1][1] - p[1]) * k * c, ay = (path[i - 1][0] - p[0]) * k;
    const dx = (path[i][1] - p[1]) * k * c - ax, dy = (path[i][0] - p[0]) * k - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return path.length === 1 ? metres(p, path[0]) : best;
}
// A parking sign makes the nearest street line within 20 m parkable. A no-parking sign is applied safely: every street
// line within 20 m of it (at a corner we can't tell which street it is for), plus that street's stretches within 60 m
// on either side. The rest of a long street keeps its own rule. Parking signs go first so no-parking wins.
const SIGN_M = 20, SIGN_REACH_M = 60;
function applySigns(streets, signs) {
  for (const sg of [...signs].sort((a, b) => (a.kind === "no") - (b.kind === "no"))) {
    const near = streets.map((st) => [st, lineDist(sg.at, st.path)]).filter(([, m]) => m <= SIGN_M).sort((x, y) => x[1] - y[1]);
    if (!near.length) continue;
    let covered = [near[0][0]];
    if (sg.kind === "no") {
      const same = (st) => st.name || st.way, hits = near.map(([st]) => st), keys = new Set(hits.map(same));
      covered = streets.filter((st) => hits.includes(st) || (keys.has(same(st)) && lineDist(sg.at, st.path) <= SIGN_REACH_M));
    }
    for (const st of covered) { st.cls = sg.kind === "no" ? NO : PARK; st.sign = sg.kind; }
  }
}
console.assert((() => {
  // Sign 2 m off a 100 m straight piece (far from both corner points), plus a second piece of the same street.
  const a = { name: "X", cls: PARK, path: [[31.95, 35.9], [31.95, 35.90106]] }, b = { name: "X", cls: PARK, path: [[31.95, 35.90106], [31.95, 35.9021]] };
  const other = { name: "Y", cls: PARK, path: [[31.96, 35.9], [31.96, 35.901]] };
  const cross = { name: "Z", cls: PARK, path: [[31.95015, 35.90053], [31.951, 35.90053]] }; // starts 15 m from the sign
  applySigns([a, b, other, cross], [{ at: [31.95002, 35.90053], kind: "no" }]);
  return a.cls === NO && b.cls === NO && cross.cls === NO && other.cls === PARK;
})(), "applySigns");

// Share of a stretch's kerb spaces that are free at this hour: 25% when quiet, down to 1% with many busy places within 100 m.
// shortcut: a rule of thumb from road type and nearby opening hours, not counts; replace with logged counts per street.
function freeShare(st, area, hour, day) {
  if (st.cls === NO) return 0;
  const local = area.pois.reduce((t, p) => t + (metres(p.at, st.mid) <= 100 ? activity(p.k, hour, day) : 0), 0);
  const f = Math.min(0.25, Math.max(0.01, 0.25 - local / 40 - busyness(area, hour, day).score / 500));
  return st.cls === CHECK ? f * 0.6 : f;
}
// Chance that at least one of n spaces is free when each is free with share f.
const anyFree = (f, n) => (n > 0 ? 1 - (1 - f) ** n : 0);
console.assert(Math.abs(anyFree(0.01, 50) - 0.395) < 0.01 && anyFree(0.2, 0) === 0, "anyFree");
// How many cars fit along a stretch: its length, minus a clear corner where it meets a junction, 6 m per parallel
// space (5 m average car + 1 m to get in and out), on both sides of a normal street and one side of a busy road or alley.
// KERB_SHARE: driveways and building entrances (not on the map) take about a quarter of an Amman kerb.
const CAR_M = 6, CORNER_M = 6, KERB_SHARE = 0.75;
function capacity(st) {
  const sides = st.cls === NO ? 0 : st.cls === CHECK ? 1 : 2;
  const corners = (st.ends || [st.path[0], st.path[st.path.length - 1]]).length; // junctions only, not stretch cuts
  return Math.max(0, Math.floor(((st.len ?? metres(st.path[0], st.path[st.path.length - 1])) * KERB_SHARE - corners * CORNER_M) / CAR_M)) * sides;
}
console.assert(capacity({ cls: PARK, path: [[31.95, 35.9], [31.95, 35.90065]] }) === 2 * 5 // 61 m: (61 x 0.75 - 12) / 6 = 5 a side
  && capacity({ cls: PARK, path: [[31.95, 35.9], [31.95, 35.90065]], ends: [] }) === 2 * 7 // mid-street stretch: no corners
  && capacity({ cls: NO, path: [[31.95, 35.9], [31.95, 35.91]] }) === 0, "capacity");
const chanceCls = (p) => (p === null ? "off" : p >= 0.6 ? "good" : p >= 0.3 ? "mid" : "bad");


// ---- map ----
const map = L.map("map", { zoomControl: false, preferCanvas: true }); // canvas: hundreds of street lines stay fast
L.control.zoom({ position: "topright" }).addTo(map);
map.attributionControl.setPrefix(false);
// OSM blocks tile requests without a Referer, which is what a page opened as a file sends. Served over http(s) it works.
if (location.protocol === "file:") {
  $("mapnote").hidden = false;
} else {
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
}
// Live traffic from TomTom (free developer key in key.js). Without a key the site falls back to rush-hour estimates.
const TT = window.TOMTOM_KEY || "";
if (TT) {
  const url = () => `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${TT}&tileSize=256&t=${Date.now()}`;
  const traffic = L.tileLayer(url(), { maxZoom: 22, opacity: .8, attribution: "Live traffic © TomTom" }).addTo(map);
  setInterval(() => traffic.setUrl(url()), 120000); // TomTom updates flow about every 2 minutes
  $("trafficKey").hidden = false;
}
const showAmman = () => map.setView(AMMAN, 12);
const showDest = () => state.dest ? map.setView([state.dest.lat, state.dest.lng], 16) : showAmman();
const MapBtn = L.Control.extend({ onAdd() {
  const b = L.DomUtil.create("button", "map-btn");
  b.type = "button"; b.textContent = "All of Amman";
  L.DomEvent.on(b, "click", (e) => { L.DomEvent.stop(e); state.focus = null; showAmman(); render(); });
  return b;
} });
new MapBtn({ position: "bottomleft" }).addTo(map);
const layer = L.layerGroup().addTo(map);

function focusStretch(st) {
  state.focus = st.id; map.fitBounds(L.latLngBounds(st.path), { padding: [70, 70], maxZoom: 18 }); render();
  if (innerWidth < 900) $("map").scrollIntoView({ behavior: "smooth", block: "center" });
}
function focusPt(la, ln) {
  map.setView([la, ln], 18);
  if (innerWidth < 900) $("map").scrollIntoView({ behavior: "smooth", block: "center" });
}

const JAM = ["#f5a623", "#f5a623", "#e8590c", "#b91c1c", "#b91c1c"]; // by TomTom magnitudeOfDelay 0–4
const LETTERS = "ABCDEFGH"; // the top streets around a destination get a letter on the map, the cards and the list
function drawMap(dest, lots) {
  layer.clearLayers();
  const r = state.route;
  if (r) {
    L.polyline(r.points, { color: "#fff", weight: 10, opacity: 1, interactive: false }).addTo(layer);
    L.polyline(r.points, { color: "#2155e6", weight: 6, opacity: .9 }).bindTooltip(`Your route: ${Math.round(r.sec / 60)} min`).addTo(layer);
    for (const j of r.jams) {
      L.polyline(j.path, { color: JAM[j.mag] || JAM[1], weight: 6, opacity: 1 }).bindTooltip(`Slow traffic: +${Math.max(1, Math.round(j.delay / 60))} min`).addTo(layer);
    }
    L.marker(state.origin, { icon: L.divIcon({ className: "you", html: "<span>You</span>", iconSize: null }), keyboard: false, zIndexOffset: 2000 }).addTo(layer);
  }
  for (const st of state.streetsNow || []) {
    const top = state.top.includes(st), on = state.focus === st.id;
    L.polyline(st.path, { color: LOOK[st.c].color, weight: on ? 10 : top ? 7 : st.cls === NO ? 3 : 4, opacity: st.cls === NO ? .55 : .9,
      dashArray: st.cls === NO ? "2 6" : st.cls === CHECK ? "7 6" : null, lineCap: "round" })
      .bindTooltip(() => `${streetName(st)}, this ${Math.round(st.len)} m stretch${st.sign ? " (from a street sign)" : ""}: ${st.cls === NO ? "no parking" : `about ${st.cap} spaces, ${st.free || "under 1"} likely free, ${st.walk} min walk${st.cls === CHECK ? " (limited parking)" : ""}`}`)
      .on("click", () => { lookUpName(st); focusStretch(st); }).addTo(layer);
  }
  state.top.forEach((st, i) => {
    const tag = $("rank").checked && i < 2 ? `<em>${i ? "Backup" : "Best"}</em>` : "";
    L.marker(st.at, { icon: L.divIcon({ className: `pin ${st.c}${i === 0 ? " is-best" : ""}`, html: `${LOOK[st.c].icon}<b>${LETTERS[i]}</b>${tag}`, iconSize: null }),
      title: `${LETTERS[i]}: ${streetName(st)}`, keyboard: false, zIndexOffset: 1000 - i }).on("click", () => focusStretch(st)).addTo(layer);
  });
  for (const sg of state.area?.signs || []) {
    L.marker(sg.at, { icon: L.divIcon({ className: `sign ${sg.kind}`, html: sg.kind === "no" ? "" : "P", iconSize: null }),
      title: sg.kind === "no" ? "No-parking sign (seen in street photos)" : "Parking sign (seen in street photos)", keyboard: false }).addTo(layer);
  }
  const best = lots[0];
  for (const l of state.area?.lots || []) {
    L.marker([l.lat, l.lng], { icon: L.divIcon({ className: `lot${l === best ? " is-best" : ""}`, html: "P", iconSize: null }),
      title: `${l.name}${l.fee === "yes" ? " (paid)" : l.fee === "no" ? " (free)" : ""}`, keyboard: false }).addTo(layer);
  }
  if (dest) L.marker([dest.lat, dest.lng], { icon: L.divIcon({ className: "dest", html: `<span>${dest.name}</span>`, iconSize: null }), keyboard: false, zIndexOffset: 2000 }).addTo(layer);
}

// ---- panels ----
const gmaps = (la, ln) => `https://www.google.com/maps/dir/?api=1&destination=${la},${ln}&travelmode=driving`;
const meter = (a) => `<span class="meter ${a.cls}" aria-hidden="true"><i style="width:${Math.round((a.p || 0) * 100)}%"></i></span>`;

function streetCard(st, label, main) {
  const name = streetName(st), letter = LETTERS[state.top.indexOf(st)];
  return `<article class="card pick ${main ? "main" : "alt"}">
    <p class="kicker">${label}</p>
    <h3><span class="tag ${st.c}">${letter}</span><span>${name}<small>The ${Math.round(st.len)} m stretch marked ${letter} on the map.
      ${st.sign === "yes" ? "Parking sign here." : st.cls === CHECK ? "Busy or narrow, parking is limited." : "No no-parking sign found here."}</small></span></h3>
    <div class="facts">
      <div><span class="pill ${st.c}">${LOOK[st.c].icon}${LOOK[st.c].word}</span>${meter({ cls: st.c, p: st.p })}<small>Room for about ${st.cap} cars on this stretch, about ${st.free || "under 1"} likely free. ${Math.round(st.p * 100)}% chance you find a space here.</small></div>
      <div class="walk"><b>${st.walk}</b><small>min walk</small></div>
    </div>
    <div class="actions"><a class="btn" href="${gmaps(...st.at)}" target="_blank" rel="noopener">${ICON.nav}Open in Google Maps</a>
      <button class="btn ghost" data-st="${st.id}">Show on map</button></div></article>`;
}
function lotCard(l, label, main) {
  const fee = l.fee === "yes" ? "Paid" : l.fee === "no" ? "Free" : "Fee unknown";
  return `<article class="card pick ${main ? "main" : "alt"}">
    <p class="kicker">${label}</p>
    <h3><span class="tag lot">P</span><span>${l.name}<small>${fee}${l.cap ? ` · ${l.cap} spaces` : ""}</small></span></h3>
    <div class="facts"><div><small>Car park from OpenStreetMap. Opening hours not checked.</small></div>
      <div class="walk"><b>${l.walk}</b><small>min walk</small></div></div>
    <div class="actions"><a class="btn" href="${gmaps(l.lat, l.lng)}" target="_blank" rel="noopener">${ICON.nav}Open in Google Maps</a>
      <button class="btn ghost" data-pt="${l.lat},${l.lng}">Show on map</button></div></article>`;
}
// Traffic on the driver's own route: "Traffic on your route: +6 min". Shown once a route has been worked out.
function routeLine() {
  const r = state.route;
  if (!r) return "";
  const delay = Math.round((r.sec - r.free) / 60), cls = delay < 2 ? "good" : delay < 8 ? "mid" : "bad";
  const word = delay < 2 ? "Clear route" : `+${delay} min of traffic`;
  return `<p class="flow"><span class="pill ${cls}">${ICON[cls]}${word}</span> on your ${Math.round(r.sec / 60)} min drive here.
    ${r.live ? `Live from TomTom, ${r.jams.length} slow stretch${r.jams.length === 1 ? "" : "es"} on the map. Updates every 2 minutes.` : "Usual traffic for this hour, not live."}</p>`;
}
function signLine() {
  const sg = state.area.signs;
  if (!MLY) return `<p class="note">Parking rules come from the road type. Add a Mapillary token to read real signs.</p>`;
  if (sg === undefined) return `<p class="note">Reading street signs from street photos…</p>`;
  if (sg === null) return `<p class="note">Couldn't reach the street-sign service, so rules come from the road type for now.</p>`;
  const no = sg.filter((x) => x.kind === "no").length, yes = sg.length - no;
  return `<p class="flow">${ICON.alert}${no} no-parking and ${yes} parking sign${yes === 1 ? "" : "s"} found in street photos around here and applied to the streets.
    Streets without a sign follow the road type.</p>`;
}
function busyCard(dest, hour) {
  if (!A.lots.length) return `<article class="card pick none"><p class="kicker">${dest.name}</p><h3>Amman map data missing</h3><p class="sub">Run tools/fetch_osm.py to make site/amman.js.</p></article>`;
  if (!state.area) return `<article class="card pick none"><p class="kicker">${dest.name}</p><h3>Loading the streets around here…</h3></article>`;
  const b = busyness(state.area, hour, state.day), open = state.area.pois.filter((p) => p.close && activity(p.k, hour, state.day) > 0.3).length;
  const prayer = state.day === 5 && hour >= 11.5 && hour < 13.5 && state.area.pois.some((p) => p.close && p.k === "worship");
  return `<article class="card pick busy">
    <p class="kicker">Street parking near <b>${dest.name}</b>, ${DAYS[state.day]} ${fmtTime(state.t)}</p>
    <h3><span class="pill ${b.cls}">${ICON[b.cls]}${b.word}</span></h3>
    <p class="sub">${open} shops, offices and other places nearby are usually busy at this time.${prayer ? " Friday prayer at a nearby mosque fills the streets." : ""}
      ${state.streetsNow.some((x) => x.cls === NO) ? "Grey dotted streets are no-parking: main roads, roundabouts, bridges and streets with a no-parking sign." : ""}</p>
    ${routeLine()}
    ${signLine()}
    <p class="note">Chances come from opening-hour patterns, not live counts.</p></article>`;
}

function render() {
  const m = state.t, hour = m / 60, dest = state.dest, limit = state.walk;
  if ($("time").value !== hhmm(m)) $("time").value = hhmm(m);
  $("walkOut").textContent = `${limit} min`;
  for (const b of document.querySelectorAll("#dest button")) b.setAttribute("aria-pressed", dest?.id === b.dataset.v);

  const lots = (state.area?.lots || []).filter((l) => l.walk <= limit);
  // Only stretches you can walk from within your limit count (walking routes, not straight lines).
  state.streetsNow = (state.area?.streets || []).map((st) => {
    const cap = dest && st.walk <= limit ? capacity(st) : 0; // after signs, so a no-parking sign means 0 spaces
    const f = freeShare(st, state.area, hour, state.day), p = st.cls === NO ? null : anyFree(f, cap);
    return Object.assign(st, { p, c: chanceCls(p), cap, free: Math.round(cap * f) });
  });
  // Top parkable streets within the walk, the best stretch of each: chance first, each walking minute costs 3 points,
  // each likely-free space adds 1 (up to 10). They get letters A, B, C… on the map, cards and list.
  const names = new Set(), rank = (st) => st.p - 0.03 * st.walk + 0.01 * Math.min(st.free, 10);
  state.top = state.streetsNow.filter((st) => st.cls !== NO && st.walk <= limit && st.cap > 0)
    .sort((a, b) => rank(b) - rank(a))
    .filter((st) => { const k = norm(streetName(st)) || st.way; if (names.has(k)) return false; names.add(k); return true; }).slice(0, LETTERS.length);
  state.bestStreets = state.top.slice(0, 2);
  for (const st of state.top) { lookUpName(st); routeWalk(st, dest); } // real names for lettered streets that OpenStreetMap leaves unnamed
  if (!dest) {
    $("picks").innerHTML = `<article class="card pick none"><h3>Where are you going?</h3><p class="sub">Pick a place above or search anywhere in Amman.</p></article>`;
  } else if (!$("rank").checked) {
    $("picks").innerHTML = busyCard(dest, hour) + `<article class="card pick none"><h3>Suggestions are off</h3><p class="sub">Choose from the map</p></article>`;
  } else {
    // The best two streets, then the nearest car park.
    const streetPicks = state.bestStreets.map((st, n) => streetCard(st, n ? "If it is full" : `Best street to try at <b>${fmtTime(m)}</b>`, !n));
    const cards = [...streetPicks, ...lots.slice(0, 1).map((l) => lotCard(l, streetPicks.length ? "Or a car park" : "Nearest car park", !streetPicks.length))];
    $("picks").innerHTML = busyCard(dest, hour) + (cards.join("") || (state.area
      ? `<article class="card pick none"><h3>Nothing parkable within ${limit} min</h3><p class="sub">Allow a longer walk.</p></article>` : ""));
  }

  // The lettered list under the map: every top street, same letters as the pins.
  $("streetsH").textContent = dest ? `Streets near ${dest.name}` : "";
  $("streetsH").hidden = $("rows").hidden = !state.top.length;
  $("rows").innerHTML = state.top.map((st, i) => `<li><button class="row ${state.focus === st.id ? "on" : ""}" data-st="${st.id}">
    <span class="tag ${st.c}">${LETTERS[i]}</span>
    <span class="rtxt"><b>${streetName(st)}</b> <small>· ${Math.round(st.len)} m stretch, about ${st.cap} spaces</small>
      <span class="st ${st.c}">${LOOK[st.c].icon}${LOOK[st.c].word}${st.cls === CHECK ? " · limited parking" : ""}</span></span>
    <span class="rnum"><b>${Math.round(st.p * 100)}%</b><small>${st.walk} min walk</small></span></button></li>`).join("");
  drawMap(dest, lots);
  syncGoogle();
}

// ---- setup ----
$("area").textContent = "Parking across Amman";
$("minus").innerHTML = ICON.minus; $("plus").innerHTML = ICON.plus;
{ const now = new Date(); state.t = now.getHours() * 60 + now.getMinutes(); }
$("dest").innerHTML = DESTS.map((d) => `<button type="button" data-v="${d.id}">${d.name}</button>`).join("");
$("meta").textContent = "Streets, car parks and nearby places © OpenStreetMap contributors. Signs from Mapillary street photos." +
  (TT ? " Live traffic and drive times © TomTom." : " Drive times are estimates with typical rush hours.");
$("report").innerHTML = P.config.report_url
  ? `Something changed on the street? <a href="${P.config.report_url}">Report it</a>.`
  : "Something changed on the street? Tell the ParkAhead team.";

const note = (id, text, warn) => { const n = $(id); n.hidden = !text; n.textContent = text || ""; n.classList.toggle("warn", !!warn); };
const fmtClock = (d) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

// Driving route from [lat, lng] to a destination: { sec, free, live, points, jams }.
// TomTom gives live-traffic time and the jammed stretches; without a key, OSRM's free router gives the empty-road
// route and we add Amman's usual rush-hour slowdown.
async function driveRoute([la, ln], d, now) {
  if (TT) {
    const r = await fetch(`https://api.tomtom.com/routing/1/calculateRoute/${la},${ln}:${d.lat},${d.lng}/json?key=${TT}&traffic=true&travelMode=car&computeTravelTimeFor=all&sectionType=traffic`);
    const route = r.ok && (await r.json()).routes?.[0];
    if (route) {
      const points = route.legs.flatMap((l) => l.points.map((p) => [p.latitude, p.longitude]));
      const jams = (route.sections || []).filter((x) => x.sectionType === "TRAFFIC")
        .map((x) => ({ path: points.slice(x.startPointIndex, x.endPointIndex + 1), mag: x.magnitudeOfDelay || 1, delay: x.delayInSeconds || 0 }));
      const sum = route.summary;
      return { sec: sum.travelTimeInSeconds, free: sum.noTrafficTravelTimeInSeconds ?? sum.travelTimeInSeconds, live: true, points, jams };
    }
  }
  const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${ln},${la};${d.lng},${d.lat}?overview=full&geometries=geojson`);
  const route = r.ok && (await r.json()).routes?.[0];
  if (!route) throw new Error("no route");
  return { sec: route.duration * rush(now.getHours() + now.getMinutes() / 60, now.getDay()), free: route.duration, live: false,
    points: route.geometry.coordinates.map(([x, y]) => [y, x]), jams: [] };
}

// First match for a typed place in Jordan, biased to Amman: { name, label, lat, lng } or null.
// Nominatim's rules allow searching on submit, not on every keystroke.
async function findPlace(q) {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=jo&viewbox=35.75,32.10,36.05,31.85&q=${encodeURIComponent(q)}`);
  if (!r.ok) throw new Error("nominatim " + r.status);
  const h = (await r.json())[0];
  return h && { name: h.name || q, label: h.display_name.split(",").slice(0, 3).join(","), lat: +h.lat, lng: +h.lon };
}

// Route from where you are, then jump the forecast to that arrival. fit: zoom the map to the whole route.
async function updateEta(fit = true) {
  if (fit) note("etaNote", "Working out your driving time…");
  try {
    const now = new Date(), d = state.dest, route = await driveRoute(state.origin, d, now), { sec, free, live } = route;
    if (state.dest !== d) return;
    state.route = route;
    if (fit) map.fitBounds(L.latLngBounds(route.points), { padding: [40, 40] });
    const drive = Math.max(1, Math.round(sec / 60)), arrive = new Date(now.getTime() + sec * 1000);
    state.day = arrive.getDay(); state.t = arrive.getHours() * 60 + arrive.getMinutes(); render();
    note("etaNote", `About ${drive} min drive ${live ? "in live traffic" : "in usual traffic for now"} (${Math.max(1, Math.round(free / 60))} min on empty roads), so you arrive at ${fmtClock(arrive)}.`);
  } catch {
    if (fit) note("etaNote", "Could not get a driving time right now. Set your arrival time below.", true);
  }
}

async function setDest(d) {
  state.dest = d; state.area = null; state.focus = null; state.route = null;
  showDest(); render();
  if (state.origin) updateEta();
  const area = await loadArea(d);
  if (state.dest !== d) return;
  state.area = area; render(); // streets show now, by road type; Mapillary signs take several seconds
  const sg = await area.signsP;
  area.signs = sg; applySigns(area.streets, sg || []);
  if (state.area === area) render();
}
// Keep the route, its traffic and the arrival time current while a trip is set (TomTom refreshes about every 2 minutes).
setInterval(() => { if (state.origin && state.dest) updateEta(false); }, 120000);

$("eta").innerHTML = `${ICON.nav}Arrival time from my location`;
$("eta").addEventListener("click", () => {
  if (!state.dest) return note("etaNote", "Pick where you are going first.", true);
  if (!navigator.geolocation) return note("etaNote", "This browser cannot share your location. Set your arrival time below.", true);
  note("etaNote", "Finding your location…");
  navigator.geolocation.getCurrentPosition(
    (p) => { state.origin = [p.coords.latitude, p.coords.longitude]; updateEta(); },
    () => note("etaNote", "Location is blocked. Allow it in the browser, or set your arrival time below.", true),
    { enableHighAccuracy: true, timeout: 15000 });
});

$("search").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("q").value.trim();
  if (!q) return;
  note("destNote", "Searching…");
  try {
    const hit = await findPlace(q);
    if (!hit) return note("destNote", `No place found for “${q}”. Try another name.`, true);
    note("destNote", `Going to ${hit.label}`);
    setDest({ id: "search", name: hit.name, lat: hit.lat, lng: hit.lng });
  } catch {
    note("destNote", "Search is not reachable right now. Check your internet.", true);
  }
});

$("dest").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  $("q").value = ""; note("destNote");
  setDest(DESTS.find((d) => d.id === b.dataset.v));
});
$("walk").addEventListener("input", () => { state.walk = +$("walk").value; render(); });
// Step 5 minutes; crossing midnight moves the day too (it drives weekend and Friday-prayer rules).
function stepTime(d) {
  const t = state.t + d;
  state.day = (state.day + Math.floor(t / 1440) + 7) % 7; state.t = (t + 1440) % 1440; render();
}
$("minus").addEventListener("click", () => stepTime(-5));
$("plus").addEventListener("click", () => stepTime(5));
// An empty value means the picker is half-typed; keep the last full time until it is complete.
$("time").addEventListener("input", () => { const v = $("time").value; if (v) { state.t = mins(v); render(); } });
$("rank").addEventListener("change", render);
document.addEventListener("click", (e) => {
  const st = e.target.closest("[data-st]"), p = e.target.closest("[data-pt]");
  if (st) { const x = state.streetsNow.find((y) => y.id === st.dataset.st); if (x) focusStretch(x); }
  if (p) focusPt(...p.dataset.pt.split(",").map(Number));
});
// Second view: Google's own embedded map (the free, keyless embed Google offers under Share > Embed a map), centred on the destination.
let view = "park";
function syncGoogle() {
  if (view !== "google") return;
  const d = state.dest, src = d ? `https://maps.google.com/maps?q=${d.lat},${d.lng}&z=16&output=embed`
    : `https://maps.google.com/maps?ll=${AMMAN[0]},${AMMAN[1]}&z=12&output=embed`;
  if ($("gmap").src !== src) $("gmap").src = src;
}
document.querySelector(".views").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  view = b.dataset.view;
  for (const x of document.querySelectorAll(".views button")) x.setAttribute("aria-pressed", x === b);
  $("map").hidden = document.querySelector(".legend").hidden = view === "google";
  $("gmap").hidden = view !== "google";
  if (view === "park") map.invalidateSize(); else syncGoogle();
});
showAmman();
render();
