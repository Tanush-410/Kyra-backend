#!/usr/bin/env bash
# Starts the KYRA mirror on the Jetson:
#   1. Kyra-EtoE (A4 height, Monk Skin Tone, HMR fit) on 127.0.0.1:5055, in the background
#   2. the KYRA backend on :3000, which starts the sidecar itself and serves the kiosk UI
#   (and the Kyra tag reader, when backend/.env has NFC_TAGS=true and NFC_READER_ON_JETSON=true)
# Then open the "Kiosk UI" link it prints (npm run links) in Firefox, started with MOZ_WEBGL_FORCE_EGL=1.
#
#   ./jetson/start-kyra.sh            free rehearsal (fake OpenAI, no key, no cost)
#   ./jetson/start-kyra.sh start      the real thing (OPENAI_API_KEY in backend/.env)
#
# Ctrl+C stops the backend and the sidecar, and Kyra-EtoE if this script started it.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:-rehearse}"
case "$MODE" in rehearse | start) ;; *) echo "usage: $0 [rehearse|start]"; exit 2 ;; esac

ETOE_DIR="${ETOE_DIR:-$HOME/KYRA/Kyra-EtoE}"
ETOE_PY="${ETOE_PY:-$HOME/envs/main312/bin/python}"
export HMR_PYTHON="${HMR_PYTHON:-$HOME/envs/hmr38/bin/python}"
ETOE_PORT="${ETOE_PORT:-5055}"
LOGS="$ROOT/backend/.runtime/logs"
mkdir -p "$LOGS"

NODE_DIR="$HOME/.local/node-v22.22.0-linux-arm64"
[ -x "$NODE_DIR/bin/node" ] && export PATH="$NODE_DIR/bin:$PATH"

# Full CPU and GPU clocks (reset at every reboot). Asks for the sudo password once.
if command -v jetson_clocks >/dev/null 2>&1; then
  sudo jetson_clocks || echo "!! jetson_clocks failed (continuing)"
fi

# ---- 1. Kyra-EtoE ----
STARTED_ETOE=""
if curl -s --max-time 2 "http://127.0.0.1:$ETOE_PORT/health" >/dev/null; then
  echo "== Kyra-EtoE already running on :$ETOE_PORT"
else
  [ -x "$ETOE_PY" ] || { echo "XX $ETOE_PY not found (set ETOE_PY)"; exit 1; }
  [ -d "$ETOE_DIR/src/height/api" ] || { echo "XX Kyra-EtoE not found at $ETOE_DIR (set ETOE_DIR)"; exit 1; }
  echo "== Starting Kyra-EtoE on :$ETOE_PORT (log: $LOGS/kyra-etoe.log)"
  # KYRA_ROTATE=none: the browser already sends upright photos.
  (cd "$ETOE_DIR" && KYRA_ROTATE=none nohup "$ETOE_PY" -m uvicorn src.height.api.controller:app \
    --host 127.0.0.1 --port "$ETOE_PORT" > "$LOGS/kyra-etoe.log" 2>&1 & echo $! > "$LOGS/kyra-etoe.pid")
  STARTED_ETOE="$(cat "$LOGS/kyra-etoe.pid")"
  printf '   waiting for the fit worker'
  for _ in $(seq 1 90); do
    HEALTH="$(curl -s --max-time 2 "http://127.0.0.1:$ETOE_PORT/health" || true)"
    case "$HEALTH" in *ready*) break ;; esac
    if ! kill -0 "$STARTED_ETOE" 2>/dev/null; then
      echo; echo "XX Kyra-EtoE stopped. Last lines of its log:"; tail -20 "$LOGS/kyra-etoe.log"; exit 1
    fi
    printf '.'; sleep 2
  done
  echo; echo "   $(curl -s --max-time 2 "http://127.0.0.1:$ETOE_PORT/health" || echo 'no answer yet (see the log)')"
fi

# ---- 1b. Kyra tag reader on this Jetson (nfc/README.md) ----
# Only with NFC_TAGS=true and NFC_READER_ON_JETSON=true in backend/.env (a reader on a Raspberry Pi runs there).
envval() { grep -E "^$1=" "$ROOT/backend/.env" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"' || true; }
STARTED_NFC=""
if [ "$(envval NFC_TAGS)" = "true" ] && [ "$(envval NFC_READER_ON_JETSON)" = "true" ]; then
  NFC_PY="${NFC_PY:-python3}"
  echo "== Starting the Kyra tag reader (log: $LOGS/kyra-nfc.log)"
  NFC_TOKEN_FILE="$ROOT/backend/.runtime/secrets.json" NFC_DEVICE_TOKEN="$(envval NFC_DEVICE_TOKEN)" \
  NFC_READER="$(envval NFC_READER)" NFC_INTERFACE="$(envval NFC_INTERFACE)" NFC_I2C_BUS="$(envval NFC_I2C_BUS)" \
  NFC_SERIAL_PORT="$(envval NFC_SERIAL_PORT)" \
  NFC_PUBLIC_BASE_URL="$(envval NFC_PUBLIC_BASE_URL)" KYRA_BACKEND_URL="http://127.0.0.1:$(envval PORT | grep . || echo 3000)" \
    nohup "$NFC_PY" "$ROOT/nfc/main.py" > "$LOGS/kyra-nfc.log" 2>&1 &
  STARTED_NFC=$!
fi

cleanup() {
  if [ -n "$STARTED_NFC" ] && kill -0 "$STARTED_NFC" 2>/dev/null; then
    echo "== Stopping the Kyra tag reader"
    kill "$STARTED_NFC" 2>/dev/null || true
  fi
  if [ -n "$STARTED_ETOE" ] && kill -0 "$STARTED_ETOE" 2>/dev/null; then
    echo "== Stopping Kyra-EtoE"
    kill "$STARTED_ETOE" 2>/dev/null || true
    pkill -f fit_worker 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# ---- 2. KYRA backend (+ sidecar, + kiosk UI at /Kyra-UI-V1/) ----
echo "== Starting the KYRA backend ($MODE). In a second terminal: cd $ROOT/backend && npm run links"
cd "$ROOT/backend"
npm run "$MODE"
