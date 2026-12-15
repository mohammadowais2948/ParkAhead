const P = window.PARK;
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, "0");
// Every 15 minutes from 6 a.m. to 11:45 p.m. The PSUT street forecast only has 4–7 p.m.; other times show "No data yet" there.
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
const state = { dest: null, area: null, origin: null, day: new Date().getDay(), walk: 5, focus: null };
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
// Arrival time is minutes after midnight (0–1439). The PSUT forecast is stored per 15 minutes, so look up the nearest.
const hhmm = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
const fmtTime = (m) => { const h = Math.floor(m / 60) % 24; return `${(h + 11) % 12 + 1}:${pad(m % 60)} ${h < 12 ? "a.m." : "p.m."}`; };
const slotKey = (m) => hhmm((Math.round(m / 15) * 15) % 1440);
console.assert(slotKey(17 * 60 + 38) === "17:45" && slotKey(23 * 60 + 55) === "00:00" && fmtTime(17 * 60 + 38) === "5:38 p.m.", "time helpers");

function metres([a, b], [c, d]) {
  const r = Math.PI / 180, x = (d - b) * r * Math.cos(((a + c) / 2) * r), y = (c - a) * r;
  return 6371000 * Math.hypot(x, y);
}
// shortcut: straight line x 1.3 for street detours; replace with walked times from the audit.
const walkTo = (pt, d) => Math.max(1, Math.round(metres(pt, [d.lat, d.lng]) * 1.3 / P.config.walk_m_per_min));
const walkMin = (s, d) => Math.min(...s.path.map((p) => walkTo(p, d)));
const mid = (s) => s.path[Math.floor(s.path.length / 2)];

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
    return { path: pts, len: step, ends: [...(k === 0 ? [path[0]] : []), ...(k === n - 1 ? [path[path.length - 1]] : [])] };
  });
}
console.assert((() => {
  const parts = splitPath([[31.95, 35.9], [31.95, 35.90127]]); // ~120 m straight street
  return parts.length === 2 && Math.abs(parts[0].len - 60) < 1 && parts[0].ends.length === 1 && parts[1].ends.length === 1;
})(), "splitPath");

async function loadArea(d) {
  const near = (pt, m) => metres(pt, [d.lat, d.lng]) <= m, c = A.cell, keys = [];
  for (let a = Math.floor((d.lat - 0.006) / c); a <= Math.floor((d.lat + 0.006) / c); a++)
    for (let b = Math.floor((d.lng - 0.007) / c); b <= Math.floor((d.lng + 0.007) / c); b++) keys.push([a, b]);
  const seen = new Set(), streets = [];
  for (const rows of await Promise.all(keys.map(([a, b]) => cellRows(a, b)))) {
    for (const [id, cls, name, flat] of rows) {
      if (seen.has(id)) continue;
      seen.add(id);
      const path = [];
      for (let i = 0; i < flat.length; i += 2) path.push([flat[i], flat[i + 1]]);
      if (path.length < 2 || !path.some((p) => near(p, 600))) continue;
      splitPath(path).forEach((part, k) => {
        if (!part.path.some((p) => near(p, 500))) return;
        const at = part.path.reduce((x, p) => (metres(p, [d.lat, d.lng]) < metres(x, [d.lat, d.lng]) ? p : x));
        const mid = part.path[Math.floor(part.path.length / 2)];
        streets.push({ id: `${id}-${k}`, way: id, cls, name, path: part.path, len: part.len, ends: part.ends, at, walk: walkTo(at, d), mid });
      });
    }
  }
  const signs = await signsNear(d).catch(() => null); // null = Mapillary unreachable
  applySigns(streets, signs || []);
  return {
    signs, lots: A.lots.filter(([la, ln]) => near([la, ln], 900))
      .map(([la, ln, name, fee, cap]) => ({ name: name || "Car park", lat: la, lng: ln, fee, cap, walk: walkTo([la, ln], d) }))
      .sort((a, b) => a.walk - b.walk),
    pois: A.pois.filter(([la, ln]) => near([la, ln], 550)).map(([la, ln, k]) => ({ at: [la, ln], k: A.kinds[k], close: near([la, ln], 400) })),
    streets,
  };
}
// Traffic signs that AI found in street-level photos (Mapillary, free token in key.js), within the area around d.
// Returns [{ at: [lat, lng], kind: "no" | "yes", value }]. Values look like "regulatory--no-parking--g2".
const MLY = window.MAPILLARY_TOKEN || "";
async function signsNear(d) {
  if (!MLY) return [];
  const box = [d.lng - 0.007, d.lat - 0.006, d.lng + 0.007, d.lat + 0.006].map((x) => x.toFixed(5)).join(",");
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
// How many cars fit along the part of a street within walking range (radius m of the destination d): its length there,
// minus a clear corner at each street end, 6 m per parallel space (5 m average car + 1 m to get in and out),
// on both sides of a normal street and one side of a busy road or alley.
// KERB_SHARE: driveways and building entrances (not on the map) take about a quarter of an Amman kerb.
const CAR_M = 6, CORNER_M = 6, KERB_SHARE = 0.75;
function capacity(st, d, radius) {
  const sides = st.cls === NO ? 0 : st.cls === CHECK ? 1 : 2, inR = (p) => metres(p, d) <= radius;
  let len = 0;
  for (let i = 1; i < st.path.length; i++) {
    const a = st.path[i - 1], b = st.path[i];
    if (inR([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) len += metres(a, b);
  }
  const corners = (st.ends || [st.path[0], st.path[st.path.length - 1]]).filter(inR).length; // junctions only, not stretch cuts
  return Math.max(0, Math.floor((len * KERB_SHARE - corners * CORNER_M) / CAR_M)) * sides;
}
console.assert(capacity({ cls: PARK, path: [[31.95, 35.9], [31.95, 35.90065]] }, [31.95, 35.9], 500) === 2 * 5 // 61 m: (61 x 0.75 - 12) / 6 = 5 a side
  && capacity({ cls: PARK, path: [[31.95, 35.9], [31.95, 35.90065]] }, [31.95, 35.95], 500) === 0 // out of walking range
  && capacity({ cls: NO, path: [[31.95, 35.9], [31.95, 35.91]] }, [31.95, 35.9], 500) === 0, "capacity");
const chanceCls = (p) => (p === null ? "off" : p >= 0.6 ? "good" : p >= 0.3 ? "mid" : "bad");

function assess(s, m, dest, limit) {
  const walk = walkMin(s, dest);
  const legal = s.legal.some(([a, b]) => m >= mins(a) && m < mins(b));
  const f = (P.forecast[s.id] || {})[slotKey(m)];
  const p = f ? f.p_free : null;
  let status, cls;
  if (!legal) { status = "No parking at this time"; cls = "off"; }
  else if (walk > limit) { status = "Longer walk than you chose"; cls = "off"; }
  else if (p === null) { status = "No data yet"; cls = "off"; }
  else { cls = p >= 0.6 ? "good" : p >= 0.3 ? "mid" : "bad"; status = LOOK[cls].word; }
  const usable = legal && walk <= limit && p !== null && s.verified;
  // Rank: chance of a space first; each walking minute costs 3 points.
  return { s, walk, p, status, cls, usable, score: usable ? p - 0.03 * walk : -1 };
}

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

function focusSeg(id) {
  const s = P.segments.find((x) => x.id === id);
  map.fitBounds(L.latLngBounds(s.path), { padding: [70, 70], maxZoom: 18 });
  state.focus = id; render();
  if (innerWidth < 900) $("map").scrollIntoView({ behavior: "smooth", block: "center" });
}
function focusPt(la, ln) {
  map.setView([la, ln], 18);
  if (innerWidth < 900) $("map").scrollIntoView({ behavior: "smooth", block: "center" });
}

const JAM = ["#f5a623", "#f5a623", "#e8590c", "#b91c1c", "#b91c1c"]; // by TomTom magnitudeOfDelay 0–4
function drawMap(all, ranked, dest, lots) {
  layer.clearLayers();
  const r = state.route;
  if (r) {
    L.polyline(r.points, { color: "#fff", weight: 10, opacity: 1, interactive: false }).addTo(layer);
    L.polyline(r.points, { color: "#001871", weight: 6, opacity: .9 }).bindTooltip(`Your route: ${Math.round(r.sec / 60)} min`).addTo(layer);
    for (const j of r.jams) {
      L.polyline(j.path, { color: JAM[j.mag] || JAM[1], weight: 6, opacity: 1 }).bindTooltip(`Slow traffic: +${Math.max(1, Math.round(j.delay / 60))} min`).addTo(layer);
    }
    L.marker(state.origin, { icon: L.divIcon({ className: "you", html: "<span>You</span>", iconSize: null }), keyboard: false, zIndexOffset: 2000 }).addTo(layer);
  }
  for (const st of state.streetsNow || []) {
    const best = st === state.bestStreets?.[0], backup = st === state.bestStreets?.[1];
    L.polyline(st.path, { color: LOOK[st.c].color, weight: best || backup ? 8 : st.cls === NO ? 3 : 4, opacity: st.cls === NO ? .55 : .9,
      dashArray: st.cls === NO ? "2 6" : st.cls === CHECK ? "7 6" : null, lineCap: "round" })
      .bindTooltip(`${st.name || "Unnamed street"}, this ${Math.round(st.len)} m stretch${st.sign ? " (from a street sign)" : ""}: ${st.cls === NO ? "no parking" : `about ${st.cap} spaces, ${st.free || "under 1"} likely free, ${st.walk} min walk${st.cls === CHECK ? " (limited parking)" : ""}`}`)
      .on("click", () => focusPt(...st.at)).addTo(layer);
    if (best || backup) L.marker(st.at, { icon: L.divIcon({ className: `pin ${st.c}${best ? " is-best" : ""}`, html: `${LOOK[st.c].icon}<em>${best ? "Best" : "Backup"}</em>`, iconSize: null }),
      keyboard: false, zIndexOffset: 1000 }).on("click", () => focusPt(...st.at)).addTo(layer);
  }
  for (const sg of state.area?.signs || []) {
    L.marker(sg.at, { icon: L.divIcon({ className: `sign ${sg.kind}`, html: sg.kind === "no" ? "" : "P", iconSize: null }),
      title: sg.kind === "no" ? "No-parking sign (seen in street photos)" : "Parking sign (seen in street photos)", keyboard: false }).addTo(layer);
  }
  const best = lots[0];
  for (const l of state.area?.lots || []) {
    L.marker([l.lat, l.lng], { icon: L.divIcon({ className: `lot${l === best ? " is-best" : ""}`, html: "P", iconSize: null }),
      title: `${l.name}${l.fee === "yes" ? " (paid)" : l.fee === "no" ? " (free)" : ""}`, keyboard: false }).addTo(layer);
  }
  const showRank = $("rank").checked;
  for (const a of all) {
    const color = LOOK[a.cls].color, place = showRank ? ranked.indexOf(a) : -1, on = state.focus === a.s.id;
    L.polyline(a.s.path, { color: "#fff", weight: on ? 17 : 13, opacity: 1, interactive: false }).addTo(layer);
    L.polyline(a.s.path, { color, weight: on ? 11 : 8, dashArray: a.s.verified ? null : "8 10", lineCap: "round" })
      .on("click", () => focusSeg(a.s.id)).addTo(layer);
    const html = `${a.s.verified ? LOOK[a.cls].icon : ""}<b>${a.s.id}</b>${place >= 0 && place < 2 ? `<em>${place === 0 ? "Best" : "Backup"}</em>` : ""}`;
    L.marker(mid(a.s), { icon: L.divIcon({ className: `pin ${a.cls}${a.s.verified ? "" : " unv"}${place === 0 ? " is-best" : ""}`, html, iconSize: null }),
      title: `${a.s.id} ${a.s.name}: ${a.s.verified ? a.status : "unverified"}`, keyboard: false, zIndexOffset: place === 0 ? 1000 : 0 })
      .on("click", () => focusSeg(a.s.id)).addTo(layer);
  }
  if (dest) L.marker([dest.lat, dest.lng], { icon: L.divIcon({ className: "dest", html: `<span>${dest.name}</span>`, iconSize: null }), keyboard: false, zIndexOffset: 2000 }).addTo(layer);
}

// ---- panels ----
const gmaps = (la, ln) => `https://www.google.com/maps/dir/?api=1&destination=${la},${ln}&travelmode=driving`;
// Google's official Maps URL with the live traffic layer on: free, no key, opens in Google Maps.
const dirUrl = (s) => gmaps(...mid(s));
const meter = (a) => `<span class="meter ${a.cls}" aria-hidden="true"><i style="width:${Math.round((a.p || 0) * 100)}%"></i></span>`;
const flags = (a) => {
  const items = [...(a.s.access || []).map((x) => `<span class="flag">${ICON.alert}${x}</span>`), a.s.note ? `<span class="note">${a.s.note}</span>` : ""].join("");
  return items ? `<span class="flags">${items}</span>` : "";
};

function pickCard(a, label, main) {
  return `<article class="card pick ${main ? "main" : "alt"}">
    <p class="kicker">${label}</p>
    <h3><span class="tag ${a.cls}">${a.s.id}</span><span>${a.s.name}<small>${a.s.side}</small></span></h3>
    <div class="facts">
      <div><span class="pill ${a.cls}">${LOOK[a.cls].icon}${a.status}</span>${meter(a)}<small>Space found on ${Math.round(a.p * 100)}% of past visits</small></div>
      <div class="walk"><b>${a.walk}</b><small>min walk</small></div>
    </div>
    ${flags(a)}
    <div class="actions"><a class="btn" href="${dirUrl(a.s)}" target="_blank" rel="noopener">${ICON.nav}Open in Google Maps</a>
      <button class="btn ghost" data-focus="${a.s.id}">Show on map</button></div></article>`;
}
function streetCard(st, label, main) {
  const name = st.name || "Unnamed street";
  return `<article class="card pick ${main ? "main" : "alt"}">
    <p class="kicker">${label}</p>
    <h3><span class="tag ${st.c}">${LOOK[st.c].icon}</span><span>${name}<small>The ${Math.round(st.len)} m stretch marked ${main ? "Best" : "Backup"} on the map.
      ${st.sign === "yes" ? "Parking sign here." : st.cls === CHECK ? "Busy or narrow, parking is limited." : "No no-parking sign found here."}</small></span></h3>
    <div class="facts">
      <div><span class="pill ${st.c}">${LOOK[st.c].icon}${LOOK[st.c].word}</span>${meter({ cls: st.c, p: st.p })}<small>Room for about ${st.cap} cars on this stretch, about ${st.free || "under 1"} likely free. ${Math.round(st.p * 100)}% chance you find a space here.</small></div>
      <div class="walk"><b>${st.walk}</b><small>min walk</small></div>
    </div>
    <div class="actions"><a class="btn" href="${gmaps(...st.at)}" target="_blank" rel="noopener">${ICON.nav}Open in Google Maps</a>
      <button class="btn ghost" data-pt="${st.at[0]},${st.at[1]}">Show on map</button></div></article>`;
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

  const all = dest ? P.segments.map((s) => assess(s, m, dest, limit)) : [];
  const ranked = all.filter((a) => a.usable && a.p > 0).sort((a, b) => b.score - a.score);
  const lots = (state.area?.lots || []).filter((l) => l.walk <= limit);
  // Only the part of each street within your walking limit counts (walking speed over the 1.3 detour factor).
  const radius = limit * P.config.walk_m_per_min / 1.3;
  state.streetsNow = (state.area?.streets || []).map((st) => {
    const cap = dest ? capacity(st, [dest.lat, dest.lng], radius) : 0; // after signs, so a no-parking sign means 0 spaces
    const f = freeShare(st, state.area, hour, state.day), p = st.cls === NO ? null : anyFree(f, cap);
    return Object.assign(st, { p, c: chanceCls(p), cap, free: Math.round(cap * f) });
  });
  // Best parkable streets within the walk: chance first, each walking minute costs 3 points; one card per street name.
  const names = new Set();
  // Chance first, each walking minute costs 3 points, each likely-free space adds 1 (up to 10).
  const rank = (st) => st.p - 0.03 * st.walk + 0.01 * Math.min(st.free, 10);
  state.bestStreets = state.streetsNow.filter((st) => st.cls !== NO && st.walk <= limit && st.cap > 0)
    .sort((a, b) => rank(b) - rank(a))
    .filter((st) => { const k = st.name || st.way; if (names.has(k)) return false; names.add(k); return true; }).slice(0, 2); // best stretch of each street
  if (!dest) {
    $("picks").innerHTML = `<article class="card pick none"><h3>Where are you going?</h3><p class="sub">Pick a place above or search anywhere in Amman.</p></article>`;
  } else if (!$("rank").checked) {
    $("picks").innerHTML = busyCard(dest, hour) + `<article class="card pick none"><h3>Suggestions are off</h3><p class="sub">Choose from the map</p></article>`;
  } else {
    // Checked PSUT streets first (they have counts), then the nearest car parks.
    // Counted PSUT streets first, then the estimated best streets, then the nearest car park.
    const streetPicks = ranked.length ? ranked.slice(0, 2).map((a, n) => pickCard(a, n ? "If it is full" : `Best street at <b>${fmtTime(m)}</b>`, !n))
      : state.bestStreets.map((st, n) => streetCard(st, n ? "If it is full" : `Best street to try at <b>${fmtTime(m)}</b>`, !n));
    const cards = [...streetPicks, ...lots.slice(0, 1).map((l) => lotCard(l, streetPicks.length ? "Or a car park" : "Nearest car park", !streetPicks.length))];
    $("picks").innerHTML = busyCard(dest, hour) + (cards.join("") || (state.area
      ? `<article class="card pick none"><h3>Nothing parkable within ${limit} min</h3><p class="sub">Allow a longer walk.</p></article>` : ""));
  }

  const near = all.filter((a) => a.walk <= 15);
  $("streetsH").hidden = $("rows").hidden = !near.length;
  const order = [...near].sort((a, b) => b.score - a.score || a.walk - b.walk);
  $("rows").innerHTML = order.map((a) => `<li><button class="row ${state.focus === a.s.id ? "on" : ""}" data-focus="${a.s.id}">
    <span class="tag ${a.cls}${a.s.verified ? "" : " unv"}">${a.s.id}</span>
    <span class="rtxt"><b>${a.s.name}</b> <small>· ${a.s.side}</small>
      <span class="st ${a.cls}">${a.s.verified ? `${LOOK[a.cls].icon}${a.status}` : "Unverified, not suggested"}</span>
      ${flags(a)}</span>
    <span class="rnum"><b>${a.p === null ? "–" : Math.round(a.p * 100) + "%"}</b><small>${a.walk} min walk</small></span></button></li>`).join("");
  drawMap(all, ranked, dest, lots);
  syncGoogle();
}

// ---- setup ----
$("area").textContent = "Parking across Amman";
$("minus").innerHTML = ICON.minus; $("plus").innerHTML = ICON.plus;
{ const now = new Date(); state.t = now.getHours() * 60 + now.getMinutes(); }
$("dest").innerHTML = DESTS.map((d) => `<button type="button" data-v="${d.id}">${d.name}</button>`).join("");
const ev = P.evaluation;
$("meta").textContent = `PSUT streets: curb audit ${P.config.audit_date}, forecast from ${P.observation_days} days of ${P.forecast_source} counts.` +
  (ev ? ` Tested on ${ev.held_out_day}: off by ${ev.model_mae_free} spaces on average (a simple time-of-day average: ${ev.baseline_mae_free}).` : "") +
  " Car parks, main roads and nearby places © OpenStreetMap contributors." +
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
  if (state.dest === d) { state.area = area; render(); }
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
  const f = e.target.closest("[data-focus]"), p = e.target.closest("[data-pt]");
  if (f) focusSeg(f.dataset.focus);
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
