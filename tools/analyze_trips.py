"""Before/after summary from the volunteer search logs (templates/search_log.csv format).

  python tools/analyze_trips.py data/search_log.csv

Per group: trips, median search minutes (entering pilot area -> parked legally),
first-choice success rate, median walk, trips where no space was found.
Groups are free text, e.g. before / map_only / map_ranked.
"""
import csv, statistics, sys
from collections import defaultdict


def minutes(a, b):
    (h1, m1), (h2, m2) = (map(int, a.split(":")), map(int, b.split(":")))
    return (h2 * 60 + m2) - (h1 * 60 + m1)


def summarise(rows):
    by = defaultdict(list)
    for r in rows:
        by[r["group"]].append(r)
    out = {}
    for g, rs in by.items():
        ok = [r for r in rs if r["found"].strip().lower() == "yes"]
        fc = [r for r in rs if r["first_choice_success"].strip().lower() in ("yes", "no")]
        walks = [float(r["walk_min"]) for r in ok if r["walk_min"].strip()]
        out[g] = {"trips": len(rs),
                  "median_search_min": statistics.median(minutes(r["entered_area"], r["parked_at"]) for r in ok) if ok else None,
                  "first_choice_success": f"{sum(r['first_choice_success'].strip().lower() == 'yes' for r in fc)}/{len(fc)}" if fc else "n/a",
                  "median_walk_min": statistics.median(walks) if walks else None,
                  "no_space_found": len(rs) - len(ok)}
    return out


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else "data/search_log.csv"
    with open(path, newline="", encoding="utf-8") as f:
        result = summarise(list(csv.DictReader(f)))
    print(f"{'group':<14}{'trips':>6}{'median search':>15}{'1st choice ok':>15}{'median walk':>13}{'no space':>10}")
    for g, s in result.items():
        print(f"{g:<14}{s['trips']:>6}{str(s['median_search_min']) + ' min':>15}{s['first_choice_success']:>15}"
              f"{str(s['median_walk_min']) + ' min':>13}{s['no_space_found']:>10}")
    print("Small samples: report the trip counts next to every median; do not claim significance.")
