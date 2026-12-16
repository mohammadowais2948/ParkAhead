"""Download Amman's car parks, busy places and every street from OpenStreetMap for the site.

    python tools/fetch_osm.py            # car parks + places -> site/amman.js, streets -> site/streets/*.json
    python tools/fetch_osm.py --streets-from roads.geojsonseq   # streets from a local export (see file_streets)

Run it again now and then to pick up map edits. The site reads these files, so it never has to call the
rate-limited public Overpass servers itself. Streets are split into 0.01-degree squares (about 1 km) so the
site only loads the squares around a destination.
"""
import json, shutil, sys, time, urllib.parse, urllib.request
from collections import defaultdict
from datetime import date
from pathlib import Path

S, W, N, E = 31.85, 35.75, 32.10, 36.05  # Greater Amman
SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter",
           "https://overpass.private.coffee/api/interpreter"]
AMENITY = "restaurant|cafe|fast_food|bank|school|university|college|hospital|clinic|pharmacy|place_of_worship|marketplace|cinema"
PLACES_QUERY = f"""[out:json][timeout:300][bbox:{S},{W},{N},{E}];
nwr[amenity=parking]; out center;
(nwr[shop]; nwr[office]; nwr[amenity~"^({AMENITY})$"];); out center;"""
ROADS = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|footway|steps|pedestrian|path"
KINDS = ["shop", "food", "office", "school", "health", "worship", "other"]
SITE = Path(__file__).resolve().parent.parent / "site"
CACHE = Path(__file__).resolve().parent / ".osm_cache"  # finished street chunks, so a failed run resumes instead of restarting
CELL = 0.01

# Street classes, shared with the site: 0 parkable, 1 limited, 2 no parking, 3 walking only (footpaths and stairs:
# never parked on or drawn, but used to measure real walking routes).
PARK, CHECK, NO, WALK = 0, 1, 2, 3
NO_WORDS = {"no", "no_parking", "no_stopping", "fire_lane", "no_standing"}
YES_WORDS = {"lane", "street_side", "on_kerb", "half_on_kerb", "shoulder", "parallel", "diagonal", "perpendicular", "marked", "yes"}


def street_class(t):
    """Parking class for an OSM highway's tags, or None when it is not a public street (driveways, car park aisles).

    Amman has almost no parking:* tags, so this is mostly a rule of thumb from the road type; explicit tags win.
    """
    hw = t.get("highway", "").removesuffix("_link")
    if t.get("access") in ("private", "no"):
        return None
    if hw in ("footway", "steps", "pedestrian", "path"):
        return WALK
    if hw == "service" and t.get("service") != "alley":
        return None  # driveways, car-park aisles, compound roads
    tagged = {v for k, v in t.items() if k.startswith("parking:") and k.count(":") <= 2 and not k.endswith(":restriction")}
    tagged |= {v for k, v in t.items() if k.startswith("parking:") and k.endswith(":restriction")}
    if tagged & NO_WORDS and not tagged & YES_WORDS:
        return NO
    if tagged & YES_WORDS:
        return PARK
    if hw in ("motorway", "trunk", "primary") or t.get("junction") in ("roundabout", "circular") \
            or t.get("bridge") not in (None, "no") or t.get("tunnel") not in (None, "no"):
        return NO
    if hw in ("secondary", "service"):  # busy through-roads, and narrow alleys where a parked car can block the way
        return CHECK
    return PARK  # tertiary, unclassified, residential, living_street


def overpass(query, rounds=4):
    body = urllib.parse.urlencode({"data": query}).encode()
    for url in SERVERS * rounds:
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": "ParkAhead-ELO-project/1.0"})
            return json.loads(urllib.request.urlopen(req, timeout=400).read())["elements"]  # an HTML error page raises here
        except Exception as e:
            print(f"  {url}: {e}", file=sys.stderr)
            time.sleep(10)
    sys.exit("All Overpass servers failed. Run it again later: finished chunks are kept.")


def kind(t):
    a = t.get("amenity", "")
    if "shop" in t: return "shop"
    if "office" in t: return "office"
    if a in ("restaurant", "cafe", "fast_food"): return "food"
    if a in ("school", "university", "college"): return "school"
    if a in ("hospital", "clinic", "pharmacy"): return "health"
    if a == "place_of_worship": return "worship"
    return "other"


def r5(x):
    return round(x, 5)


def places():
    lots, pois = [], []
    for e in overpass(PLACES_QUERY):
        t = e.get("tags", {})
        c = e if "lat" in e else e.get("center")
        if not c:
            continue
        if t.get("amenity") == "parking":
            if t.get("access") in ("private", "no"):
                continue
            lots.append([r5(c["lat"]), r5(c["lon"]), t.get("name:en") or t.get("name") or "", t.get("fee", ""), t.get("capacity", "")])
        else:
            pois.append([r5(c["lat"]), r5(c["lon"]), KINDS.index(kind(t))])
    data = {"fetched": date.today().isoformat(), "kinds": KINDS, "lots": lots, "pois": pois, "cell": CELL}
    out = SITE / "amman.js"
    out.write_text("// Generated by tools/fetch_osm.py from OpenStreetMap (ODbL). Do not edit by hand.\nwindow.AMMAN = "
                   + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(f"{len(lots)} car parks, {len(pois)} places -> {out}")


def overpass_streets():
    """Street ways from the public Overpass servers, 0.05-degree chunks at a time (finished chunks are cached)."""
    step, lat = 0.05, S
    while lat < N - 1e-9:
        lng = W
        while lng < E - 1e-9:
            box = f"{lat:.2f},{lng:.2f},{min(lat + step, N):.2f},{min(lng + step, E):.2f}"
            cached = CACHE / f"{box}.json"
            if cached.exists():
                els = json.loads(cached.read_text())
            else:
                els = overpass(f'[out:json][timeout:180];way[highway~"^({ROADS})(_link)?$"]({box}); out tags geom;')
                CACHE.mkdir(exist_ok=True)
                cached.write_text(json.dumps(els))
                time.sleep(1)  # be gentle with the free servers
            print(f"  {box}: {len(els)} ways")
            yield from els
            lng += step
        lat += step


def file_streets(path):
    """Street ways from a local export, when the servers are down. Make it from Geofabrik's Jordan file:
        osmium extract -b 35.75,31.85,36.05,32.10 jordan-latest.osm.pbf -o amman.osm.pbf
        osmium tags-filter amman.osm.pbf w/highway -o roads.osm.pbf
        osmium export roads.osm.pbf -f geojsonseq --geometry-types=linestring -a id -o roads.geojsonseq
    """
    with open(path, encoding="utf-8") as f:
        for line in f:
            feat = json.loads(line.lstrip("\x1e"))
            t = dict(feat["properties"])
            yield {"id": t.pop("@id"), "tags": t, "geometry": [{"lat": y, "lon": x} for x, y in feat["geometry"]["coordinates"]]}


def streets(ways):
    cells, seen = defaultdict(list), set()
    for e in ways:
        cls = street_class(e.get("tags", {}))
        if e["id"] in seen or cls is None or "geometry" not in e:
            continue
        seen.add(e["id"])
        t = e["tags"]
        pts = [[r5(g["lat"]), r5(g["lon"])] for g in e["geometry"]]
        row = [e["id"], cls, t.get("name:en") or t.get("name") or "", sum(pts, [])]
        for key in {(int(p[0] / CELL), int(p[1] / CELL)) for p in pts}:
            cells[key].append(row)
    folder = SITE / "streets"
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir()
    for (a, b), rows in cells.items():
        (folder / f"{a}_{b}.json").write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size = sum(f.stat().st_size for f in folder.iterdir()) // 1024
    print(f"{len(seen)} streets in {len(cells)} squares -> {folder} ({size} KB)")


if __name__ == "__main__":
    # --streets-from FILE: read streets from a local osmium export instead of the servers.
    src = sys.argv[sys.argv.index("--streets-from") + 1] if "--streets-from" in sys.argv else None
    if "--streets-only" not in sys.argv and not src:
        places()
    streets(file_streets(src) if src else overpass_streets())
