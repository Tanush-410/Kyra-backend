#!/usr/bin/env bash
# One-time setup of the KYRA mirror (backend + sidecar + kiosk UI) on the Jetson AGX Xavier, next to the
# existing Kyra-EtoE measurement service. Safe to run again at any time.
#
#   ./jetson/setup-jetson.sh
#
# What it does:
#   1. Node 22 (installs a private copy in ~/.local if `node` is missing or older than 22)
#   2. Kyra-UI-V1/.env.local: browser camera, rotated ccw90 (upright 720x1280, as Kyra-EtoE's A4 calibration)
#   3. sidecar/.venv from the pyenv Python 3.12 that main312 already uses (separate packages, no conflict)
#   4. backend/.env: Kyra-EtoE on, sidecar without its own camera (the browser owns the camera)
#   5. ./setup.sh: Node packages, sidecar packages, AI models, kiosk UI build
#   6. jetson/requirements-jetson.txt over the sidecar's packages: mediapipe 0.10.18, which the Xavier's CPU
#      can run (the mediapipe 1.x ARM build needs "dotprod" instructions the Xavier lacks)
# It changes nothing in ~/KYRA/Kyra-EtoE or ~/KYRA/Kyra-UI-V1-master.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_VERSION="${NODE_VERSION:-v22.22.0}"
NODE_DIR="$HOME/.local/node-$NODE_VERSION-linux-arm64"
PY312="${PY312:-$HOME/.pyenv/versions/3.12.16/bin/python3.12}"
ETOE_URL="${ETOE_URL:-http://127.0.0.1:5055}"

say() { printf '\n\033[1m== %s\033[0m\n' "$1"; }
ok() { printf '  \033[32mok\033[0m  %s\n' "$1"; }
warn() { printf '  \033[33m!!\033[0m  %s\n' "$1"; }
die() { printf '  \033[31mXX\033[0m  %s\n' "$1"; exit 1; }

# KEY=value in an env file: replaced if present, appended if not.
set_env() {
  local file="$1" key="$2" value="$3"
  touch "$file"
  if grep -qE "^${key}=" "$file"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

say "0. Checks"
[ "$(uname -m)" = "aarch64" ] || warn "this script is written for the Jetson (aarch64); this machine is $(uname -m)"
AVAIL_MB=$(df -Pm "$ROOT" | awk 'NR==2 {print $4}')
if [ "$AVAIL_MB" -lt 2500 ]; then
  warn "only ${AVAIL_MB} MB free here; the setup needs about 1.5 GB (Node packages, Python packages, models)"
else
  ok "${AVAIL_MB} MB free"
fi
command -v curl >/dev/null || die "curl is missing: sudo apt-get install -y curl"

say "1. Node 22+"
node_major() { node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/'; }
if [ -x "$NODE_DIR/bin/node" ]; then
  export PATH="$NODE_DIR/bin:$PATH"
fi
if [ "$(node_major || echo 0)" -ge 22 ] 2>/dev/null; then
  ok "node $(node -v) ($(command -v node))"
else
  warn "node is missing or older than 22 ($(node -v 2>/dev/null || echo none)): installing $NODE_VERSION in $NODE_DIR"
  mkdir -p "$HOME/.local"
  TARBALL="node-$NODE_VERSION-linux-arm64.tar.xz"
  curl -fL "https://nodejs.org/dist/$NODE_VERSION/$TARBALL" -o "/tmp/$TARBALL"
  tar -xJf "/tmp/$TARBALL" -C "$HOME/.local"
  rm -f "/tmp/$TARBALL"
  export PATH="$NODE_DIR/bin:$PATH"
  if ! grep -q "$NODE_DIR/bin" "$HOME/.bashrc" 2>/dev/null; then
    printf '\n# Node for the KYRA mirror (jetson/setup-jetson.sh)\nexport PATH="%s/bin:$PATH"\n' "$NODE_DIR" >> "$HOME/.bashrc"
  fi
  ok "node $(node -v) installed (new terminals get it from ~/.bashrc)"
fi

say "2. Kiosk UI settings (Kyra-UI-V1/.env.local)"
UI_ENV="$ROOT/Kyra-UI-V1/.env.local"
set_env "$UI_ENV" VITE_CAMERA_SOURCE browser
set_env "$UI_ENV" VITE_CAMERA_ROTATE ccw90
# Standing on the A4-calibrated spot, a 150-190 cm visitor fills ~45-58% of the frame; 0.55 told most of
# them "Too far" and sent them off the spot (then their feet were cut off and the photo was refused).
set_env "$UI_ENV" VITE_MIN_BODY_HEIGHT 0.4
ok "browser camera, rotated ccw90 -> upright 720x1280; 'too far' below 40% of the frame ($UI_ENV)"

say "3. Sidecar Python 3.12 environment (sidecar/.venv)"
VENV="$ROOT/sidecar/.venv"
if [ -x "$VENV/bin/python" ]; then
  ok "exists: $("$VENV/bin/python" --version)"
else
  [ -x "$PY312" ] || die "Python 3.12 not found at $PY312 (set PY312=/path/to/python3.12 and run again)"
  "$PY312" -m venv "$VENV"
  ok "created from $("$PY312" --version) ($PY312)"
fi

say "4. Backend settings (backend/.env)"
BACKEND_ENV="$ROOT/backend/.env"
[ -f "$BACKEND_ENV" ] || cp "$ROOT/backend/.env.example" "$BACKEND_ENV"
set_env "$BACKEND_ENV" ETOE_ENABLED true
set_env "$BACKEND_ENV" ETOE_URL "$ETOE_URL"
set_env "$BACKEND_ENV" CAMERA false
set_env "$BACKEND_ENV" SIDECAR_SPAWN auto
chmod 600 "$BACKEND_ENV"
ok "Kyra-EtoE on ($ETOE_URL), sidecar camera off (the browser takes the photo)"
if grep -qE '^OPENAI_API_KEY=(your_openai_api_key_here)?$' "$BACKEND_ENV"; then
  warn "no OpenAI key yet: start with ./jetson/start-kyra.sh (free rehearsal). Add OPENAI_API_KEY=sk-... to backend/.env later."
fi

say "5. Packages, models and the kiosk UI build (./setup.sh)"
export PIP_NO_CACHE_DIR=1   # the eMMC is small: don't keep a pip cache
"$ROOT/setup.sh" || warn "setup.sh reported problems (see above). Fix them and run this script again."

say "6. Sidecar packages the Xavier's CPU can run (jetson/requirements-jetson.txt)"
# setup.sh installs mediapipe 1.x, whose ARM build needs CPU instructions (dotprod) the Xavier lacks.
"$VENV/bin/python" -m pip install -q -r "$ROOT/jetson/requirements-jetson.txt"
(cd "$ROOT" && "$VENV/bin/python" - <<'PY') || die "the sidecar's packages don't load on this CPU (see above)"
from pathlib import Path
import cv2, mediapipe, numpy
from mediapipe.tasks.python import BaseOptions, vision
pose = Path("sidecar/models/pose_landmarker_full.task")
print(f"  mediapipe {mediapipe.__version__} | opencv {cv2.__version__} | numpy {numpy.__version__}")
if pose.exists():
    vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(base_options=BaseOptions(model_asset_path=str(pose)))).close()
    print("  pose model loads on this CPU")
PY
ok "sidecar runs on mediapipe 0.10.18 (Xavier-compatible)"

say "Done"
cat <<EOF
  Start everything:   ./jetson/start-kyra.sh          (free rehearsal, no OpenAI key needed)
                      ./jetson/start-kyra.sh start    (real OpenAI, needs OPENAI_API_KEY in backend/.env)
  Stop everything:    ./jetson/stop-kyra.sh
EOF
