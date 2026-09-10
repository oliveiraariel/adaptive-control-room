#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
BIN_DIR="$HOME/.local/bin"
UNIT_PATH="$UNIT_DIR/adaptive-control-room.service"
LAUNCHER_PATH="$BIN_DIR/openclaw-workspace"

require_command() {
  local name="$1"
  if ! command -v "$name" >/dev/null 2>&1; then
    echo "Erro: comando '$name' não encontrado." >&2
    exit 1
  fi
}

systemd_quote() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  printf '"%s"' "$value"
}

require_command systemctl
require_command node
require_command openclaw

if ! systemctl --user show-environment >/dev/null 2>&1; then
  echo "Erro: systemd --user não está disponível nesta sessão." >&2
  exit 1
fi

NODE_BIN="$(command -v node)"
SERVER_PATH="$ROOT/src/server.js"

if [[ ! -f "$SERVER_PATH" ]]; then
  echo "Erro: src/server.js não encontrado em '$ROOT'." >&2
  exit 1
fi

mkdir -p "$UNIT_DIR" "$BIN_DIR"

NODE_Q="$(systemd_quote "$NODE_BIN")"
SERVER_Q="$(systemd_quote "$SERVER_PATH")"

cat > "$UNIT_PATH" <<EOF
[Unit]
Description=Adaptive Control Room
After=network.target

[Service]
Type=simple
ExecStart=$NODE_Q $SERVER_Q
Environment=PORT=8787
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF

# server.js resolves its application root from import.meta.url, so a
# WorkingDirectory directive is unnecessary. Avoiding it also keeps paths with
# spaces (for example "Área de trabalho") valid across systemd versions.
if command -v systemd-analyze >/dev/null 2>&1; then
  systemd-analyze --user verify "$UNIT_PATH" >/dev/null
fi

install -m 0755 "$ROOT/scripts/openclaw-workspace" "$LAUNCHER_PATH"
systemctl --user daemon-reload

cat <<EOF
Adaptive Control Room integrado ao workspace do OpenClaw.

Instalado:
- serviço: $UNIT_PATH
- comando: $LAUNCHER_PATH

O serviço NÃO foi habilitado para iniciar no login.
Ele será iniciado sob demanda por:

  openclaw-workspace

Esse comando abre o Adaptive Control Room e o Dashboard oficial do OpenClaw.
EOF

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    cat <<EOF

Aviso: $BIN_DIR não está no PATH desta sessão.
Até o próximo login, você pode usar:

  $LAUNCHER_PATH
EOF
    ;;
esac
