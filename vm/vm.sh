#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
fi

VM_DIR="$ROOT_DIR/.zenophone/vm"
BASE_IMG="$VM_DIR/base-jammy.img"
DISK_IMG="$VM_DIR/disk.qcow2"
SEED_ISO="$VM_DIR/seed.iso"
SSH_KEY="$VM_DIR/id_ed25519"
PID_FILE="$VM_DIR/qemu.pid"
CONSOLE_LOG="$VM_DIR/console.log"

VM_SSH_PORT="${VM_SSH_PORT:-2222}"
VM_DISK_GB="${VM_DISK_GB:-24}"
VM_UBUNTU_IMG_URL="${VM_UBUNTU_IMG_URL:-https://cloud-images.ubuntu.com/jammy/current/jammy-server-cloudimg-amd64.img}"

SSH_OPTS=(
  -i "$SSH_KEY"
  -p "$VM_SSH_PORT"
  -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null
  -o LogLevel=ERROR
  -o ConnectTimeout=5
)

SCP_OPTS=(
  -i "$SSH_KEY"
  -P "$VM_SSH_PORT"
  -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null
  -o LogLevel=ERROR
  -o ConnectTimeout=5
)

compute_vm_resources() {
  local host_ram_mb host_cpus
  host_ram_mb="$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 8192)"
  host_cpus="$(nproc 2>/dev/null || echo 2)"

  if [[ "${VM_RAM_MB:-auto}" == "auto" ]]; then
    if (( host_ram_mb >= 14000 )); then
      RESOLVED_RAM_MB=6144
    elif (( host_ram_mb >= 7000 )); then
      RESOLVED_RAM_MB=4096
    else
      RESOLVED_RAM_MB=3072
    fi
  else
    RESOLVED_RAM_MB="$VM_RAM_MB"
  fi

  if [[ "${VM_CPUS:-auto}" == "auto" ]]; then
    if (( host_cpus >= 4 )); then
      RESOLVED_CPUS=$(( host_cpus - 1 ))
      if (( RESOLVED_CPUS > 6 )); then
        RESOLVED_CPUS=6
      fi
    else
      RESOLVED_CPUS=2
    fi
  else
    RESOLVED_CPUS="$VM_CPUS"
  fi
}

is_running() {
  if [[ -f "$PID_FILE" ]]; then
    local pid
    pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
  fi
  return 1
}

vm_init() {
  mkdir -p "$VM_DIR"

  if [[ ! -f "$SSH_KEY" ]]; then
    echo "[VM] Generating SSH keypair at $SSH_KEY..."
    ssh-keygen -t ed25519 -N "" -f "$SSH_KEY" -C "zenophone-vm" >/dev/null
    chmod 600 "$SSH_KEY"
  fi

  if [[ ! -f "$BASE_IMG" ]]; then
    echo "[VM] Downloading Ubuntu 22.04 Cloud Image (~650 MB, one-time)..."
    curl -fL --progress-bar "$VM_UBUNTU_IMG_URL" -o "${BASE_IMG}.tmp"
    mv "${BASE_IMG}.tmp" "$BASE_IMG"
  fi

  if [[ ! -f "$DISK_IMG" ]]; then
    echo "[VM] Creating thin-provisioned ${VM_DISK_GB}G qcow2 disk..."
    qemu-img create -f qcow2 -F qcow2 -b "$BASE_IMG" "$DISK_IMG" "${VM_DISK_GB}G" >/dev/null
  fi

  if [[ ! -f "$SEED_ISO" ]]; then
    echo "[VM] Building cloud-init seed ISO (Docker + binder_linux setup)..."
    local pubkey rendered
    pubkey="$(cat "${SSH_KEY}.pub")"
    rendered="$VM_DIR/user-data"
    sed "s|__SSH_PUBKEY__|${pubkey}|g" "$ROOT_DIR/vm/cloud-init/user-data.tmpl" > "$rendered"
    cloud-localds "$SEED_ISO" "$rendered" "$ROOT_DIR/vm/cloud-init/meta-data"
  fi
}

vm_wait_ready() {
  local timeout="${1:-420}"
  local start now elapsed
  start="$(date +%s)"

  echo "[VM] Waiting for SSH on 127.0.0.1:${VM_SSH_PORT}..."
  while true; do
    if ! is_running; then
      echo "ERROR: QEMU process exited unexpectedly! Last lines of $CONSOLE_LOG:"
      tail -n 40 "$CONSOLE_LOG" 2>/dev/null || true
      exit 1
    fi
    if ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" "true" >/dev/null 2>&1; then
      break
    fi
    now="$(date +%s)"
    elapsed=$(( now - start ))
    if (( elapsed > timeout )); then
      echo "ERROR: Timed out waiting for VM SSH after ${timeout}s."
      tail -n 30 "$CONSOLE_LOG" 2>/dev/null || true
      exit 1
    fi
    sleep 3
  done

  echo "[VM] SSH online! Waiting for Docker + binder_linux provisioning (first boot takes ~2-3 min)..."
  while true; do
    if ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" "test -f /var/lib/zenophone-ready" >/dev/null 2>&1; then
      # Ensure binder is loaded even after a VM restart
      ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" "sudo /usr/local/bin/zeno-init-binder.sh" >/dev/null 2>&1 || true
      break
    fi

    # Handle case where cloud-init rebooted into generic kernel and needs final binder init
    if ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" "test -f /var/lib/zeno-need-reboot" >/dev/null 2>&1; then
      ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" "sudo rm -f /var/lib/zeno-need-reboot && sudo /usr/local/bin/zeno-init-binder.sh && sudo touch /var/lib/zenophone-ready" >/dev/null 2>&1 || true
    fi

    now="$(date +%s)"
    elapsed=$(( now - start ))
    if (( elapsed > timeout )); then
      echo "ERROR: Timed out waiting for VM cloud-init provisioning after ${timeout}s."
      ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" "sudo tail -n 40 /var/log/cloud-init-output.log" 2>/dev/null || true
      exit 1
    fi
    echo "  ... provisioning VM (${elapsed}s elapsed)"
    sleep 8
  done

  echo "[VM] Ready! Kernel & binder status inside VM:"
  ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" 'echo "  Kernel : $(uname -r)"; ls -1 /dev/binder /dev/hwbinder /dev/vndbinder /dev/binderfs 2>/dev/null | sed "s/^/  Device : /"'
}

vm_start() {
  vm_init

  if is_running; then
    echo "[VM] KVM mini-VM is already running (PID $(cat "$PID_FILE"))."
    vm_wait_ready 180
    return 0
  fi

  compute_vm_resources

  local kvm_args=()
  if [[ -e /dev/kvm ]]; then
    if [[ ! -r /dev/kvm || ! -w /dev/kvm ]]; then
      sudo chmod 666 /dev/kvm 2>/dev/null || true
    fi
  fi

  if [[ -r /dev/kvm && -w /dev/kvm ]]; then
    kvm_args=(-enable-kvm -cpu host)
    echo "[VM] Starting KVM-accelerated Ubuntu mini-VM (${RESOLVED_CPUS} vCPU, ${RESOLVED_RAM_MB} MB RAM)..."
  else
    kvm_args=(-cpu max)
    echo "[VM] WARNING: /dev/kvm unavailable! Starting QEMU in TCG software mode (will be slower)."
  fi

  rm -f "$PID_FILE"
  qemu-system-x86_64 \
    "${kvm_args[@]}" \
    -name zenophone-vm \
    -m "$RESOLVED_RAM_MB" \
    -smp "$RESOLVED_CPUS" \
    -drive "file=${DISK_IMG},if=virtio,format=qcow2" \
    -drive "file=${SEED_ISO},if=virtio,format=raw" \
    -netdev "user,id=net0,hostfwd=tcp:127.0.0.1:${VM_SSH_PORT}-:22,hostfwd=tcp:0.0.0.0:5555-:5555,hostfwd=tcp:0.0.0.0:5556-:5556,hostfwd=tcp:0.0.0.0:5557-:5557,hostfwd=tcp:0.0.0.0:5558-:5558" \
    -device virtio-net-pci,netdev=net0 \
    -display none \
    -serial "file:${CONSOLE_LOG}" \
    -daemonize \
    -pidfile "$PID_FILE"

  vm_wait_ready 480
}

vm_stop() {
  if ! is_running; then
    echo "[VM] Mini-VM is not running."
    rm -f "$PID_FILE"
    return 0
  fi

  local pid
  pid="$(cat "$PID_FILE")"
  echo "[VM] Gracefully shutting down mini-VM (PID ${pid})..."
  ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" "sudo poweroff" >/dev/null 2>&1 || true

  for _ in $(seq 1 20); do
    if ! kill -0 "$pid" 2>/dev/null; then
      rm -f "$PID_FILE"
      echo "[VM] Stopped."
      return 0
    fi
    sleep 1
  done

  echo "[VM] Force-stopping PID ${pid}..."
  kill -9 "$pid" 2>/dev/null || true
  rm -f "$PID_FILE"
}

vm_status() {
  if is_running; then
    echo "[VM] Status: RUNNING (PID $(cat "$PID_FILE"), SSH 127.0.0.1:${VM_SSH_PORT})"
    ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" 'echo "  Kernel : $(uname -r)"; echo "  Memory : $(free -h | awk "/Mem:/ {print \$3 \" / \" \$2}")"; echo "  Disk   : $(df -h / | awk "NR==2 {print \$3 \" / \" \$2 \" (\" \$5 \")\"}")"; echo "  Binder : $(ls /dev/binder /dev/binderfs 2>/dev/null | tr "\n" " ")"' 2>/dev/null || echo "  (SSH still booting...)"
  else
    echo "[VM] Status: STOPPED"
  fi
}

vm_exec() {
  if ! is_running; then
    echo "ERROR: Mini-VM is not running. Start it with './zenophone.sh up' or './vm/vm.sh start'."
    exit 1
  fi
  ssh "${SSH_OPTS[@]}" "zeno@127.0.0.1" "$@"
}

vm_copy() {
  if ! is_running; then
    echo "ERROR: Mini-VM is not running."
    exit 1
  fi
  scp -r "${SCP_OPTS[@]}" "$1" "zeno@127.0.0.1:$2"
}

vm_destroy() {
  vm_stop
  echo "[VM] Removing VM overlay disk and seed ISO (keeping base Ubuntu image cached)..."
  rm -f "$DISK_IMG" "$SEED_ISO" "$CONSOLE_LOG" "$VM_DIR/user-data"
  echo "[VM] Done. Next './zenophone.sh up' will create a fresh VM."
}

case "${1:-status}" in
  init) vm_init ;;
  start) vm_start ;;
  stop) vm_stop ;;
  restart) vm_stop; vm_start ;;
  status) vm_status ;;
  ssh)
    shift || true
    vm_exec "$@"
    ;;
  exec)
    shift
    vm_exec "$@"
    ;;
  copy)
    shift
    vm_copy "$1" "$2"
    ;;
  logs)
    tail -n "${2:-80}" "$CONSOLE_LOG" 2>/dev/null || echo "No console log yet."
    ;;
  destroy) vm_destroy ;;
  *)
    echo "Usage: $0 {init|start|stop|restart|status|ssh|exec <cmd>|copy <src> <dst>|logs|destroy}"
    exit 1
    ;;
esac
