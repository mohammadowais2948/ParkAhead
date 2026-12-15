"""Build the arrival-time forecast for the website and test it on a held-out day.

  python tools/forecast.py              # use data/observations.csv (manual + model counts)
  python tools/forecast.py --simulate   # no field data yet: write simulated observations first

Forecast = for each segment and 15-minute slot, the share of past observations
that had at least one free space (and the mean free spaces).
Baseline   = the simple time-of-day average: same slot, all segments pooled.
Writes site/data.js so the website opens offline (no server, no fetch).
"""
import argparse, csv, json, random, statistics
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SLOTS = [f"{h:02d}:{m:02d}" for h in range(16, 19) for m in (0, 15, 30, 45)] + ["19:00"]
FIELDS = ["date", "time", "segment_id", "occupied", "capacity", "source"]


def slot_of(hhmm):
    h, m = map(int, hhmm.split(":"))
    return f"{h:02d}:{m - m % 15:02d}"


def load_segments():
    return json.loads((ROOT / "data/segments.json").read_text(encoding="utf-8"))


def simulate(segments, days=6, seed=7):
    """Fake but plausible counts: demand rises after 16:00, peaks ~17:45. Labelled source=simulated."""
    rnd = random.Random(seed)
    popularity = {"A": 0.8, "B": 1.0, "C": 0.7, "D": 0.55, "E": 0.45, "F": 0.5}
    rows = []
    dates = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-08"]  # Sun-Thu
    for date in dates[:days]:
        for t in SLOTS:
            mins = int(t[:2]) * 60 + int(t[3:]) - 16 * 60
            peak = max(0.0, 1 - abs(mins - 105) / 120)  # 0..1, top at 17:45
            for s in segments:
                p = min(0.98, 0.45 + 0.6 * peak * popularity.get(s["id"], 0.6) + rnd.uniform(-0.08, 0.08))
                occ = sum(rnd.random() < p for _ in range(s["capacity"]))
                rows.append({"date": date, "time": t, "segment_id": s["id"], "occupied": occ,
                             "capacity": s["capacity"], "source": "simulated"})
    return rows


def read_obs(path):
    with open(path, newline="", encoding="utf-8") as f:
        return [dict(r, occupied=int(r["occupied"]), capacity=int(r["capacity"])) for r in csv.DictReader(f)]


def fit(rows):
    """{segment: {slot: {"p_free": .., "free": .., "n": ..}}}"""
    groups = defaultdict(list)
    for r in rows:
        groups[(r["segment_id"], slot_of(r["time"]))].append(r)
    out = defaultdict(dict)
    for (seg, slot), rs in groups.items():
        out[seg][slot] = {"p_free": round(sum(r["occupied"] < r["capacity"] for r in rs) / len(rs), 2),
                          "free": round(statistics.mean(r["capacity"] - r["occupied"] for r in rs), 1),
                          "n": len(rs)}
    return out


def evaluate(rows):
    """Hold out the last day; compare segment-slot forecast with the pooled time-of-day average."""
    days = sorted({r["date"] for r in rows})
    if len(days) < 2:
        return None
    train = [r for r in rows if r["date"] != days[-1]]
    test = [r for r in rows if r["date"] == days[-1]]
    model = fit(train)
    pooled = defaultdict(list)  # slot -> free share of capacity
    for r in train:
        pooled[slot_of(r["time"])].append((r["capacity"] - r["occupied"]) / r["capacity"])
    err_m, err_b, hit_m, hit_b, n = 0.0, 0.0, 0, 0, 0
    for r in test:
        slot, actual = slot_of(r["time"]), r["capacity"] - r["occupied"]
        if slot not in model.get(r["segment_id"], {}) or slot not in pooled:
            continue
        pm = model[r["segment_id"]][slot]["free"]
        pb = statistics.mean(pooled[slot]) * r["capacity"]
        err_m += abs(pm - actual); err_b += abs(pb - actual)
        hit_m += (pm >= 1) == (actual >= 1); hit_b += (pb >= 1) == (actual >= 1)
        n += 1
    return {"held_out_day": days[-1], "train_days": len(days) - 1, "n": n,
            "model_mae_free": round(err_m / n, 2), "baseline_mae_free": round(err_b / n, 2),
            "model_has_space_acc": round(hit_m / n, 2), "baseline_has_space_acc": round(hit_b / n, 2)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--simulate", action="store_true", help="write simulated data/observations.csv first")
    args = ap.parse_args()
    data = load_segments()
    obs_path = ROOT / "data/observations.csv"
    if args.simulate:
        with open(obs_path, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, FIELDS); w.writeheader(); w.writerows(simulate(data["segments"]))
    rows = read_obs(obs_path)
    if not rows:
        raise SystemExit("data/observations.csv has no rows. Add counts or run with --simulate.")
    sources = sorted({r["source"] for r in rows})
    result = evaluate(rows)
    site = {**data, "forecast": fit(rows), "forecast_source": "+".join(sources),
            "observation_days": len({r["date"] for r in rows}), "evaluation": result}
    (ROOT / "site/data.js").write_text("window.PARK = " + json.dumps(site, indent=1) + ";\n", encoding="utf-8")
    print(f"{len(rows)} observations ({', '.join(sources)}) -> site/data.js")
    print("Held-out test:", json.dumps(result, indent=1) if result else "needs at least 2 days")


if __name__ == "__main__":
    main()
