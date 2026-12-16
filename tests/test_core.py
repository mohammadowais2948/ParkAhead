import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import forecast, analyze_trips, count_vehicles, fetch_osm


class Core(unittest.TestCase):
    def test_street_class(self):
        c = fetch_osm.street_class
        self.assertEqual(c({"highway": "primary"}), fetch_osm.NO)
        self.assertEqual(c({"highway": "residential", "junction": "roundabout"}), fetch_osm.NO)
        self.assertEqual(c({"highway": "tertiary", "bridge": "yes"}), fetch_osm.NO)
        self.assertEqual(c({"highway": "secondary"}), fetch_osm.CHECK)
        self.assertEqual(c({"highway": "service", "service": "alley"}), fetch_osm.CHECK)
        self.assertEqual(c({"highway": "residential"}), fetch_osm.PARK)
        self.assertEqual(c({"highway": "residential", "parking:both": "no"}), fetch_osm.NO)
        self.assertEqual(c({"highway": "primary", "parking:right": "lane", "parking:left": "no"}), fetch_osm.PARK)
        self.assertIsNone(c({"highway": "service", "service": "driveway"}))
        self.assertIsNone(c({"highway": "residential", "access": "private"}))
        self.assertEqual(c({"highway": "steps"}), fetch_osm.WALK)
        self.assertEqual(c({"highway": "footway", "footway": "sidewalk"}), fetch_osm.WALK)
        self.assertIsNone(c({"highway": "footway", "access": "private"}))

    def test_slot(self):
        self.assertEqual(forecast.slot_of("17:29"), "17:15")

    def test_fit_and_evaluate(self):
        rows = [{"date": d, "time": "17:00", "segment_id": "A", "occupied": occ, "capacity": 4, "source": "manual"}
                for d, occ in [("d1", 4), ("d2", 2), ("d3", 2)]]
        f = forecast.fit(rows)["A"]["17:00"]
        self.assertEqual((f["p_free"], f["free"], f["n"]), (0.67, 1.3, 3))
        ev = forecast.evaluate(rows)
        self.assertEqual((ev["held_out_day"], ev["n"]), ("d3", 1))

    def test_simulated_counts_within_capacity(self):
        segs = forecast.load_segments()["segments"]
        rows = forecast.simulate(segs, days=1)
        self.assertTrue(all(0 <= r["occupied"] <= r["capacity"] for r in rows))
        self.assertEqual(len(rows), len(segs) * len(forecast.SLOTS))

    def test_trips(self):
        rows = [{"group": "before", "entered_area": "16:41", "parked_at": "16:49", "found": "yes",
                 "first_choice_success": "na", "walk_min": "4"},
                {"group": "before", "entered_area": "16:40", "parked_at": "16:55", "found": "no",
                 "first_choice_success": "na", "walk_min": ""}]
        s = analyze_trips.summarise(rows)["before"]
        self.assertEqual((s["trips"], s["median_search_min"], s["no_space_found"]), (2, 8, 1))

    def test_parked_ignores_moving_and_outside(self):
        inside = lambda p: p[0] < 100
        still, moving, outside = [0, 0, 50, 50], [0, 60, 50, 90], [200, 0, 250, 50]
        later = [still, [60, 60, 110, 90], outside]
        self.assertEqual(count_vehicles.parked([still, moving, outside], later, inside), [still])

    def test_compare(self):
        model = [{"date": "d", "time": "16:00", "segment_id": "A", "occupied": "6", "source": "model"}]
        manual = [{"date": "d", "time": "16:00", "segment_id": "A", "occupied": "7"}]
        self.assertEqual(count_vehicles.compare_rows(model, manual), {"pairs": 1, "mae": 1.0, "exact": 0.0})


if __name__ == "__main__":
    unittest.main()
