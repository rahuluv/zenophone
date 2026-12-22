#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ZenoPhone 1-Line Remote Node Installer & Joiner
# Works on: Oracle Cloud ARM64 (Ubuntu 22.04/24.04), Ubuntu/Debian Docker VPS,
#           and Real-Phone USB/Wi-Fi Bridges.
# ==============================================================================

HUB_WS=""
NODE_TOKEN=""
MODE="docker-native"
INSTALL_DIR="${HOME}/zenophone-node"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --hub) HUB_WS="$2"; shift 2 ;;
    --token) NODE_TOKEN="$2"; shift 2 ;;
    --mode) MODE="$2"; shift 2 ;;
    --dir) INSTALL_DIR="$2"; shift 2 ;;
    *) echo "Unknown argument: $1"; exit 1 ;;
  esac
done

if [[ -z "$HUB_WS" || -z "$NODE_TOKEN" ]]; then
  echo "Usage: $0 --hub wss://<hub>/ws/agent --token <NODE_TOKEN> [--mode oracle-arm64|docker-native|real-bridge]"
  exit 1
fi

echo "============================================================"
echo " ZenoPhone Node Joiner"
echo "  Hub  : ${HUB_WS}"
echo "  Mode : ${MODE}"
echo "  Arch : $(uname -m)"
echo "============================================================"

if [[ "$MODE" == "oracle-arm64" || "$MODE" == "docker-native" ]]; then
  echo "[1/4] Installing Docker, ADB, Node.js 22, and binder_linux kernel modules..."
  sudo apt-get update -y
  sudo apt-get install -y --no-install-recommends curl git ca-certificates gnupg docker.io android-tools-adb

  if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]]; then
    sudo mkdir -p /etc/apt/keyrings
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | sudo gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
    echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" | sudo tee /etc/apt/sources.list.d/nodesource.list >/dev/null
    sudo apt-get update -y
    sudo apt-get install -y nodejs
  fi

  sudo systemctl enable --now docker
  sudo usermod -aG docker "$USER" || true

  if ! modinfo binder_linux >/dev/null 2>&1; then
    sudo apt-get install -y "linux-modules-extra-$(uname -r)" || true
  fi
  echo "binder_linux" | sudo tee /etc/modules-load.d/redroid.conf >/dev/null
  echo 'options binder_linux devices="binder,hwbinder,vndbinder"' | sudo tee /etc/modprobe.d/redroid.conf >/dev/null
  sudo modprobe binder_linux devices="binder,hwbinder,vndbinder" || true
  sudo chmod 0666 /dev/binder /dev/hwbinder /dev/vndbinder 2>/dev/null || true
fi

echo "[2/4] Cloning/updating ZenoPhone repository in ${INSTALL_DIR}..."
if [[ -d "$INSTALL_DIR/.git" ]]; then
  git -C "$INSTALL_DIR" pull --ff-only
else
  git clone --depth=1 https://github.com/rahuluv/zenophone.git "$INSTALL_DIR"
fi

echo "[3/4] Installing & building @zenophone/node-agent..."
cd "$INSTALL_DIR"
npm install --workspace=@zenophone/node-agent
npm run build -w @zenophone/node-agent

echo "[4/4] Creating systemd service (zenophone-agent)..."
SERVICE_FILE="/etc/systemd/system/zenophone-agent.service"
if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
  sudo tee "$SERVICE_FILE" >/dev/null <<EOF
[Unit]
Description=ZenoPhone Remote Compute & Real-Device Node Agent
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
User=${USER}
WorkingDirectory=${INSTALL_DIR}
Environment=ZENOPHONE_HUB_WS=${HUB_WS}
Environment=ZENOPHONE_NODE_TOKEN=${NODE_TOKEN}
Environment=ZENOPHONE_AGENT_MODE=${MODE}
ExecStart=$(command -v node) ${INSTALL_DIR}/apps/node-agent/dist/index.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
  sudo systemctl daemon-reload
  sudo systemctl enable --now zenophone-agent
  echo "============================================================"
  echo " SUCCESS! Node joined ZenoPhone Hub as systemd service."
  echo " Check logs: sudo journalctl -u zenophone-agent -f"
  echo "============================================================"
else
  echo "Starting zenophone-agent in foreground..."
  ZENOPHONE_HUB_WS="$HUB_WS" ZENOPHONE_NODE_TOKEN="$NODE_TOKEN" ZENOPHONE_AGENT_MODE="$MODE" \
    node "$INSTALL_DIR/apps/node-agent/dist/index.js"
fi

