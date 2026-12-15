# ParkAhead Amman

ELO community-service project (Team SuperNova). A volunteer-checked parking guide for one busy destination near PSUT.

## What is here

| Part | File | What it does |
|---|---|---|
| Website | `site/index.html` | Phone-first parking guide for any place in Amman. Pick or search a destination, set an exact arrival time (or take it from your location with live TomTom traffic) and a 1–10 minute walk. Every street around it is cut into ~50 m stretches, each coloured parkable / limited / no parking from its road type and no-parking signs found in Mapillary street photos, with an estimated kerb capacity and chance of a free space. The top streets get letters A–H on the map, the cards and the list. Car parks, an embedded Google Maps view and a "Open in Google Maps" hand-off are included. Keys go in git-ignored `site/key.js`. |
| Forecast | `tools/forecast.py` | Turns counts into "chance of a space" per segment per 15 min. Tests it on a held-out day against a simple time-of-day average, then writes `site/data.js`. |
| AI counter | `tools/count_vehicles.py` | YOLOv8 counts parked vehicles in a recorded clip, inside a polygon drawn around the curb lane. A car only counts if it is still there 1 s later, so passing traffic is ignored. `compare` checks the model's counts against the team's manual counts (mean error, exact-match rate). |
| Results | `tools/analyze_trips.py` | Before and after table: trips, median search minutes, first-choice success, walk, no-space cases. |
| Field sheets | `templates/*.csv` | Curb audit, manual counts, search log. |
| Amman map data | `tools/fetch_osm.py` | One download of every mapped car park, street and shop/office/school/mosque in Greater Amman from OpenStreetMap into `site/amman.js`. The site estimates how hard street parking is at any destination from what is nearby and open at that hour (Friday prayer included), and drive times from free road routing plus Amman rush-hour factors. These are estimates, not live counts. |
| Pilot layout | `data/segments.json` | Segments as real street lines from OpenStreetMap around PSUT. Each has legal hours, capacity, access flags, audit date and report link. **The street lines are real, but the rules, capacities and the two destination points are SAMPLES.** Walking minutes are estimated as a straight line × 1.3. |

## Run

```
python tools/forecast.py --simulate     # demo data, labelled SIMULATED on the site
python tools/forecast.py                # real data from data/observations.csv
python -m unittest discover -s tests    # 6 tests
python tools/fetch_osm.py                # Amman car parks, busy places and every street from OpenStreetMap -> site/amman.js, site/streets/
python tools/fetch_osm.py --streets-from roads.geojsonseq   # streets from a local Geofabrik export when the servers are down
start.cmd                               # serves site/ on http://localhost:8765 and opens it
```

Open the site with `start.cmd`, or from any web host such as GitHub Pages. Opening `index.html` directly as a file loads the app but not the street map. OpenStreetMap refuses tile requests that carry no website address, which is what a file page sends. CARTO now requires an API key, and Esri's street tiles are retired, so neither works as a free replacement.

The AI counter needs `pip install ultralytics opencv-python`:

```
python tools/count_vehicles.py count --clip segA.mp4 --segment A --capacity 10 ^
  --start "2026-11-01 16:00" --roi "100,400 900,380 950,470 80,500" --every 60 --preview roi.jpg
python tools/count_vehicles.py compare --manual data/manual_counts.csv
python tools/analyze_trips.py data/search_log.csv
```

Open `roi.jpg` first and check the yellow polygon covers only the parking lane.

## How it maps to the proposal

**Before**
1. Fill in `templates/curb_audit.csv` on site.
2. Copy the results into `data/segments.json`: capacity, legal windows (`[["17:00","19:00"]]`), access flags, `verified` and `audit_date`. Move each destination to the real gate. To change a segment's `path`, copy `[lat, lng]` points from openstreetmap.org (right-click, then "Show address").
3. Record repeated counts. Use manual counts, or clips run through the counter. Both go into `data/observations.csv` with the columns `date,time,segment_id,occupied,capacity,source`.
4. Time the baseline searches in `search_log.csv` with group `before`.

**During**
Drivers use the site and observers log the trips. Use group `map_only` with the ranking checkbox off and `map_ranked` with it on.

**After**
Run `analyze_trips.py` and the held-out result from `forecast.py`. Then set `report_url` in `segments.json`, for example a Google Form, and host `site/` anywhere static, such as GitHub Pages or Netlify Drop.

**Presentation**
Copy `site/` to the USB as well as the screen recording. Without internet the map background is blank, but the coloured segments and suggestions still work. That is why the recording is the backup.

## Honesty rules built in

- If any data is `simulated`, the site shows a yellow "SIMULATED" banner.
- The footer prints the audit date, the number of observation days, and the held-out error compared with the baseline.
- With few trips, report counts next to every median and do not claim significance.
- Delete the simulated `data/observations.csv` before you add real counts.

## Ranking rule

Score = chance a space was free − 0.03 × walking minutes. Only segments that are legal at that time, verified, and within the walking limit are ranked.
