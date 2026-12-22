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

mkdir -p "$ROOT_DIR/.zenophone/vm" "$ROOT_DIR/.zenophone/webrtc-data"

cat <<'EOF'

============================================================
  ZenoPhone (Full Modified Redroid Android 12) Ready!
============================================================
  Quick Start:
    ./zenophone.sh doctor   # Check KVM, Docker, disk & RAM
    ./zenophone.sh up       # Boot KVM VM + Redroid 12 + Web Panels
    ./zenophone.sh status   # View running phones & panel URLs

  Browser Panels (open from Codespaces Ports tab):
    - Port 8000 : ws-scrcpy (Best for Codespaces HTTPS)
    - Port 8443 : ScrcpyOverWebRTC (admin / admin123)
============================================================

EOF
