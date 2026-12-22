#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Ensure all shell scripts are executable
chmod +x "$ROOT_DIR/zenophone.sh" \
  "$ROOT_DIR/.devcontainer/post-create.sh" \
  "$ROOT_DIR/builder/build-image.sh" \
  "$ROOT_DIR/vm/vm.sh" \
  "$ROOT_DIR/scripts/phone.sh" \
  "$ROOT_DIR/scripts/post-boot.sh" \
  "$ROOT_DIR/scripts/doctor.sh" \
  "$ROOT_DIR/scripts/join-node.sh" \
  "$ROOT_DIR/panels/attach-webrtc-agent.sh"

# Create .env from example if missing
if [[ ! -f "$ROOT_DIR/.env" ]]; then
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
fi

# Grant /dev/kvm access for QEMU KVM acceleration
if [[ -e /dev/kvm ]]; then
  sudo chmod 666 /dev/kvm || true
  echo "[ZenoPhone] /dev/kvm detected and ready for hardware-accelerated mini-VM."
else
  echo "[ZenoPhone] WARNING: /dev/kvm not found. QEMU will fall back to slower software emulation."
fi

mkdir -p "$ROOT_DIR/.zenophone/vm" "$ROOT_DIR/.zenophone/webrtc-data" "$ROOT_DIR/.zenophone/snapshots"

# Pre-install & build ZenoPhone Studio UI + Control Plane + MCP Server if Node 22+ is available
if command -v node >/dev/null 2>&1; then
  echo "[ZenoPhone] Installing & building ZenoPhone Studio v2.0 (headless server workspaces)..."
  npm install -w @zenophone/control-plane -w @zenophone/web -w @zenophone/node-agent --no-audit --no-fund && npm run build || true
fi

cat <<'EOF'

============================================================
  ZenoPhone Studio v2.0 Ready!
============================================================
  Quick Start:
    ./zenophone.sh doctor        # Check KVM, Docker, Node 22, disk & RAM
    ./zenophone.sh up            # Boot KVM VM + Redroid 12 + ZenoPhone Studio (:3000)
    ./zenophone.sh studio start  # Launch/restart Studio UI + /mcp Server (:3000)
    ./zenophone.sh status        # View running phones, Studio UI & MCP URLs
============================================================

EOF
