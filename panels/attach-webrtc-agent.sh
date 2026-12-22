#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
fi

ADB_PORT="5555"
DEVICE_ID="zenophone-1"
ACTION="install-apk"
ZIP_PATH=""

usage() {
  cat <<'EOF'
Usage: ./panels/attach-webrtc-agent.sh [options]

Connects a ZenoPhone Redroid device (or real ADB device) to the hqw700/ScrcpyOverWebRTC panel.

Options:
  --port <5555..5558>      ADB port of target Redroid phone (default: 5555)
  --id <device-id>         Device ID shown in ScrcpyOverWebRTC dashboard (default: zenophone-1)
  --install-apk            Download & install official WebrtcPhone-Android APK (Root/Shizuku agent) [default]
  --push-zip <file.zip>    Deploy an agent-deploy.zip downloaded from the ScrcpyOverWebRTC dashboard
  -h, --help               Show help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) ADB_PORT="$2"; shift 2 ;;
    --id) DEVICE_ID="$2"; shift 2 ;;
    --install-apk) ACTION="install-apk"; shift ;;
    --push-zip) ACTION="push-zip"; ZIP_PATH="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1"; usage; exit 1 ;;
  esac
done

TARGET="127.0.0.1:${ADB_PORT}"
WEBRTC_PORT="${WEBRTC_PORT:-8443}"
PROTO="ws"
if [[ "${WEBRTC_USE_TLS:-false}" == "true" ]]; then
  PROTO="wss"
fi

# Inside QEMU user-mode VM, 10.0.2.2 reaches the Codespace host where ScrcpyOverWebRTC listens
VM_SIGNALING_URL="${PROTO}://10.0.2.2:${WEBRTC_PORT}"
if [[ -n "${CODESPACE_NAME:-}" && -n "${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-}" ]]; then
  PUBLIC_SIGNALING_URL="wss://${CODESPACE_NAME}-${WEBRTC_PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
else
  PUBLIC_SIGNALING_URL="${PROTO}://${WEBRTC_PUBLIC_IP:-127.0.0.1}:${WEBRTC_PORT}"
fi

adb connect "$TARGET" >/dev/null 2>&1 || true
if ! adb -s "$TARGET" get-state >/dev/null 2>&1; then
  echo "ERROR: ADB device ${TARGET} is not reachable. Start the phone first with './zenophone.sh up'."
  exit 1
fi

if [[ "$ACTION" == "install-apk" ]]; then
  echo "[WebRTC] Fetching latest WebrtcPhone-Android APK release..."
  APK_URL="$(curl -fsSL https://api.github.com/repos/hqw700/WebrtcPhone-Android/releases/latest \
    | jq -r '.assets[] | select(.name | test("\\.apk$")) | .browser_download_url' | head -n 1 || true)"

  if [[ -z "$APK_URL" ]]; then
    echo "ERROR: Could not find APK asset on hqw700/WebrtcPhone-Android releases."
    echo "You can download agent-deploy.zip from the ScrcpyOverWebRTC dashboard instead and run:"
    echo "  ./zenophone.sh attach-webrtc --push-zip /path/to/agent-deploy.zip"
    exit 1
  fi

  TMP_APK="$(mktemp --suffix=.apk)"
  curl -fL --progress-bar "$APK_URL" -o "$TMP_APK"
  echo "[WebRTC] Installing WebrtcPhone-Android onto ${TARGET}..."
  adb -s "$TARGET" install -r "$TMP_APK"
  rm -f "$TMP_APK"

  cat <<EOF

============================================================
  WebrtcPhone-Android Installed on ${TARGET}!
============================================================
  Open the WebrtcPhone app inside your phone (via ws-scrcpy on port 8000):
    1. Tap "Controlled / Agent Mode"
    2. Choose "Root Mode" (Magisk is pre-installed!)
    3. Signaling URL : ${VM_SIGNALING_URL}
       (Or external) : ${PUBLIC_SIGNALING_URL}
    4. Device ID     : ${DEVICE_ID}
    5. Tap Start!

  Dashboard URL (Port ${WEBRTC_PORT}):
    Default Login: admin / admin123
============================================================
EOF
elif [[ "$ACTION" == "push-zip" ]]; then
  if [[ ! -f "$ZIP_PATH" ]]; then
    echo "ERROR: Zip file not found: ${ZIP_PATH}"
    exit 1
  fi
  TMP_DIR="$(mktemp -d)"
  unzip -q "$ZIP_PATH" -d "$TMP_DIR"
  RUN_SH="$(find "$TMP_DIR" -maxdepth 2 -name "run.sh" | head -n 1 || true)"
  if [[ -z "$RUN_SH" ]]; then
    echo "ERROR: run.sh not found inside ${ZIP_PATH}."
    rm -rf "$TMP_DIR"
    exit 1
  fi
  RUN_DIR="$(dirname "$RUN_SH")"
  chmod +x "$RUN_SH"
  echo "[WebRTC] Running agent deployment script for ${DEVICE_ID} -> ${VM_SIGNALING_URL}..."
  (
    cd "$RUN_DIR"
    ANDROID_SERIAL="$TARGET" ./run.sh -id "$DEVICE_ID" -signaling "$VM_SIGNALING_URL"
  )
  rm -rf "$TMP_DIR"
  echo "[WebRTC] Agent deployed! Check dashboard on port ${WEBRTC_PORT}."
fi
