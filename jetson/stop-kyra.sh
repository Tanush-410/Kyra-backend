#!/usr/bin/env bash
# Stops everything start-kyra.sh started: the KYRA backend, its sidecar and mock OpenAI, Kyra-EtoE, the tag reader.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOGS="$ROOT/backend/.runtime/logs"
pkill -f "node src/server.js" 2>/dev/null
pkill -f "scripts/rehearse.mjs" 2>/dev/null
pkill -f "scripts/mock-openai.mjs" 2>/dev/null
pkill -f "kyra_sidecar" 2>/dev/null
if [ -f "$LOGS/kyra-etoe.pid" ]; then
  kill "$(cat "$LOGS/kyra-etoe.pid")" 2>/dev/null
  rm -f "$LOGS/kyra-etoe.pid"
fi
pkill -f "src.height.api.controller:app" 2>/dev/null
pkill -f fit_worker 2>/dev/null
pkill -f "nfc/main.py" 2>/dev/null
sleep 1
pgrep -af "server.js|kyra_sidecar|controller:app|fit_worker|mock-openai|nfc/main.py" || echo "all stopped"
