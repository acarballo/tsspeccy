#!/usr/bin/env bash
set -euo pipefail

# Create a Proxmox VE LXC and install tsspeccy.
#
# Usage (on the Proxmox VE host, as root):
#   TSSPECCY_REPO_URL="https://github.com/acarballo/tsspeccy.git" \
#     bash -c "$(curl -fsSL https://raw.githubusercontent.com/acarballo/tsspeccy/main/deploy/proxmox/tsspeccy.sh)"
#
# Optional variables:
#   CTID, CT_HOSTNAME, CT_CORES, CT_RAM, CT_DISK, CT_STORAGE, CT_BRIDGE,
#   CT_TEMPLATE_STORAGE, DEBIAN_MAJOR, TSSPECCY_MODE, TSSPECCY_REPO_URL,
#   TSSPECCY_VERSION (main)
#
# TSSPECCY_MODE can be: interactive, default, advanced or noninteractive.

APP="Tsspeccy"
CTID="${CTID:-}"
CT_HOSTNAME="${CT_HOSTNAME:-tsspeccy}"
CT_CORES="${CT_CORES:-2}"
CT_RAM="${CT_RAM:-1024}"
CT_DISK="${CT_DISK:-4}"
CT_STORAGE="${CT_STORAGE:-local-lvm}"
CT_BRIDGE="${CT_BRIDGE:-vmbr0}"
CT_TEMPLATE_STORAGE="${CT_TEMPLATE_STORAGE:-local}"
DEBIAN_MAJOR="${DEBIAN_MAJOR:-13}"
TSSPECCY_VERSION="${TSSPECCY_VERSION:-main}"
HOST_ARCH="$(dpkg --print-architecture 2>/dev/null || true)"
REPO_URL="${TSSPECCY_REPO_URL:-https://github.com/acarballo/tsspeccy.git}"
MODE="${TSSPECCY_MODE:-interactive}"
APP_DIR="/srv/tsspeccy/app"
HAS_WHIPTAIL=0
STEP=0
TOTAL_STEPS=6
CURRENT_STEP=""

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_RESET=$'\033[0m'
  C_BLUE=$'\033[1;34m'
  C_GREEN=$'\033[1;32m'
  C_YELLOW=$'\033[1;33m'
  C_RED=$'\033[1;31m'
  C_BOLD=$'\033[1m'
else
  C_RESET=""
  C_BLUE=""
  C_GREEN=""
  C_YELLOW=""
  C_RED=""
  C_BOLD=""
fi

msg_info() { printf '%s[INFO]%s %s\n' "$C_BLUE" "$C_RESET" "$*"; }
msg_ok() { printf '%s[OK]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
msg_warn() { printf '%s[WARN]%s %s\n' "$C_YELLOW" "$C_RESET" "$*"; }
msg_error() { printf '%s[ERROR]%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; }

header() {
  printf '\n%s╭────────────────────────────────────────────╮%s\n' "$C_BLUE" "$C_RESET"
  printf '%s│%s  %sTsspeccy · Instalador Proxmox VE%s        %s│%s\n' \
    "$C_BLUE" "$C_RESET" "$C_BOLD" "$C_RESET" "$C_BLUE" "$C_RESET"
  printf '%s│%s  Emulador ZX Spectrum 48K                 %s│%s\n' \
    "$C_BLUE" "$C_RESET" "$C_BLUE" "$C_RESET"
  printf '%s╰────────────────────────────────────────────╯%s\n\n' "$C_BLUE" "$C_RESET"
}

step() {
  STEP=$((STEP + 1))
  CURRENT_STEP="$*"
  printf '\n%s[%d/%d]%s %s\n' "$C_BLUE" "$STEP" "$TOTAL_STEPS" "$C_RESET" "$*"
}

on_error() {
  local code=$?
  if [[ -n "$CURRENT_STEP" ]]; then
    msg_error "Failed step: ${CURRENT_STEP} (exit code ${code})."
    printf 'Review the output above and run the installer again.\n' >&2
  fi
  exit "$code"
}

trap on_error ERR

if [[ "${EUID}" -ne 0 ]]; then
  msg_error "Run as root on the Proxmox VE host."
  exit 1
fi

if ! command -v pct >/dev/null 2>&1; then
  msg_error "This does not look like a Proxmox VE host (pct command missing)."
  exit 1
fi

if [[ -z "$HOST_ARCH" ]]; then
  case "$(uname -m)" in
    x86_64 | amd64) HOST_ARCH="amd64" ;;
    aarch64 | arm64) HOST_ARCH="arm64" ;;
  esac
fi

if [[ "$HOST_ARCH" != "amd64" && "$HOST_ARCH" != "arm64" ]]; then
  msg_error "Unsupported architecture: ${HOST_ARCH:-unknown}. Expected amd64 or arm64."
  exit 1
fi

case "$MODE" in
  interactive | default | advanced | noninteractive) ;;
  *)
    msg_error "Invalid TSSPECCY_MODE: ${MODE}. Use interactive, default, advanced or noninteractive."
    exit 1
    ;;
esac

if [[ ! -t 0 || ! -t 1 ]]; then
  if [[ "$MODE" != "noninteractive" ]]; then
    msg_warn "No interactive terminal; using default values."
    MODE="noninteractive"
  fi
fi

if [[ -z "$CTID" ]]; then
  CTID="$(pvesh get /cluster/nextid)"
fi

ensure_whiptail() {
  if command -v whiptail >/dev/null 2>&1; then
    HAS_WHIPTAIL=1
    return 0
  fi

  if [[ "$MODE" == "noninteractive" || ! -t 0 ]]; then
    return 0
  fi

  msg_warn "whiptail is not installed; falling back to the text menu."
  if command -v apt-get >/dev/null 2>&1; then
    if apt-get update -qq >/dev/null 2>&1 &&
      apt-get install -y --no-install-recommends whiptail >/dev/null 2>&1; then
      HAS_WHIPTAIL=1
      msg_ok "whiptail installed."
    else
      msg_warn "Could not install whiptail; continuing with the text menu."
    fi
  fi
  return 0
}

wt() {
  whiptail --backtitle "Tsspeccy · Proxmox VE" "$@"
}

choose_mode() {
  local choice

  if ((HAS_WHIPTAIL)); then
    choice="$(wt --title "Tsspeccy installation" \
      --ok-button "Select" --cancel-button "Exit" \
      --menu "\nHow do you want to install Tsspeccy?\n" \
      20 72 6 \
      "default" "Recommended install (Debian ${DEBIAN_MAJOR}, 2 CPU, 1 GB RAM, 4 GB)" \
      "advanced" "Advanced settings (resources, storage, network and repository)" \
      "exit" "Exit" \
      3>&1 1>&2 2>&3)" || exit 0
    MODE="$choice"
    return
  fi

  printf '%s\n' "Installation options:" \
    "  1) Recommended install" \
    "  2) Advanced settings" \
    "  3) Exit"
  while true; do
    read -r -p "Select [1-3]: " choice
    case "${choice:-1}" in
      1) MODE="default"; return ;;
      2) MODE="advanced"; return ;;
      3 | q | Q) MODE="exit"; return ;;
      *) msg_warn "Invalid option: ${choice}" ;;
    esac
  done
}

advanced_settings() {
  local value
  if ((HAS_WHIPTAIL)); then
    value="$(wt --title "CTID" --inputbox "Container ID:" 10 60 "$CTID" 3>&1 1>&2 2>&3)" || exit 0
    CTID="$value"
    value="$(wt --title "Hostname" --inputbox "Hostname:" 10 60 "$CT_HOSTNAME" 3>&1 1>&2 2>&3)" || exit 0
    CT_HOSTNAME="$value"
    value="$(wt --title "CPU" --inputbox "CPU cores:" 10 60 "$CT_CORES" 3>&1 1>&2 2>&3)" || exit 0
    CT_CORES="$value"
    value="$(wt --title "RAM" --inputbox "RAM (MB):" 10 60 "$CT_RAM" 3>&1 1>&2 2>&3)" || exit 0
    CT_RAM="$value"
    value="$(wt --title "Disk" --inputbox "Disk (GB):" 10 60 "$CT_DISK" 3>&1 1>&2 2>&3)" || exit 0
    CT_DISK="$value"
    value="$(wt --title "Storage" --inputbox "Container storage:" 10 60 "$CT_STORAGE" 3>&1 1>&2 2>&3)" || exit 0
    CT_STORAGE="$value"
    value="$(wt --title "Bridge" --inputbox "Network bridge:" 10 60 "$CT_BRIDGE" 3>&1 1>&2 2>&3)" || exit 0
    CT_BRIDGE="$value"
    value="$(wt --title "Repository" --inputbox "Git repository URL:" 10 72 "$REPO_URL" 3>&1 1>&2 2>&3)" || exit 0
    REPO_URL="$value"
    value="$(wt --title "Version" --inputbox "Version (main, latest, vX.Y.Z):" 10 60 "$TSSPECCY_VERSION" 3>&1 1>&2 2>&3)" || exit 0
    TSSPECCY_VERSION="$value"
    return
  fi

  read -r -p "CTID [${CTID}]: " value; CTID="${value:-$CTID}"
  read -r -p "Hostname [${CT_HOSTNAME}]: " value; CT_HOSTNAME="${value:-$CT_HOSTNAME}"
  read -r -p "CPU [${CT_CORES}]: " value; CT_CORES="${value:-$CT_CORES}"
  read -r -p "RAM MB [${CT_RAM}]: " value; CT_RAM="${value:-$CT_RAM}"
  read -r -p "Disk GB [${CT_DISK}]: " value; CT_DISK="${value:-$CT_DISK}"
  read -r -p "Storage [${CT_STORAGE}]: " value; CT_STORAGE="${value:-$CT_STORAGE}"
  read -r -p "Bridge [${CT_BRIDGE}]: " value; CT_BRIDGE="${value:-$CT_BRIDGE}"
  read -r -p "Repository URL [${REPO_URL}]: " value; REPO_URL="${value:-$REPO_URL}"
  read -r -p "Version [${TSSPECCY_VERSION}]: " value; TSSPECCY_VERSION="${value:-$TSSPECCY_VERSION}"
}

validate_config() {
  if ! [[ "$CTID" =~ ^[0-9]+$ ]]; then
    msg_error "Invalid CTID: ${CTID}"
    exit 1
  fi
  if pct status "$CTID" >/dev/null 2>&1; then
    msg_error "CTID ${CTID} already exists."
    exit 1
  fi
  if ! [[ "$CT_HOSTNAME" =~ ^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]]; then
    msg_error "Invalid hostname: ${CT_HOSTNAME}"
    exit 1
  fi
  if ! [[ "$CT_CORES" =~ ^[0-9]+$ ]] || ((CT_CORES < 1)); then
    msg_error "Invalid CPU count: ${CT_CORES}"
    exit 1
  fi
  if ! [[ "$CT_RAM" =~ ^[0-9]+$ ]] || ((CT_RAM < 256)); then
    msg_error "Invalid RAM: ${CT_RAM}"
    exit 1
  fi
  if ! [[ "$CT_DISK" =~ ^[0-9]+$ ]] || ((CT_DISK < 1)); then
    msg_error "Invalid disk size: ${CT_DISK}"
    exit 1
  fi
  if [[ -z "$CT_STORAGE" || -z "$CT_BRIDGE" || -z "$REPO_URL" ]]; then
    msg_error "Storage, bridge and repository URL are required."
    exit 1
  fi
  if ! [[ "$TSSPECCY_VERSION" =~ ^(main|edge|latest|v[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
    msg_error "Invalid TSSPECCY_VERSION: ${TSSPECCY_VERSION}."
    msg_error "Use main, edge, latest or a vX.Y.Z tag."
    exit 1
  fi
}

resolve_target_ref() {
  local latest

  case "$TSSPECCY_VERSION" in
    main | edge)
      printf 'main'
      ;;
    latest)
      latest="$(pct exec "$CTID" -- git ls-remote --tags --refs "$REPO_URL" 'refs/tags/v*' |
        awk -F/ '{print $NF}' |
        grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' |
        sort -V |
        tail -n 1 || true)"

      if [[ -z "$latest" ]]; then
        msg_warn "No stable vX.Y.Z tags found; using main." >&2
        printf 'main'
      else
        printf '%s' "$latest"
      fi
      ;;
    v*)
      if ! pct exec "$CTID" -- git ls-remote --tags --refs "$REPO_URL" \
        "refs/tags/${TSSPECCY_VERSION}" | grep -q .; then
        msg_error "Tag ${TSSPECCY_VERSION} does not exist in ${REPO_URL}." >&2
        exit 1
      fi
      printf '%s' "$TSSPECCY_VERSION"
      ;;
  esac
}

summary() {
  cat <<EOF
Container:      ${CTID} (${CT_HOSTNAME})
System:         Debian ${DEBIAN_MAJOR} (${HOST_ARCH})
Resources:      ${CT_CORES} CPU · ${CT_RAM} MB RAM · ${CT_DISK} GB disk
Storage:        ${CT_STORAGE} (container) · ${CT_TEMPLATE_STORAGE} (templates)
Network:        ${CT_BRIDGE} · DHCP
Version:        ${TSSPECCY_VERSION}
Repository:     ${REPO_URL}
EOF
}

confirm_install() {
  printf '\n%sInstallation summary%s\n' "$C_BOLD" "$C_RESET"
  summary

  if [[ "$MODE" == "noninteractive" ]]; then
    return 0
  fi

  local answer
  if ((HAS_WHIPTAIL)); then
    if ! wt --title "Confirm installation" \
      --yesno "$(summary)\n\nCreate the container and continue?" \
      22 78 --yes-button "Create" --no-button "Cancel"; then
      msg_warn "Installation cancelled."
      exit 0
    fi
    return 0
  fi

  read -r -p "Create the container and continue? [Y/n]: " answer
  case "${answer,,}" in
    "" | s | si | y | yes) ;;
    *)
      msg_warn "Installation cancelled."
      exit 0
      ;;
  esac
}

header
ensure_whiptail

if [[ "$MODE" == "interactive" ]]; then
  choose_mode
fi

if [[ "$MODE" == "exit" ]]; then
  exit 0
fi

if [[ "$MODE" == "advanced" ]]; then
  advanced_settings
fi

validate_config
confirm_install

step "Preparing Debian ${DEBIAN_MAJOR} template"
pveam update >/dev/null 2>&1 || true
TEMPLATE_NAME="$(pveam available --section system |
  awk -v pattern="debian-${DEBIAN_MAJOR}-standard" \
    -v arch="_${HOST_ARCH}." \
    'index($2, pattern) == 1 && index($2, arch) > 0 {print $2}' |
  sort -V | tail -1)"
if [[ -z "$TEMPLATE_NAME" ]]; then
  msg_error "No debian-${DEBIAN_MAJOR}-standard template found for ${HOST_ARCH}."
  msg_error "Run 'pveam update' or check 'pveam available --section system'."
  exit 1
fi

if ! pveam list "$CT_TEMPLATE_STORAGE" | grep -q "$TEMPLATE_NAME"; then
  msg_info "Downloading ${TEMPLATE_NAME}"
  pveam download "$CT_TEMPLATE_STORAGE" "$TEMPLATE_NAME"
fi

TEMPLATE="${CT_TEMPLATE_STORAGE}:vztmpl/${TEMPLATE_NAME}"
msg_ok "Template ready: ${TEMPLATE_NAME}"

step "Creating container ${CTID} (${CT_HOSTNAME})"
pct create "$CTID" "$TEMPLATE" \
  --hostname "$CT_HOSTNAME" \
  --cores "$CT_CORES" \
  --memory "$CT_RAM" \
  --rootfs "${CT_STORAGE}:${CT_DISK}" \
  --net0 "name=eth0,bridge=${CT_BRIDGE},ip=dhcp" \
  --unprivileged 1 \
  --features nesting=1 \
  --onboot 1
pct start "$CTID"
msg_ok "Container started."

step "Waiting for network"
for _ in $(seq 1 30); do
  if pct exec "$CTID" -- ip -4 addr show eth0 2>/dev/null | grep -q "inet "; then
    break
  fi
  sleep 2
done
msg_ok "Network available."

step "Installing basic dependencies"
pct exec "$CTID" -- bash -c \
  "apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git"
msg_ok "Basic dependencies installed."

step "Cloning Tsspeccy"
TARGET_REF="$(resolve_target_ref)"
pct exec "$CTID" -- mkdir -p /srv/tsspeccy
pct exec "$CTID" -- git clone --branch "$TARGET_REF" "$REPO_URL" "$APP_DIR"
msg_ok "Repository cloned at ${TARGET_REF}."

step "Running installer"
pct exec "$CTID" -- env \
  TSSPECCY_VERSION="${TSSPECCY_VERSION}" \
  bash "${APP_DIR}/deploy/install.sh"

IP="$(pct exec "$CTID" -- hostname -I | awk '{print $1}')"
printf '\n'
msg_ok "${APP} installed in container ${CTID}."
cat <<EOF
  Web:        http://${IP}/
  App:        ${APP_DIR}
  ROMs:      /srv/tsspeccy/roms/
  Version:    ${TARGET_REF}
  Update:     pct exec ${CTID} -- update
EOF
