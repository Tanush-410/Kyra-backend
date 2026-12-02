# KYRA mirror on the Jetson AGX Xavier, with Kyra-EtoE

This repo (backend, camera sidecar, kiosk UI) running on the Jetson, with **Kyra-EtoE as the measurement
engine**: the A4-calibrated height, the Monk Skin Tone (MST) and the HMR body measurements come from Kyra-EtoE,
everything else (outfit design and try-on, the new screens) from this repo.

## How the pieces fit

```
Firefox (kiosk UI, http://localhost:3000/Kyra-UI-V1/)
  │  browser camera, rotated ccw90 → upright 720x1280 photo after the 3-2-1
  ▼
KYRA backend (Node, :3000)  ── POST /api/v2/sessions {imageDataUrl}
  ├─► sidecar (Python 3.12, :8765, CAMERA=false): undertone, cut-out and face for the try-on
  ├─► Kyra-EtoE (main312 + hmr38, :5055): A4 height, MST, HMR body measurements
  └─► OpenAI (or the free rehearsal mock): outfit design, try-on images
        ▼
  profile: height = Kyra-EtoE's, skin depth = from MST, undertone = sidecar's, kyraEtoe = { mst, fit }
        ▼
  Skin Tone screen: "Monk n" chip · Fit Analysis screen: chest, waist, hips (hover the outlines)
```

If Kyra-EtoE is down or refuses a photo, the visit carries on with the sidecar's readings (logged as a warning).

## What changed in this repo (jetson patch)

| File | Change |
|---|---|
| `backend/src/lib/etoe.js` (new) | Kyra-EtoE client: multipart upload to `/analyze`, MST 1–10 → skin depth, answer normalised |
| `backend/src/lib/mirror.js` | Uploads are measured by Kyra-EtoE alongside the sidecar; its height, MST depth and body measurements go into the profile |
| `backend/src/config.js`, `backend/src/app.js`, `backend/.env.example` | `ETOE_ENABLED` (default off), `ETOE_URL`, `ETOE_TIMEOUT_MS`; `/health` shows Kyra-EtoE |
| `backend/test/*` | 4 tests: mapping, measured upload, Kyra-EtoE down or refusing, off by default |
| `Kyra-UI-V1/src/lib/mediapipeDelegate.js` (new) | MediaPipe GPU only on real hardware WebGL; CPU on software WebGL (Firefox on the Jetson), which otherwise froze the page |
| `Kyra-UI-V1/src/context/HandTrackingContext.jsx` | That delegate check, hand model paced to ~15/s (gestures are timed in ms, unaffected), cursor glides every frame, hover only touched when it changes |
| `Kyra-UI-V1/src/hooks/useBodyScan.js` | Same delegate check; pose paced to ~10/s |
| `Kyra-UI-V1/src/context/CameraContext.jsx` | Browser camera asks for 1280x720 and rotates it (`VITE_CAMERA_ROTATE`, default none) |
| `Kyra-UI-V1/src/lib/colourRoles.js`, `screens/results/SkinToneScreen.jsx` | "Monk n" chip with the MST swatch |
| `Kyra-UI-V1/src/lib/fitLevers.js`, `screens/results/FitAnalysisScreen.jsx` | Chest, waist and hips outlines show the HMR measurements; the first note lists them |
| `Kyra-UI-V1/src/dev/ComponentPreview.jsx` | Previews `skin-tone-mst` and `fit-measured` |
| `Kyra-UI-V1/src/context/HandTrackingContext.jsx` (on 779a420) | Restores `endHold`, which 779a420 removed but still calls (hand tracking stopped at the first frame without a hand); the dragged picture glides every frame |
| `Kyra-UI-V1/src/hooks/useBodyScan.js`, `screens/onboarding/HoldStillScreen.jsx` | `VITE_MIN_BODY_HEIGHT` ("too far" threshold; 0.4 on the Jetson); after a refused photo, "Let's try that again" and a new scan |
| `jetson/*` | This guide; setup, start, stop and calibration scripts; Xavier sidecar packages |

Kyra-EtoE itself is unchanged, and so is the old UI in `~/KYRA/Kyra-UI-V1-master`: the old system still runs
exactly as before.

## Setup (once)

```bash
cd ~/KYRA
git clone https://github.com/Tanush-410/Kyra-backend.git
cd Kyra-backend
git checkout 779a420                    # the commit this patch was made for (NFC Kyra Tags, pick and drop)
git apply --check ~/Downloads/kyra-jetson-integration.patch && git apply ~/Downloads/kyra-jetson-integration.patch
chmod +x jetson/*.sh setup.sh
./jetson/setup-jetson.sh
```

`setup-jetson.sh` installs Node 22 in `~/.local` if needed, creates `sidecar/.venv` from the pyenv Python 3.12,
writes `Kyra-UI-V1/.env.local` (browser camera, ccw90) and `backend/.env` (Kyra-EtoE on, sidecar camera off),
then runs the repo's own `./setup.sh` (packages, models, UI build). It needs internet and about 1.5 GB.

## Every time

```bash
cd ~/KYRA/Kyra-backend
./jetson/start-kyra.sh                  # Kyra-EtoE + backend (+ sidecar), free rehearsal
# second terminal:
cd ~/KYRA/Kyra-backend/backend && npm run links      # copy the "Kiosk UI" link (it carries the token)
pkill firefox; MOZ_WEBGL_FORCE_EGL=1 firefox "<the Kiosk UI link>" &
```

Allow the camera when Firefox asks (tick "Remember"). Stop with Ctrl+C, or `./jetson/stop-kyra.sh`.

With an OpenAI key: put `OPENAI_API_KEY=sk-...` in `backend/.env` and run `./jetson/start-kyra.sh start`.

## Checks

| What | How | Good |
|---|---|---|
| Kyra-EtoE | `curl -s localhost:5055/health` | fit worker ready |
| Backend | `curl -s localhost:3000/health` | `kyraEtoe` shows its health, `sidecar.camera` is `disabled` |
| Delegate | Firefox console | `[mediapipe] delegate CPU (software WebGL…)`, `[hand] delegate: CPU` |
| Camera | console: `document.querySelector('video').videoWidth + 'x' + document.querySelector('video').videoHeight` | `720x1280` |
| Speed | console: `window.__kyraHandStats`, `window.__kyraPose` | `avgMs` ~50 or less |
| Measurements | backend log after a scan | `Kyra-EtoE measured the photo` with `heightCm`, `mst`, `fit: true` |

## Kyra-EtoE on a Mac (development)

Height and Monk Skin Tone run on an Apple-silicon Mac too; the body measurements (HMR, Python 3.7 +
TensorFlow 1.15) don't, so leave `HMR_PYTHON` unset and Kyra-EtoE answers without them. Versions that work
(Python 3.12, checked 2 Dec 2026): the skin module needs OpenCV's **contrib** build (`cv2.mcc`) and the height
module MediaPipe's `mp.solutions`, which newer MediaPipe releases removed.

```bash
cd Kyra-EtoE
python3.12 -m venv .venv
.venv/bin/pip install fastapi uvicorn python-multipart scikit-image "mediapipe==0.10.21" "tifffile<2024.9"
KYRA_ROTATE=none .venv/bin/uvicorn src.height.api.controller:app --host 127.0.0.1 --port 5055
# backend: ETOE_ENABLED=true ETOE_URL=http://127.0.0.1:5055 (used for uploaded photos, i.e. the browser camera)
```

The height calibration file is the Jetson camera's, so heights on another camera come back flagged unreliable,
and the mirror then ignores them (it uses Kyra-EtoE's height only when Kyra-EtoE calls it reliable).

## Recalibrating the height (A4 sheet)

```bash
cd ~/KYRA/Kyra-backend
./jetson/calibrate.sh            # CAM=1 ./jetson/calibrate.sh for another camera index
```

It stops the mirror and Firefox (they hold the camera), runs Kyra-EtoE's own A4 calibration with the camera at
**1280x720** (`jetson/calibrate_1280.py`: OpenCV would otherwise open it at 640x480, while the browser's photos
are 1280x720), then checks the result **before** installing it in `src/height/config/`: today's date, `ccw90`,
`frame_size [720, 1280]`, and room above the spot for people up to 195 cm. A failing check leaves the current
calibration in place. OpenCV's window can crash while closing ("Segmentation fault" after `[SUCCESS]`): harmless,
the file is already saved. Each camera (Pi camera, Logitech Brio...) needs its own calibration.

## Kyra tags (NFC)

Off by default (`NFC_TAGS=false`). No tag screen: after "I'm done", a blank tag held to the reader gets
`https://kyra.style/c/<session id>` (130 characters), and a written tag tapped again opens its page on the idle
mirror. The reader is a PN532 on the I2C pins (1 3.3V, 3 SDA, 5 SCL, 6 GND), on this Jetson (`NFC_READER_ON_JETSON=true`: `start-kyra.sh` starts it,
log `backend/.runtime/logs/kyra-nfc.log`) or on a Raspberry Pi. Setup, wiring and a no-hardware test:
`nfc/README.md`.

## Known limits

- **Voice search** needs the browser's speech service, which Firefox doesn't have. The edit screens offer
  presets for visitors who'd rather not speak.
- **OpenAI** (outfit design, try-on images) needs a key and internet; without one, use the rehearsal.
- The sidecar runs without the camera here, so its live guidance, presence ("Still here?" from the camera) and
  gesture features are off; the browser's own pose check guides the visitor instead.
