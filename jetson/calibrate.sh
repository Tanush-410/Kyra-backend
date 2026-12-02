#!/usr/bin/env bash
# A4 height calibration for Kyra-EtoE at the kiosk's resolution (1280x720 -> 720x1280 after ccw90),
# checked before it is installed: the current calibration is only replaced by a valid one.
#   ./jetson/calibrate.sh            camera 0
#   CAM=1 ./jetson/calibrate.sh      another camera index
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ETOE_DIR="${ETOE_DIR:-$HOME/KYRA/Kyra-EtoE}"
PY="${ETOE_PY:-$HOME/envs/main312/bin/python}"
CAM="${CAM:-0}"
OUT="$ETOE_DIR/config/height_calibration.json"            # where the calibration tool writes
USED="$ETOE_DIR/src/height/config/height_calibration.json" # where Kyra-EtoE's API reads

echo "== 1. Freeing the camera (stopping the mirror and Firefox)"
"$ROOT/jetson/stop-kyra.sh" >/dev/null 2>&1 || true
pkill firefox 2>/dev/null || true
sleep 2

echo "== 2. Calibrating (camera $CAM at 1280x720)"
echo "   Before SPACE: the floor spot near the BOTTOM of the picture, and room for a tall person above it."
echo "   Then: SPACE to freeze, draw the box around the A4 sheet, ENTER, wait for [SUCCESS], Q to quit."
BEFORE=$(stat -c %Y "$OUT" 2>/dev/null || echo 0)
cd "$ETOE_DIR"
# OpenCV's Qt window can crash while closing (segmentation fault on exit), after the file is saved: ignored.
"$PY" -X faulthandler "$ROOT/jetson/calibrate_1280.py" "$CAM" 2>&1 | grep -v -E "^(Extension modules|Current thread|  File .*logging)" || true
AFTER=$(stat -c %Y "$OUT" 2>/dev/null || echo 0)
if [ "$AFTER" -le "$BEFORE" ]; then
  echo "XX No new calibration was saved (did you press SPACE, draw the box and see [SUCCESS]?). Nothing changed."
  exit 1
fi

echo "== 3. Checking the new calibration (before installing it)"
"$PY" - "$OUT" <<'PY' || { echo "   The current calibration was left in place."; exit 1; }
import json, sys, datetime
c = json.load(open(sys.argv[1]))
problems = []
today = datetime.date.today().isoformat()
if not str(c.get("updated_at", "")).startswith(today): problems.append(f"updated_at is {c.get('updated_at')}, not today ({today})")
if c.get("rotation") != "ccw90": problems.append(f"rotation is {c.get('rotation')!r}, the kiosk needs 'ccw90'")
if list(c.get("frame_size") or []) != [720, 1280]: problems.append(f"frame_size is {c.get('frame_size')}, the kiosk sends 720x1280 photos")
ppc = c.get("pixels_per_cm") or 0
base = c.get("calibrated_base_y")
if not 1 <= ppc <= 20: problems.append(f"pixels_per_cm {ppc} looks wrong")
if base is None or not 0 < base < 1280: problems.append(f"calibrated_base_y {base} is outside the frame")
print(json.dumps(c, indent=2))
if ppc and base:
    tallest = (base - 15) / ppc
    print(f"   A4 sheet = {29.7 * ppc:.0f} px tall | feet at row {base} of 1280 | tallest person who fits: {tallest:.0f} cm")
    if tallest < 195:
        problems.append(f"only people up to {tallest:.0f} cm fit above the spot: move the camera back (A4 about 130-160 px) "
                        f"and aim it so the spot is near the bottom (row ~1150-1220)")
if problems:
    print("XX Calibration NOT OK:"); [print("   -", p) for p in problems]; sys.exit(1)
PY

echo "== 4. Installing it where Kyra-EtoE reads it (old one backed up)"
[ -f "$USED" ] && cp "$USED" "$HOME/height_calibration_backup_$(date +%Y%m%d_%H%M%S).json"
cp "$OUT" "$USED"
echo "OK calibration installed: $USED"
