#!/usr/bin/env bash
set -euo pipefail

UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_PATH="$UNIT_DIR/adaptive-control-room.service"
LAUNCHER_PATH="$HOME/.local/bin/openclaw-workspace"

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user stop adaptive-control-room.service >/dev/null 2>&1 || true
fi

rm -f "$UNIT_PATH" "$LAUNCHER_PATH"

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user daemon-reload >/dev/null 2>&1 || true
fi

echo "Integração openclaw-workspace removida."
