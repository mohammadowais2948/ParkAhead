"""Count parked vehicles on one curb segment in a recorded clip, and compare with manual counts.

  # 1) count: one row every --every seconds, appended to data/observations.csv (source=model)
  python tools/count_vehicles.py count --clip clips/segA.mp4 --segment A --capacity 10 \
      --start "2026-11-01 16:00" --roi "100,400 900,380 950,470 80,500" --every 60 --preview roi.jpg

  # 2) compare with the team's manual counts (templates/manual_counts.csv format)
  python tools/count_vehicles.py compare --manual data/manual_counts.csv

A vehicle counts as parked if its bottom-centre is inside the ROI polygon and
it is still there (IoU > 0.6) one second later, so passing cars are ignored.
Needs: pip install ultralytics opencv-python (yolov8n.pt downloads on first run).
"""
import argparse, csv
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OBS = ROOT / "data/observations.csv"
VEHICLES = {2, 3, 5, 7}  # COCO: car, motorcycle, bus, truck


def iou(a, b):
    x1, y1, x2, y2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, x2 - x1) * max(0, y2 - y1)
    area = lambda r: (r[2] - r[0]) * (r[3] - r[1])
    return inter / (area(a) + area(b) - inter + 1e-9)


def parked(now, later, inside):
    """Boxes in `now` whose bottom-centre is inside the ROI and that barely moved in `later`."""
    return [b for b in now if inside(((b[0] + b[2]) / 2, b[3])) and any(iou(b, c) > 0.6 for c in later)]


def count(args):
    import cv2, numpy as np
    from ultralytics import YOLO
    model = YOLO(args.model)
    poly = np.array([[int(v) for v in p.split(",")] for p in args.roi.split()], np.int32)
    inside = lambda pt: cv2.pointPolygonTest(poly, (float(pt[0]), float(pt[1])), False) >= 0
    cap = cv2.VideoCapture(args.clip)
    if not cap.isOpened():
        raise SystemExit(f"Cannot open {args.clip}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 25
    total = cap.get(cv2.CAP_PROP_FRAME_COUNT) / fps
    start = datetime.strptime(args.start, "%Y-%m-%d %H:%M")

    def boxes_at(sec):
        cap.set(cv2.CAP_PROP_POS_MSEC, sec * 1000)
        ok, frame = cap.read()
        if not ok:
            return None, None
        r = model(frame, conf=args.conf, verbose=False)[0]
        return frame, [b.xyxy[0].tolist() for b in r.boxes if int(b.cls) in VEHICLES]

    rows, sec = [], 0.0
    while sec + 1 < total:
        frame, now = boxes_at(sec)
        _, later = boxes_at(sec + 1)
        if now is None or later is None:
            break
        found = parked(now, later, inside)
        t = start + timedelta(seconds=sec)
        rows.append({"date": t.strftime("%Y-%m-%d"), "time": t.strftime("%H:%M"), "segment_id": args.segment,
                     "occupied": min(len(found), args.capacity), "capacity": args.capacity, "source": "model"})
        print(rows[-1]["time"], len(found))
        if args.preview and sec == 0:  # check the ROI is on the right curb before trusting counts
            cv2.polylines(frame, [poly], True, (0, 255, 255), 2)
            for b in found:
                cv2.rectangle(frame, (int(b[0]), int(b[1])), (int(b[2]), int(b[3])), (0, 200, 0), 2)
            cv2.imwrite(args.preview, frame)
        sec += args.every
    new = not OBS.exists() or OBS.stat().st_size == 0
    with open(OBS, "a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, ["date", "time", "segment_id", "occupied", "capacity", "source"])
        if new:
            w.writeheader()
        w.writerows(rows)
    print(f"{len(rows)} rows appended to {OBS}")


def compare_rows(model_rows, manual_rows):
    """Match on date+time+segment; return mean absolute error and exact-match rate."""
    m = {(r["date"], r["time"], r["segment_id"]): int(r["occupied"]) for r in model_rows if r["source"] == "model"}
    pairs = [(m[k], int(r["occupied"])) for r in manual_rows
             if (k := (r["date"], r["time"], r["segment_id"])) in m]
    if not pairs:
        return None
    return {"pairs": len(pairs), "mae": round(sum(abs(a - b) for a, b in pairs) / len(pairs), 2),
            "exact": round(sum(a == b for a, b in pairs) / len(pairs), 2)}


def compare(args):
    read = lambda p: list(csv.DictReader(open(p, newline="", encoding="utf-8")))
    res = compare_rows(read(OBS), read(args.manual))
    print(res or "No matching date/time/segment rows between model and manual counts.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("count")
    c.add_argument("--clip", required=True); c.add_argument("--segment", required=True)
    c.add_argument("--capacity", type=int, required=True)
    c.add_argument("--start", required=True, help='clip start time, "YYYY-MM-DD HH:MM"')
    c.add_argument("--roi", required=True, help='polygon "x,y x,y x,y ..." around the curb lane')
    c.add_argument("--every", type=float, default=60, help="seconds between counts")
    c.add_argument("--conf", type=float, default=0.35)
    c.add_argument("--model", default="yolov8n.pt")
    c.add_argument("--preview", help="save first frame with ROI + detections to this image")
    k = sub.add_parser("compare"); k.add_argument("--manual", required=True)
    a = ap.parse_args()
    count(a) if a.cmd == "count" else compare(a)
