#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -f "$ROOT_DIR/.env" && -f "$ROOT_DIR/.env.example" ]]; then
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
fi
if [[ -f "$ROOT_DIR/.env" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
fi

WS_SCRCPY_PORT="${WS_SCRCPY_PORT:-8000}"
WEBRTC_PORT="${WEBRTC_PORT:-8443}"

compose_cmd() {
  if docker compose version >/dev/null 2>&1; then
    docker compose -f "$ROOT_DIR/panels/docker-compose.yml" --env-file "$ROOT_DIR/.env" "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose -f "$ROOT_DIR/panels/docker-compose.yml" --env-file "$ROOT_DIR/.env" "$@"
  else
    echo "ERROR: Neither 'docker compose' nor 'docker-compose' is available."
    exit 1
  fi
}

print_urls() {
  local ws_url webrtc_url
  if [[ -n "${CODESPACE_NAME:-}" && -n "${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-}" ]]; then
    ws_url="https://${CODESPACE_NAME}-${WS_SCRCPY_PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
    webrtc_url="https://${CODESPACE_NAME}-${WEBRTC_PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
  else
    ws_url="http://localhost:${WS_SCRCPY_PORT}"
    if [[ "${WEBRTC_USE_TLS:-false}" == "true" ]]; then
      webrtc_url="https://localhost:${WEBRTC_PORT}"
    else
      webrtc_url="http://localhost:${WEBRTC_PORT}"
    fi
  fi

  cat <<EOF

============================================================
  ZenoPhone Browser Control Panels
============================================================
  1) ws-scrcpy (Best for GitHub Codespaces HTTPS):
     ${ws_url}
     -> Open link, select 'host.docker.internal:5555', click H264 Converter

  2) ScrcpyOverWebRTC (Multi-phone + Real Devices Dashboard):
     ${webrtc_url}
     -> Default Login: admin / admin123
     -> Attach phone: ./zenophone.sh attach-webrtc --port 5555 --id zenophone-1
============================================================
EOF
}

panels_connect_adb() {
  if ! docker ps --format '{{.Names}}' | grep -qx "zenophone-ws-scrcpy"; then
    return 0
  fi
  echo "[Panels] Connecting running Redroid ADB ports to ws-scrcpy..."
  for port in 5555 5556 5557 5558; do
    if nc -z 127.0.0.1 "$port" >/dev/null 2>&1; then
      docker exec zenophone-ws-scrcpy adb connect "host.docker.internal:${port}" 2>/dev/null || true
    fi
  done
}

panels_up() {
  mkdir -p "$ROOT_DIR/.zenophone/webrtc-data"
  echo "[Panels] Starting ws-scrcpy (port ${WS_SCRCPY_PORT}) and ScrcpyOverWebRTC (port ${WEBRTC_PORT})..."
  compose_cmd up -d
  sleep 2
  panels_connect_adb
  print_urls
}

panels_down() {
  echo "[Panels] Stopping browser control panels..."
  compose_cmd down
}

cmd_up() {
  local profile="${PHONE_PROFILE:-pixel7pro}"
  local count="1"
  local custom_image=""

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --profile) profile="$2"; shift 2 ;;
      --phones) count="$2"; shift 2 ;;
      --image) custom_image="$2"; shift 2 ;;
      *) echo "Unknown option for up: $1"; exit 1 ;;
    esac
  done

  if (( count < 1 || count > 4 )); then
    echo "ERROR: --phones must be between 1 and 4."
    exit 1
  fi

  local create_args=(--profile "$profile")
  if [[ -n "$custom_image" ]]; then
    create_args+=(--image "$custom_image")
  fi

  for id in $(seq 1 "$count"); do
    "$ROOT_DIR/scripts/phone.sh" create "$id" "${create_args[@]}"
  done

  panels_up
}

cmd_down() {
  panels_down || true
  "$ROOT_DIR/vm/vm.sh" stop
  echo "[ZenoPhone] Stopped cleanly. All Android apps & /data volumes are preserved."
}

cmd_status() {
  "$ROOT_DIR/vm/vm.sh" status || true
  echo ""
  echo "[Phones]"
  "$ROOT_DIR/scripts/phone.sh" list 2>/dev/null || echo "  (VM stopped or no phones created yet)"
  echo ""
  echo "[Panels]"
  docker ps --filter "name=zenophone-" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}" 2>/dev/null || true
  print_urls
}

cmd_build() {
  local in_vm="false"
  local pass_args=()
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --in-vm) in_vm="true"; shift ;;
      *) pass_args+=("$1"); shift ;;
    esac
  done

  if [[ "$in_vm" == "true" ]]; then
    "$ROOT_DIR/vm/vm.sh" start
    "$ROOT_DIR/vm/vm.sh" exec "mkdir -p ~/zenophone"
    "$ROOT_DIR/vm/vm.sh" copy "$ROOT_DIR/builder" "~/zenophone/"
    local arg_str=""
    if (( ${#pass_args[@]} > 0 )); then
      printf -v arg_str '%q ' "${pass_args[@]}"
    fi
    "$ROOT_DIR/vm/vm.sh" exec "chmod +x ~/zenophone/builder/build-image.sh && ~/zenophone/builder/build-image.sh ${arg_str}"
  else
    "$ROOT_DIR/builder/build-image.sh" "${pass_args[@]}"
  fi
}

cmd_install_apk() {
  local apk="${1:-}"
  local id="${2:-1}"
  if [[ -z "$apk" || ! -f "$apk" ]]; then
    echo "Usage: ./zenophone.sh install-apk <path/to/app.apk> [phone_id]"
    exit 1
  fi
  local port=$(( 5554 + id ))
  adb connect "127.0.0.1:${port}" >/dev/null 2>&1 || true
  adb -s "127.0.0.1:${port}" install -r "$apk"
}

usage() {
  cat <<'EOF'
ZenoPhone CLI — Full Modified Redroid Android 12 on GitHub Codespaces

Usage: ./zenophone.sh <command> [args]

Core Commands:
  up [--profile NAME] [--phones 1-4] [--image TAG]
      Boot KVM mini-VM (with binder_linux), start modified Redroid 12 phone(s),
      and launch ws-scrcpy (8000) + ScrcpyOverWebRTC (8443).
  down
      Stop web panels and gracefully shut down the KVM mini-VM (preserves data).
  status
      Show VM, Redroid phones, panels, and clickable Codespace URLs.
  doctor
      Check /dev/kvm, Docker, disk/RAM, binder_linux, ADB, and ports.

Phone & Image Management:
  build [--variant full|microg] [--in-vm] [--tag IMAGE] [--push]
      Build the full-modified Redroid 12 image (MindTheGapps/MicroG + Magisk + libndk + Widevine).
  phone <create|start|stop|restart|rm|list|logs|shell> [args]
      Manage individual Redroid virtual phones (IDs 1-4, ADB ports 5555-5558).
  install-apk <file.apk> [phone_id]
      Install an APK onto a running phone via ADB.

Browser Panels & VM:
  panel <up|down|connect|logs>
      Manage ws-scrcpy + ScrcpyOverWebRTC panels (connect re-links ADB ports).
  attach-webrtc [--port 5555] [--id zenophone-1] [--install-apk | --push-zip FILE]
      Connect Redroid to the ScrcpyOverWebRTC multi-phone dashboard.
  vm <init|start|stop|restart|status|ssh|logs|destroy>
      Direct control over the KVM Ubuntu mini-VM.
  ssh
      Shortcut to open an SSH session inside the KVM mini-VM.

Profiles available in ./profiles/:
  pixel7pro (default), s23ultra, xiaomi14, oneplus11
EOF
}

case "${1:-help}" in
  up) shift; cmd_up "$@" ;;
  down) cmd_down ;;
  status) cmd_status ;;
  doctor) "$ROOT_DIR/scripts/doctor.sh" ;;
  build) shift; cmd_build "$@" ;;
  phone) shift; "$ROOT_DIR/scripts/phone.sh" "$@" ;;
  install-apk) shift; cmd_install_apk "$@" ;;
  panel)
    shift
    case "${1:-up}" in
      up) panels_up ;;
      down) panels_down ;;
      connect) panels_connect_adb ;;
      logs) compose_cmd logs --tail 80 ;;
      *) echo "Usage: ./zenophone.sh panel {up|down|connect|logs}"; exit 1 ;;
    esac
    ;;
  attach-webrtc) shift; "$ROOT_DIR/panels/attach-webrtc-agent.sh" "$@" ;;
  vm) shift; "$ROOT_DIR/vm/vm.sh" "$@" ;;
  ssh) "$ROOT_DIR/vm/vm.sh" ssh ;;
  -h|--help|help) usage ;;
  *) echo "Unknown command: $1"; usage; exit 1 ;;
esac
