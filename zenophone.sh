#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -f "$ROOT_DIR/.env" && -f "$ROOT_DIR/.env.example" ]]; then
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
fi
if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

STUDIO_PORT="${ZENOPHONE_PORT:-3000}"
WS_SCRCPY_PORT="${WS_SCRCPY_PORT:-8000}"
WEBRTC_PORT="${WEBRTC_PORT:-8443}"
STUDIO_PID_FILE="$ROOT_DIR/.zenophone/studio.pid"
STUDIO_LOG_FILE="$ROOT_DIR/.zenophone/studio.log"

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

ensure_node22() {
  local need_install="false"
  if ! command -v node >/dev/null 2>&1; then
    need_install="true"
  else
    local major
    major="$(node -v | sed 's/^v//' | cut -d. -f1)"
    if (( major < 22 )); then
      need_install="true"
    fi
  fi

  if [[ "$need_install" == "true" ]]; then
    echo "[Studio] Installing Node.js 22 LTS (required for ZenoPhone Studio & MCP Server)..."
    sudo mkdir -p /etc/apt/keyrings
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | sudo gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
    echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" | sudo tee /etc/apt/sources.list.d/nodesource.list >/dev/null
    sudo apt-get update -y
    sudo apt-get install -y --no-install-recommends nodejs
  fi
}

ensure_studio_built() {
  ensure_node22
  if [[ ! -d "$ROOT_DIR/node_modules" ]]; then
    echo "[Studio] Installing headless npm workspaces (skipping Electron on server)..."
    (cd "$ROOT_DIR" && npm install -w @zenophone/control-plane -w @zenophone/web -w @zenophone/node-agent --no-audit --no-fund)
  fi
  if [[ ! -f "$ROOT_DIR/apps/control-plane/dist/server.js" || ! -f "$ROOT_DIR/apps/web/dist/index.html" ]]; then
    echo "[Studio] Building ZenoPhone Studio Web UI + Control Plane + MCP Server..."
    (cd "$ROOT_DIR" && npm run build)
  fi
}

studio_is_running() {
  if [[ -f "$STUDIO_PID_FILE" ]]; then
    local pid
    pid="$(cat "$STUDIO_PID_FILE" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
  fi
  return 1
}

print_urls() {
  local studio_url ws_url webrtc_url
  if [[ -n "${CODESPACE_NAME:-}" && -n "${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-}" ]]; then
    studio_url="https://${CODESPACE_NAME}-${STUDIO_PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
    ws_url="https://${CODESPACE_NAME}-${WS_SCRCPY_PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
    webrtc_url="https://${CODESPACE_NAME}-${WEBRTC_PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
  else
    studio_url="http://localhost:${STUDIO_PORT}"
    ws_url="http://localhost:${WS_SCRCPY_PORT}"
    if [[ "${WEBRTC_USE_TLS:-false}" == "true" ]]; then
      webrtc_url="https://localhost:${WEBRTC_PORT}"
    else
      webrtc_url="http://localhost:${WEBRTC_PORT}"
    fi
  fi

  cat <<EOF

============================================================
  ZenoPhone Studio v2.0 (100% Custom AI + MCP Control Plane)
============================================================
  Studio Dashboard : ${studio_url}
  MCP Endpoint     : ${studio_url}/mcp  (21 Android & Fleet tools)
  Optional Legacy  : ws-scrcpy (${ws_url}) | WebRTC (${webrtc_url})
============================================================
EOF
}

studio_start() {
  mkdir -p "$ROOT_DIR/.zenophone"
  ensure_studio_built

  if studio_is_running; then
    echo "[Studio] ZenoPhone Studio is already running (PID $(cat "$STUDIO_PID_FILE"))."
    print_urls
    return 0
  fi

  echo "[Studio] Starting ZenoPhone Studio Control Plane on port ${STUDIO_PORT}..."
  nohup node "$ROOT_DIR/apps/control-plane/dist/server.js" >"$STUDIO_LOG_FILE" 2>&1 &
  echo $! >"$STUDIO_PID_FILE"

  for _ in $(seq 1 20); do
    if curl -fsS "http://127.0.0.1:${STUDIO_PORT}/api/health" >/dev/null 2>&1; then
      echo "[Studio] Online!"
      print_urls
      return 0
    fi
    sleep 1
  done

  echo "[Studio] WARNING: Studio did not respond on :${STUDIO_PORT} yet. Check logs:"
  tail -n 30 "$STUDIO_LOG_FILE" 2>/dev/null || true
}

studio_stop() {
  if ! studio_is_running; then
    echo "[Studio] Not running."
    rm -f "$STUDIO_PID_FILE"
    return 0
  fi
  local pid
  pid="$(cat "$STUDIO_PID_FILE")"
  kill "$pid" 2>/dev/null || true
  rm -f "$STUDIO_PID_FILE"
  echo "[Studio] Stopped (PID ${pid})."
}

studio_rebuild() {
  studio_stop
  ensure_node22
  (cd "$ROOT_DIR" && npm install && npm run build)
  studio_start
}

panels_connect_adb() {
  if ! docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "zenophone-ws-scrcpy"; then
    return 0
  fi
  echo "[Panels] Connecting running Redroid ADB ports to legacy ws-scrcpy..."
  for port in 5555 5556 5557 5558; do
    if nc -z 127.0.0.1 "$port" >/dev/null 2>&1; then
      docker exec zenophone-ws-scrcpy adb connect "host.docker.internal:${port}" 2>/dev/null || true
    fi
  done
}

panels_up() {
  mkdir -p "$ROOT_DIR/.zenophone/webrtc-data"
  echo "[Panels] Starting optional legacy panels (ws-scrcpy :${WS_SCRCPY_PORT} + ScrcpyOverWebRTC :${WEBRTC_PORT})..."
  compose_cmd up -d
  sleep 2
  panels_connect_adb
}

panels_down() {
  echo "[Panels] Stopping optional legacy panels..."
  compose_cmd down 2>/dev/null || true
}

cmd_up() {
  local profile="${PHONE_PROFILE:-pixel7pro}"
  local count="1"
  local custom_image=""
  local with_legacy="false"

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --profile) profile="$2"; shift 2 ;;
      --phones) count="$2"; shift 2 ;;
      --image) custom_image="$2"; shift 2 ;;
      --with-legacy-panels|--with-webrtc) with_legacy="true"; shift ;;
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

  if [[ "$with_legacy" == "true" ]]; then
    panels_up
  fi

  studio_start
}

cmd_down() {
  studio_stop || true
  panels_down || true
  "$ROOT_DIR/vm/vm.sh" stop
  echo "[ZenoPhone] Stopped cleanly. All Android apps, SQLite DB & /data volumes are preserved."
}

cmd_status() {
  if studio_is_running; then
    echo "[Studio] Status: RUNNING (PID $(cat "$STUDIO_PID_FILE"), Port ${STUDIO_PORT})"
  else
    echo "[Studio] Status: STOPPED (run: ./zenophone.sh studio start)"
  fi
  echo ""
  "$ROOT_DIR/vm/vm.sh" status || true
  echo ""
  echo "[Phones]"
  "$ROOT_DIR/scripts/phone.sh" list 2>/dev/null || echo "  (VM stopped or no phones created yet)"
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

cmd_join_agent() {
  ensure_studio_built
  if [[ -z "${ZENOPHONE_HUB_WS:-}" || -z "${ZENOPHONE_NODE_TOKEN:-}" ]]; then
    echo "Usage: ZENOPHONE_HUB_WS=wss://<hub>/ws/agent ZENOPHONE_NODE_TOKEN=zpn_... ./zenophone.sh join-agent"
    exit 1
  fi
  "$ROOT_DIR/vm/vm.sh" start || true
  exec node "$ROOT_DIR/apps/node-agent/dist/index.js"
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
ZenoPhone Studio v2.0 CLI — AI-Powered Multi-Node Cloud Phone & Real Device Fleet

Usage: ./zenophone.sh <command> [args]

Core Commands:
  up [--profile NAME] [--phones 1-4] [--with-webrtc]
      Boot KVM mini-VM (with binder_linux), launch full-modified Redroid 12 phone(s),
      and start ZenoPhone Studio Web UI + MCP Server on Port 3000.
  studio <start|stop|restart|rebuild|logs|status>
      Start/manage the custom ZenoPhone Studio UI + /mcp Server (Port 3000).
  down
      Stop Studio, panels, and gracefully shut down the KVM mini-VM (keeps data).
  status
      Show Studio, VM, Redroid phones, and clickable Dashboard + MCP URLs.
  doctor
      Check /dev/kvm, Docker, Node 22, disk/RAM, binder_linux, ADB, and ports.

Multi-Server Fleet & Phones:
  join-agent
      Connect this Codespace/host as a remote rotating node to a ZenoPhone Hub.
  build [--variant full|microg] [--in-vm] [--tag IMAGE] [--push]
      Build the full-modified Redroid 12 image (MindTheGapps/MicroG + Magisk + libndk + Widevine).
  phone <create|start|stop|restart|rm|list|logs|shell> [args]
      Manage Redroid virtual phones (IDs 1-4, ADB ports 5555-5558).
  install-apk <file.apk> [phone_id]
      Install an APK onto a running phone via ADB.

Optional Legacy Panels & VM:
  panel <up|down|connect|logs>
      Start/stop optional third-party ws-scrcpy (8000) & ScrcpyOverWebRTC (8443).
  attach-webrtc [--port 5555] [--id zenophone-1]
      Attach Redroid to the optional ScrcpyOverWebRTC panel.
  vm <init|start|stop|restart|status|ssh|logs|destroy>
      Direct control over the KVM Ubuntu mini-VM.
  ssh
      Shortcut to open an SSH session inside the KVM mini-VM.
EOF
}

case "${1:-help}" in
  up) shift; cmd_up "$@" ;;
  down) cmd_down ;;
  status) cmd_status ;;
  doctor) "$ROOT_DIR/scripts/doctor.sh" ;;
  studio)
    shift
    case "${1:-start}" in
      start) studio_start ;;
      stop) studio_stop ;;
      restart) studio_stop; studio_start ;;
      rebuild) studio_rebuild ;;
      logs) tail -n "${2:-80}" "$STUDIO_LOG_FILE" 2>/dev/null || echo "No Studio log yet." ;;
      status)
        if studio_is_running; then
          echo "[Studio] RUNNING (PID $(cat "$STUDIO_PID_FILE"), Port ${STUDIO_PORT})"
          print_urls
        else
          echo "[Studio] STOPPED"
        fi
        ;;
      *) echo "Usage: ./zenophone.sh studio {start|stop|restart|rebuild|logs|status}"; exit 1 ;;
    esac
    ;;
  join-agent) cmd_join_agent ;;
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
