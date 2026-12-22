#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
fi

ANDROID_VERSION="${REDROID_ANDROID_VERSION:-12.0.0}"
VARIANT="${REDROID_VARIANT:-full}"
OUTPUT_TAG=""
PUSH_IMAGE="false"
REDROID_SCRIPT_REPO="${REDROID_SCRIPT_REPO:-https://github.com/ayasa520/redroid-script.git}"
WORK_DIR="${ROOT_DIR}/builder/work"

usage() {
  cat <<'EOF'
Usage: ./builder/build-image.sh [options]

Builds a full-modified Redroid Android 12 Docker image using ayasa520/redroid-script
plus the ZenoPhone customization overlay.

Options:
  --variant <full|microg>   full   = MindTheGapps + Magisk + libndk + Widevine L3 (default)
                            microg = Magisk + libndk + Widevine L3 (MicroG APKs installed post-boot)
  --android <version>       Android version tag (default: 12.0.0)
  --tag <image:tag>         Output Docker image tag
  --push                    Push built image after build (requires docker login)
  -h, --help                Show help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --variant) VARIANT="$2"; shift 2 ;;
    --android) ANDROID_VERSION="$2"; shift 2 ;;
    --tag) OUTPUT_TAG="$2"; shift 2 ;;
    --push) PUSH_IMAGE="true"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1"; usage; exit 1 ;;
  esac
done

if [[ "$VARIANT" != "full" && "$VARIANT" != "microg" ]]; then
  echo "ERROR: --variant must be 'full' or 'microg' (got '$VARIANT')"
  exit 1
fi

if [[ -z "$OUTPUT_TAG" ]]; then
  if [[ "$VARIANT" == "full" ]]; then
    OUTPUT_TAG="${REDROID_LOCAL_IMAGE:-zenophone/redroid:${ANDROID_VERSION}-full}"
  else
    OUTPUT_TAG="zenophone/redroid:${ANDROID_VERSION}-microg"
  fi
fi

ARCH="$(uname -m)"
echo "============================================================"
echo " ZenoPhone Redroid Builder"
echo "  Android Version : ${ANDROID_VERSION}"
echo "  Variant         : ${VARIANT}"
echo "  Host Arch       : ${ARCH}"
echo "  Output Tag      : ${OUTPUT_TAG}"
echo "============================================================"

for cmd in git python3 docker lzip; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: Missing required dependency '$cmd'. Install it first."
    exit 1
  fi
done

mkdir -p "$WORK_DIR"
SCRIPT_DIR="$WORK_DIR/redroid-script"

if [[ -d "$SCRIPT_DIR/.git" ]]; then
  echo "[1/4] Updating ayasa520/redroid-script..."
  git -C "$SCRIPT_DIR" fetch --depth=1 origin main
  git -C "$SCRIPT_DIR" reset --hard origin/main
else
  echo "[1/4] Cloning ayasa520/redroid-script..."
  rm -rf "$SCRIPT_DIR"
  git clone --depth=1 "$REDROID_SCRIPT_REPO" "$SCRIPT_DIR"
fi

echo "[2/4] Setting up Python virtual environment..."
if [[ ! -d "$WORK_DIR/.venv" ]]; then
  python3 -m venv "$WORK_DIR/.venv"
fi
"$WORK_DIR/.venv/bin/pip" install --quiet --upgrade pip
"$WORK_DIR/.venv/bin/pip" install --quiet -r "$SCRIPT_DIR/requirements.txt"

BUILD_FLAGS=("-a" "$ANDROID_VERSION" "-m")
TAG_PARTS=("$ANDROID_VERSION")

if [[ "$VARIANT" == "full" ]]; then
  BUILD_FLAGS+=("-mtg")
  TAG_PARTS+=("mindthegapps")
else
  echo "INFO: MicroG variant selected -> omitting MindTheGapps so MicroG GmsCore can be installed cleanly post-boot."
fi

if [[ "$ARCH" == "x86_64" || "$ARCH" == "x86" ]]; then
  BUILD_FLAGS+=("-n")
  TAG_PARTS+=("ndk")
else
  echo "INFO: Native ARM host ($ARCH) detected -> skipping libndk x86->ARM translation."
fi

TAG_PARTS+=("magisk")

# Widevine prebuilts in redroid-script exist for x86_64 (11/12/13) and arm64 (11.0.0)
if [[ ("$ARCH" == "x86_64" && ("$ANDROID_VERSION" == "11.0.0" || "$ANDROID_VERSION" == "12.0.0" || "$ANDROID_VERSION" == "13.0.0")) || ("$ARCH" == "aarch64" && "$ANDROID_VERSION" == "11.0.0") ]]; then
  BUILD_FLAGS+=("-w")
  TAG_PARTS+=("widevine")
else
  echo "INFO: Skipping Widevine L3 for ${ARCH}/${ANDROID_VERSION} (not published in upstream prebuilts)."
fi

IFS="_" BASE_MOD_TAG="redroid/redroid:${TAG_PARTS[*]}"
unset IFS

echo "[3/4] Running redroid.py ${BUILD_FLAGS[*]}..."
export XDG_CACHE_HOME="$WORK_DIR/cache"
mkdir -p "$XDG_CACHE_HOME"
(
  cd "$SCRIPT_DIR"
  "$WORK_DIR/.venv/bin/python3" redroid.py "${BUILD_FLAGS[@]}"
)

if ! docker image inspect "$BASE_MOD_TAG" >/dev/null 2>&1; then
  echo "ERROR: Expected intermediate image '$BASE_MOD_TAG' was not created."
  echo "Available redroid images:"
  docker images "redroid/redroid"
  exit 1
fi

echo "[4/4] Applying ZenoPhone overlay -> ${OUTPUT_TAG}..."
chmod 0644 "$ROOT_DIR/builder/overlay/system/etc/init/zenophone.rc"
docker build \
  --build-arg "BASE_IMAGE=${BASE_MOD_TAG}" \
  --build-arg "ZENOPHONE_VARIANT=${VARIANT}" \
  -f "$ROOT_DIR/builder/Dockerfile.overlay" \
  -t "$OUTPUT_TAG" \
  "$ROOT_DIR/builder"

# Clean up intermediate build directories to reclaim disk space in Codespaces/VMs
rm -rf "$SCRIPT_DIR/mindthegapps" "$SCRIPT_DIR/ndk" "$SCRIPT_DIR/magisk" "$SCRIPT_DIR/widevine" \
  "$SCRIPT_DIR/gapps" "$SCRIPT_DIR/litegapps" "$SCRIPT_DIR/houdini"

if [[ "$PUSH_IMAGE" == "true" ]]; then
  echo "[Push] Pushing ${OUTPUT_TAG}..."
  for attempt in 1 2 3; do
    if docker push "$OUTPUT_TAG"; then
      break
    fi
    if [[ "$attempt" == "3" ]]; then
      echo "ERROR: Failed to push ${OUTPUT_TAG} after 3 attempts."
      echo "Check GitHub Repo Settings -> Actions -> General -> Workflow permissions -> Read and write permissions."
      exit 1
    fi
    echo "[Push] Attempt ${attempt} failed, retrying in 5s..."
    sleep 5
  done
fi

echo "============================================================"
echo " SUCCESS: Built ${OUTPUT_TAG}"
echo "============================================================"
