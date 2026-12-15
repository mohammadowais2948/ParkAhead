const P = window.PARK;
const $ = (id) => document.getElementById(id);
const SLOTS = ["16:00","16:15","16:30","16:45","17:00","17:15","17:30","17:45","18:00","18:15","18:30","18:45","19:00"];
const WALKS = [3, 5, 8, 12];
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
const state = { dest: P.destinations[0].id, walk: 5, focus: null };
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
const fmt12 = (t) => `${(+t.slice(0, 2) - 1) % 12 + 1}:${t.slice(3)}`;

function metres([a, b], [c, d]) {
  const r = Math.PI / 180, x = (d - b) * r * Math.cos(((a + c) / 2) * r), y = (c - a) * r;
  return 6371000 * Math.hypot(x, y);
}
// shortcut: straight line to the nearest point x 1.3 for street detours; replace with walked times from the audit.
const walkMin = (s, d) => Math.max(1, Math.round(Math.min(...s.path.map((p) => metres(p, [d.lat, d.lng]))) * 1.3 / P.config.walk_m_per_min));
const mid = (s) => s.path[Math.floor(s.path.length / 2)];

function assess(s, slot, dest, limit) {
  const walk = walkMin(s, dest);
  const legal = s.legal.some(([a, b]) => mins(slot) >= mins(a) && mins(slot) < mins(b));
  const f = (P.forecast[s.id] || {})[slot];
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
const map = L.map("map", { zoomControl: false });
L.control.zoom({ position: "topright" }).addTo(map);
map.attributionControl.setPrefix(false);
// OSM blocks tile requests without a Referer, which is what a page opened as a file sends. Served over http(s) it works.
if (location.protocol === "file:") {
  $("mapnote").hidden = false;
} else {
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
}
const allBounds = L.latLngBounds(P.segments.flatMap((s) => s.path));
const FitAll = L.Control.extend({ onAdd() {
  const b = L.DomUtil.create("button", "map-btn");
  b.type = "button"; b.textContent = "Show all streets";
  L.DomEvent.on(b, "click", (e) => { L.DomEvent.stop(e); state.focus = null; map.fitBounds(allBounds, { padding: [30, 30] }); render(); });
  return b;
} });
new FitAll({ position: "topleft" }).addTo(map);
const layer = L.layerGroup().addTo(map);

function focusSeg(id) {
  const s = P.segments.find((x) => x.id === id);
  map.fitBounds(L.latLngBounds(s.path), { padding: [70, 70], maxZoom: 18 });
  state.focus = id; render();
  if (innerWidth < 900) $("map").scrollIntoView({ behavior: "smooth", block: "center" });
}

function drawMap(all, ranked, dest) {
  layer.clearLayers();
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
  L.marker([dest.lat, dest.lng], { icon: L.divIcon({ className: "dest", html: `<span>${dest.name}</span>`, iconSize: null }), keyboard: false }).addTo(layer);
}

// ---- panels ----
const dirUrl = (s) => { const [la, ln] = mid(s); return `https://www.google.com/maps/dir/?api=1&destination=${la},${ln}&travelmode=driving`; };
const meter = (a) => `<span class="meter ${a.cls}" aria-hidden="true"><i style="width:${Math.round((a.p || 0) * 100)}%"></i></span>`;
const flags = (a) => {
  const items = [...(a.s.access || []).map((x) => `<span class="flag">${ICON.alert}${x}</span>`), a.s.note ? `<span class="note">${a.s.note}</span>` : ""].join("");
  return items ? `<span class="flags">${items}</span>` : "";
};

function pickCard(a, label, limit, main) {
  if (!a) return main ? `<article class="card pick none"><p class="kicker">${label}</p>
    <h3>Nothing likely free within ${limit} min</h3><p class="sub">Allow a longer walk or pick another arrival time</p></article>` : "";
  return `<article class="card pick ${main ? "main" : "alt"}">
    <p class="kicker">${label}</p>
    <h3><span class="tag ${a.cls}">${a.s.id}</span><span>${a.s.name}<small>${a.s.side}</small></span></h3>
    <div class="facts">
      <div><span class="pill ${a.cls}">${LOOK[a.cls].icon}${a.status}</span>${meter(a)}<small>Space found on ${Math.round(a.p * 100)}% of past visits</small></div>
      <div class="walk"><b>${a.walk}</b><small>min walk</small></div>
    </div>
    ${flags(a)}
    <div class="actions"><a class="btn" href="${dirUrl(a.s)}" target="_blank" rel="noopener">${ICON.nav}Directions</a>
      <button class="btn ghost" data-focus="${a.s.id}">Show on map</button></div></article>`;
}

function render() {
  const i = +$("time").value, slot = SLOTS[i], dest = P.destinations.find((d) => d.id === state.dest), limit = state.walk;
  $("timeOut").innerHTML = `${fmt12(slot)} <small>p.m.</small>`;
  $("minus").disabled = i === 0; $("plus").disabled = i === SLOTS.length - 1;
  for (const b of document.querySelectorAll("#dest button")) b.setAttribute("aria-pressed", b.dataset.v === state.dest);
  for (const b of document.querySelectorAll("#walk button")) b.setAttribute("aria-pressed", +b.dataset.v === limit);

  const all = P.segments.map((s) => assess(s, slot, dest, limit));
  const ranked = all.filter((a) => a.usable && a.p > 0).sort((a, b) => b.score - a.score);
  $("picks").innerHTML = $("rank").checked
    ? pickCard(ranked[0], `Best place to park at <b>${fmt12(slot)} p.m.</b>`, limit, true) + pickCard(ranked[1], "If it is full", limit, false)
    : `<article class="card pick none"><h3>Suggestions are off</h3><p class="sub">Choose a street from the map colours</p></article>`;

  const order = [...all].sort((a, b) => b.score - a.score || a.walk - b.walk);
  $("rows").innerHTML = order.map((a) => `<li><button class="row ${state.focus === a.s.id ? "on" : ""}" data-focus="${a.s.id}">
    <span class="tag ${a.cls}${a.s.verified ? "" : " unv"}">${a.s.id}</span>
    <span class="rtxt"><b>${a.s.name}</b> <small>· ${a.s.side}</small>
      <span class="st ${a.cls}">${a.s.verified ? `${LOOK[a.cls].icon}${a.status}` : "Unverified, not suggested"}</span>
      ${flags(a)}</span>
    <span class="rnum"><b>${a.p === null ? "–" : Math.round(a.p * 100) + "%"}</b><small>${a.walk} min walk</small></span></button></li>`).join("");
  drawMap(all, ranked, dest);
}

// ---- setup ----
$("area").textContent = P.config.area;
$("minus").innerHTML = ICON.minus; $("plus").innerHTML = ICON.plus;
$("dest").innerHTML = P.destinations.map((d) => `<button type="button" data-v="${d.id}">${d.name}</button>`).join("");
$("walk").innerHTML = WALKS.map((w) => `<button type="button" data-v="${w}">${w} min</button>`).join("");
const ev = P.evaluation;
$("meta").textContent = `Curb audit: ${P.config.audit_date}. Forecast from ${P.observation_days} days of ${P.forecast_source} counts.` +
  (ev ? ` Tested on ${ev.held_out_day}: off by ${ev.model_mae_free} spaces on average (a simple time-of-day average: ${ev.baseline_mae_free}).` : "");
$("report").innerHTML = P.config.report_url
  ? `Something changed on the street? <a href="${P.config.report_url}">Report it</a>.`
  : "Something changed on the street? Tell the ParkAhead team.";

$("dest").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { state.dest = b.dataset.v; render(); } });
$("walk").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { state.walk = +b.dataset.v; render(); } });
$("minus").addEventListener("click", () => { $("time").value--; render(); });
$("plus").addEventListener("click", () => { $("time").value++; render(); });
$("time").addEventListener("input", render);
$("rank").addEventListener("change", render);
document.addEventListener("click", (e) => { const b = e.target.closest("[data-focus]"); if (b) focusSeg(b.dataset.focus); });
map.fitBounds(allBounds, { padding: [30, 30] });
render();
