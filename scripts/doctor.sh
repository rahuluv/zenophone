#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
fi

ok()   { echo "  [OK]   $1"; }
warn() { echo "  [WARN] $1"; }
fail() { echo "  [FAIL] $1"; }

echo "============================================================"
echo " ZenoPhone System Doctor"
echo "============================================================"

echo "[1] Host Resources:"
echo "  OS     : $(uname -srm)"
echo "  CPUs   : $(nproc 2>/dev/null || echo unknown)"
echo "  RAM    : $(free -h 2>/dev/null | awk '/Mem:/ {print $3 " used / " $2 " total"}' || echo unknown)"
echo "  Disk   : $(df -h "$ROOT_DIR" 2>/dev/null | awk 'NR==2 {print $4 " free / " $2 " total (" $5 " used)"}' || echo unknown)"

echo "[2] Virtualization & Kernel:"
if [[ -e /dev/binder || -d /dev/binderfs ]]; then
  ok "Host kernel has native binder support (can run Redroid directly without VM)"
else
  warn "Host kernel lacks binder_linux (normal on GitHub Codespaces -> KVM mini-VM will provide binder_linux)"
fi

if [[ -e /dev/kvm ]]; then
  if [[ -r /dev/kvm && -w /dev/kvm ]]; then
    ok "/dev/kvm is present and accessible (fast hardware-accelerated KVM VM)"
  else
    warn "/dev/kvm exists but needs permissions (run: sudo chmod 666 /dev/kvm)"
  fi
else
  fail "/dev/kvm not found (QEMU will run very slowly in software mode)"
fi

echo "[3] Required Tools:"
for cmd in qemu-system-x86_64 qemu-img cloud-localds docker adb ssh curl jq; do
  if command -v "$cmd" >/dev/null 2>&1; then
    ok "$cmd"
  else
    fail "$cmd is missing"
  fi
done

echo "[4] Docker Daemon:"
if docker info >/dev/null 2>&1; then
  ok "Docker daemon reachable on host"
else
  fail "Docker daemon not running (check Docker-in-Docker feature in Codespaces)"
fi

echo "[5] KVM Mini-VM & Phones:"
"$ROOT_DIR/vm/vm.sh" status || true

echo "[6] Active ADB Devices:"
if command -v adb >/dev/null 2>&1; then
  adb devices -l 2>/dev/null | sed 's/^/  /'
fi

echo "[7] Browser Control Panels:"
if docker ps --format '{{.Names}} {{.Status}}' 2>/dev/null | grep -E 'zenophone-(ws-scrcpy|webrtc)' | sed 's/^/  /'; then
  :
else
  echo "  (No panels running yet -> run './zenophone.sh up')"
fi
echo "============================================================"
