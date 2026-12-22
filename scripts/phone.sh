#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
fi

# Auto-detect whether host natively has binder_linux (e.g. Oracle Cloud / Ubuntu VPS)
# or requires KVM Mini-VM (GitHub Codespaces).
has_native_binder() {
  [[ -e /dev/binder || -d /dev/binderfs ]]
}

run_docker() {
  if has_native_binder && [[ "${ZENOPHONE_FORCE_VM:-false}" != "true" ]]; then
    docker "$@"
  else
    local cmd
    printf -v cmd '%q ' docker "$@"
    "$ROOT_DIR/vm/vm.sh" exec "$cmd"
  fi
}

run_host_or_vm() {
  if has_native_binder && [[ "${ZENOPHONE_FORCE_VM:-false}" != "true" ]]; then
    bash -lc "$1"
  else
    "$ROOT_DIR/vm/vm.sh" exec "$1"
  fi
}

ensure_runtime_ready() {
  if has_native_binder && [[ "${ZENOPHONE_FORCE_VM:-false}" != "true" ]]; then
    echo "[Phone] Native host binder detected -> running Redroid directly on host Docker."
  else
    "$ROOT_DIR/vm/vm.sh" start
  fi
}

resolve_image() {
  local requested_image="${1:-}"
  local variant="${REDROID_VARIANT:-full}"
  local android_ver="${REDROID_ANDROID_VERSION:-12.0.0}"
  local major_ver="${android_ver%%.*}"
  local image_repo="${REDROID_IMAGE_REPO:-ghcr.io/rahuluv/zenophone}"
  local local_img="${REDROID_LOCAL_IMAGE:-zenophone/redroid:${android_ver}-${variant}}"
  local remote_img="${REDROID_IMAGE:-${image_repo}:android${major_ver}-${variant}}"

  if [[ -n "$requested_image" ]]; then
    echo "$requested_image"
    return 0
  fi

  # 1. Already built locally?
  if run_docker image inspect "$local_img" >/dev/null 2>&1; then
    echo "$local_img"
    return 0
  fi

  # 2. Already pulled from GHCR?
  if run_docker image inspect "$remote_img" >/dev/null 2>&1; then
    echo "$remote_img"
    return 0
  fi

  # 3. Try pulling prebuilt GHCR image (fast path!)
  echo "[Phone] Attempting to pull prebuilt full-modified image: ${remote_img}..." >&2
  if run_docker pull "$remote_img" >&2 2>&1; then
    echo "$remote_img"
    return 0
  fi

  # 4. Fallback: build full-modified image inside VM/host
  echo "[Phone] Prebuilt GHCR image not available yet." >&2
  echo "[Phone] Tip: Run GitHub Actions workflow 'Build Full-Modified Redroid 12 Image (GHCR)' once for ~30s future boots!" >&2
  echo "[Phone] Building full-modified Android ${android_ver} (${variant}) image now (takes ~5-8 min)..." >&2

  if has_native_binder && [[ "${ZENOPHONE_FORCE_VM:-false}" != "true" ]]; then
    "$ROOT_DIR/builder/build-image.sh" --android "$android_ver" --variant "$variant" --tag "$local_img" >&2
  else
    "$ROOT_DIR/vm/vm.sh" exec "mkdir -p ~/zenophone" >&2
    "$ROOT_DIR/vm/vm.sh" copy "$ROOT_DIR/builder" "~/zenophone/" >&2
    "$ROOT_DIR/vm/vm.sh" exec "chmod +x ~/zenophone/builder/build-image.sh && ~/zenophone/builder/build-image.sh --android '${android_ver}' --variant '${variant}' --tag '${local_img}'" >&2
  fi

  echo "$local_img"
}

phone_create() {
  local id="1"
  local profile="${PHONE_PROFILE:-pixel7pro}"
  local custom_image=""
  local width="${PHONE_WIDTH:-720}"
  local height="${PHONE_HEIGHT:-1600}"
  local dpi="${PHONE_DPI:-320}"
  local fps="${PHONE_FPS:-30}"

  if [[ $# -gt 0 && "$1" =~ ^[1-4]$ ]]; then
    id="$1"
    shift
  fi

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --profile) profile="$2"; shift 2 ;;
      --image) custom_image="$2"; shift 2 ;;
      --width) width="$2"; shift 2 ;;
      --height) height="$2"; shift 2 ;;
      --dpi) dpi="$2"; shift 2 ;;
      --fps) fps="$2"; shift 2 ;;
      *) echo "Unknown option: $1"; exit 1 ;;
    esac
  done

  if (( id < 1 || id > 4 )); then
    echo "ERROR: Phone ID must be between 1 and 4 (ports 5555-5558)."
    exit 1
  fi

  local profile_file="$ROOT_DIR/profiles/${profile}.env"
  if [[ ! -f "$profile_file" ]]; then
    echo "ERROR: Profile '${profile}' not found. Available profiles:"
    ls -1 "$ROOT_DIR/profiles/" | sed 's/\.env$//' | sed 's/^/  - /'
    exit 1
  fi
  # shellcheck disable=SC1090
  source "$profile_file"

  ensure_runtime_ready

  local container_name="zenophone-${id}"
  local volume_name="zenophone-data-${id}"
  local adb_port=$(( 5554 + id ))
  local serial="${SPOOF_SERIAL_PREFIX}000${id}"
  local image
  image="$(resolve_image "$custom_image")"

  echo "============================================================"
  echo " Launching ZenoPhone #${id} (${container_name})"
  echo "  Image      : ${image}"
  echo "  Profile    : ${SPOOF_PROFILE_NAME} (${SPOOF_MODEL})"
  echo "  Serial     : ${serial}"
  echo "  Display    : ${width}x${height} @ ${dpi}dpi (${fps}fps)"
  echo "  ADB Port   : 127.0.0.1:${adb_port}"
  echo "============================================================"

  # Recreate container cleanly while keeping persistent /data volume
  run_docker rm -f "$container_name" >/dev/null 2>&1 || true

  local target_arch
  target_arch="$(run_host_or_vm "uname -m")"

  local extra_args=(
    "androidboot.redroid_gpu_mode=${REDROID_GPU_MODE:-guest}"
    "androidboot.use_memfd=1"
    "androidboot.redroid_width=${width}"
    "androidboot.redroid_height=${height}"
    "androidboot.redroid_dpi=${dpi}"
    "androidboot.redroid_fps=${fps}"
    "androidboot.redroid_net_ndns=2"
    "androidboot.redroid_net_dns1=8.8.8.8"
    "androidboot.redroid_net_dns2=1.1.1.1"
    "ro.setupwizard.mode=DISABLED"
    "ro.product.brand=${SPOOF_BRAND}"
    "ro.product.manufacturer=${SPOOF_MANUFACTURER}"
    "ro.product.model=${SPOOF_MODEL}"
    "ro.product.device=${SPOOF_DEVICE}"
    "ro.product.name=${SPOOF_NAME}"
    "ro.product.board=${SPOOF_BOARD}"
    "ro.build.fingerprint=${SPOOF_FINGERPRINT}"
    "ro.build.display.id=${SPOOF_DISPLAY_ID}"
    "ro.build.version.incremental=${SPOOF_INCREMENTAL}"
    "ro.build.version.security_patch=${SPOOF_SECURITY_PATCH}"
    "ro.build.tags=release-keys"
    "ro.build.type=user"
    "ro.serialno=${serial}"
    "ro.boot.serialno=${serial}"
  )

  # Enable libndk ARM/ARM64 native bridge on x86_64 hosts
  if [[ "$target_arch" == "x86_64" ]]; then
    extra_args+=(
      "ro.product.cpu.abilist=x86_64,arm64-v8a,x86,armeabi-v7a,armeabi"
      "ro.product.cpu.abilist64=x86_64,arm64-v8a"
      "ro.product.cpu.abilist32=x86,armeabi-v7a,armeabi"
      "ro.dalvik.vm.isa.arm=x86"
      "ro.dalvik.vm.isa.arm64=x86_64"
      "ro.enable.native.bridge.exec=1"
      "ro.dalvik.vm.native.bridge=libndk_translation.so"
      "ro.ndk_translation.version=0.2.3"
    )
  fi

  run_docker run -itd \
    --name "$container_name" \
    --hostname "$container_name" \
    --privileged \
    --restart unless-stopped \
    --memory-swappiness=0 \
    -v "${volume_name}:/data" \
    -p "0.0.0.0:${adb_port}:5555" \
    "$image" \
    "${extra_args[@]}"

  echo "[Phone] Container ${container_name} started. Running post-boot verification..."
  "$ROOT_DIR/scripts/post-boot.sh" "$adb_port"
}

phone_list() {
  run_docker ps -a --filter "name=^zenophone-" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}\t{{.Image}}"
}

phone_stop() {
  local id="${1:-1}"
  run_docker stop "zenophone-${id}"
}

phone_start() {
  local id="${1:-1}"
  ensure_runtime_ready
  run_docker start "zenophone-${id}"
  "$ROOT_DIR/scripts/post-boot.sh" "$(( 5554 + id ))"
}

phone_rm() {
  local id="${1:-1}"
  local wipe="${2:-}"
  run_docker rm -f "zenophone-${id}" 2>/dev/null || true
  if [[ "$wipe" == "--wipe" ]]; then
    run_docker volume rm "zenophone-data-${id}" 2>/dev/null || true
    echo "[Phone] Removed zenophone-${id} AND wiped persistent /data volume."
  else
    echo "[Phone] Removed container zenophone-${id} (kept data volume zenophone-data-${id})."
  fi
}

phone_logs() {
  local id="${1:-1}"
  run_docker logs --tail 80 "zenophone-${id}"
}

phone_shell() {
  local id="${1:-1}"
  local adb_port=$(( 5554 + id ))
  adb connect "127.0.0.1:${adb_port}" >/dev/null 2>&1 || true
  adb -s "127.0.0.1:${adb_port}" shell
}

case "${1:-list}" in
  create) shift; phone_create "$@" ;;
  start) shift; phone_start "$@" ;;
  stop) shift; phone_stop "$@" ;;
  restart) shift; phone_stop "${1:-1}" || true; phone_start "${1:-1}" ;;
  rm) shift; phone_rm "$@" ;;
  list) phone_list ;;
  logs) shift; phone_logs "$@" ;;
  shell) shift; phone_shell "$@" ;;
  *)
    echo "Usage: $0 {create [1-4] [--profile NAME] [--image TAG]|start [id]|stop [id]|restart [id]|rm [id] [--wipe]|list|logs [id]|shell [id]}"
    exit 1
    ;;
esac
