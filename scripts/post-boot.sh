#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
fi

ADB_PORT="${1:-5555}"
TARGET="127.0.0.1:${ADB_PORT}"
TIMEOUT="${2:-240}"

if ! command -v adb >/dev/null 2>&1; then
  echo "[Post-Boot] WARNING: adb not installed on host; skipping ADB post-boot provisioning."
  exit 0
fi

echo "[Post-Boot] Waiting for Android (${TARGET}) to finish booting..."
START_TS="$(date +%s)"
while true; do
  adb connect "$TARGET" >/dev/null 2>&1 || true
  BOOT_DONE="$(adb -s "$TARGET" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r\n' || true)"
  if [[ "$BOOT_DONE" == "1" ]]; then
    break
  fi
  NOW_TS="$(date +%s)"
  ELAPSED=$(( NOW_TS - START_TS ))
  if (( ELAPSED > TIMEOUT )); then
    echo "[Post-Boot] WARNING: Timed out waiting for sys.boot_completed=1 after ${TIMEOUT}s."
    echo "[Post-Boot] Run './zenophone.sh phone logs' to inspect Android boot logs."
    exit 1
  fi
  if (( ELAPSED % 15 == 0 )); then
    echo "  ... Android booting on ${TARGET} (${ELAPSED}s elapsed)"
  fi
  sleep 3
done

echo "[Post-Boot] Android boot completed on ${TARGET}! Applying cloud-phone tweaks..."

adb -s "$TARGET" shell "
  settings put system screen_off_timeout 2147483647
  settings put global stay_on_while_plugged_in 7
  settings put secure install_non_market_apps 1
  svc power stayon true
  setprop persist.sys.timezone '${PHONE_TIMEZONE:-Asia/Kolkata}'
" >/dev/null 2>&1 || true

# Check Magisk root availability
if adb -s "$TARGET" shell "which su || test -x /debug_ramdisk/magisk || test -x /sbin/su" >/dev/null 2>&1; then
  MAGISK_STATUS="Detected (Bootless Magisk ready)"
else
  MAGISK_STATUS="Not detected yet (check Magisk app inside Android)"
fi

# Optional: MicroG APK installation when REDROID_VARIANT=microg
if [[ "${REDROID_VARIANT:-full}" == "microg" && "${AUTO_INSTALL_MICROG_APKS:-true}" == "true" ]]; then
  if ! adb -s "$TARGET" shell pm list packages 2>/dev/null | grep -q "com.google.android.gms"; then
    echo "[Post-Boot] MicroG variant active -> downloading latest microG GmsCore & FakeStore APKs..."
    TMP_DIR="$(mktemp -d)"
    GMS_URL="$(curl -fsSL https://api.github.com/repos/microg/GmsCore/releases/latest \
      | jq -r '.assets[] | select(.name | test("com\\.google\\.android\\.gms-.*\\.apk$")) | .browser_download_url' | head -n 1 || true)"
    STORE_URL="$(curl -fsSL https://api.github.com/repos/microg/GmsCore/releases/latest \
      | jq -r '.assets[] | select(.name | test("com\\.android\\.vending-.*\\.apk$")) | .browser_download_url' | head -n 1 || true)"
    if [[ -n "$GMS_URL" ]]; then
      curl -fsSL "$GMS_URL" -o "$TMP_DIR/gmscore.apk" && adb -s "$TARGET" install -r "$TMP_DIR/gmscore.apk" || true
    fi
    if [[ -n "$STORE_URL" ]]; then
      curl -fsSL "$STORE_URL" -o "$TMP_DIR/fakestore.apk" && adb -s "$TARGET" install -r "$TMP_DIR/fakestore.apk" || true
    fi
    rm -rf "$TMP_DIR"
  fi
fi

# Optional: Install WebrtcPhone-Android APK for ScrcpyOverWebRTC
if [[ "${AUTO_INSTALL_WEBRTC_APK:-false}" == "true" ]]; then
  "$ROOT_DIR/panels/attach-webrtc-agent.sh" --port "$ADB_PORT" --install-apk || true
fi

# Display verified spoofed identity
MODEL="$(adb -s "$TARGET" shell getprop ro.product.model 2>/dev/null | tr -d '\r\n')"
MFR="$(adb -s "$TARGET" shell getprop ro.product.manufacturer 2>/dev/null | tr -d '\r\n')"
REL="$(adb -s "$TARGET" shell getprop ro.build.version.release 2>/dev/null | tr -d '\r\n')"
ABI="$(adb -s "$TARGET" shell getprop ro.product.cpu.abilist 2>/dev/null | tr -d '\r\n')"
FP="$(adb -s "$TARGET" shell getprop ro.build.fingerprint 2>/dev/null | tr -d '\r\n')"

echo "------------------------------------------------------------"
echo " ZenoPhone Ready on ${TARGET}"
echo "  Device      : ${MFR} ${MODEL} (Android ${REL})"
echo "  ABI List    : ${ABI}"
echo "  Fingerprint : ${FP}"
echo "  Magisk Root : ${MAGISK_STATUS}"
echo "------------------------------------------------------------"
