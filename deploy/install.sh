#!/usr/bin/env bash
set -euo pipefail

# Install tsspeccy in an LXC (Debian 13/12 / Ubuntu 24.04).
# Usage: sudo env TSSPECCY_VERSION=main ./deploy/install.sh
# Requires the repository cloned in APP_DIR (default /srv/tsspeccy/app).

APP_DIR="${APP_DIR:-/srv/tsspeccy/app}"
WEB_DIR="${WEB_DIR:-/var/www/tsspeccy}"
TSSPECCY_VERSION="${TSSPECCY_VERSION:-main}"
NODE_MAJOR="${NODE_MAJOR:-24}"
STEP=0
TOTAL_STEPS=7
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
  printf '%s│%s  %sTsspeccy · Instalador LXC%s               %s│%s\n' \
    "$C_BLUE" "$C_RESET" "$C_BOLD" "$C_RESET" "$C_BLUE" "$C_RESET"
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
  fi
  exit "$code"
}

trap on_error ERR

validate_version() {
  if ! [[ "${TSSPECCY_VERSION}" =~ ^(main|edge|latest|v[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
    msg_error "Invalid TSSPECCY_VERSION: ${TSSPECCY_VERSION}."
    msg_error "Use main, edge, latest or a vX.Y.Z tag."
    exit 1
  fi
}

set_env_version() {
  local value="$1"
  local env_file="${APP_DIR}/.env"
  if [[ ! -f "${env_file}" ]]; then
    printf 'TSSPECCY_VERSION=%s\n' "${value}" >"${env_file}"
  elif grep -q '^TSSPECCY_VERSION=' "${env_file}"; then
    sed -i "s#^TSSPECCY_VERSION=.*#TSSPECCY_VERSION=${value}#" "${env_file}"
  else
    printf '\nTSSPECCY_VERSION=%s\n' "${value}" >>"${env_file}"
  fi
}

publish_dist() {
  local staging old
  install -d "$(dirname "${WEB_DIR}")"
  staging="$(mktemp -d "$(dirname "${WEB_DIR}")/$(basename "${WEB_DIR}").tmp.XXXXXX")"
  cp -a "${APP_DIR}/dist/." "${staging}/"
  chmod -R a+rX "${staging}"

  old="$(dirname "${WEB_DIR}")/$(basename "${WEB_DIR}").prev"
  rm -rf "${old}"
  if [[ -d "${WEB_DIR}" ]]; then
    mv "${WEB_DIR}" "${old}"
  fi
  mv "${staging}" "${WEB_DIR}"

  if nginx -t && systemctl reload nginx && curl -fsS http://127.0.0.1/ >/dev/null 2>&1; then
    rm -rf "${old}"
  else
    rm -rf "${WEB_DIR}"
    if [[ -d "${old}" ]]; then
      mv "${old}" "${WEB_DIR}"
    fi
    msg_error "Nginx validation failed; restored the previous version."
    exit 1
  fi
}

if [[ "${EUID}" -ne 0 ]]; then
  msg_error "Run this script as root (sudo)."
  exit 1
fi

if [[ ! -d "${APP_DIR}" ]]; then
  msg_error "APP_DIR=${APP_DIR} does not exist. Clone the repository there first."
  exit 1
fi

validate_version
header

step "Installing system packages"
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl git nginx
msg_ok "System packages installed."

step "Installing Node.js ${NODE_MAJOR}"
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi
msg_ok "Node.js ready: $(node --version)"

step "Preparing application directory"
chown -R root:root "${APP_DIR}"
install -d /srv/tsspeccy/roms/games /srv/tsspeccy/roms/system
msg_ok "Application directory ready."

step "Installing dependencies and building"
cd "${APP_DIR}"
npm ci
npm run build
msg_ok "Application built."

step "Publishing static files"
publish_dist
msg_ok "Static files published in ${WEB_DIR}."

step "Installing update command"
install -m 0755 "${APP_DIR}/deploy/tsspeccy-update.sh" /usr/local/bin/tsspeccy-update
ln -sf /usr/local/bin/tsspeccy-update /usr/local/bin/update
set_env_version "${TSSPECCY_VERSION}"
msg_ok "Update command installed."

step "Configuring Nginx"
install -m 0644 "${APP_DIR}/deploy/nginx/tsspeccy.conf" /etc/nginx/sites-available/tsspeccy.conf
ln -sf /etc/nginx/sites-available/tsspeccy.conf /etc/nginx/sites-enabled/tsspeccy.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx
msg_ok "Nginx configured."

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
printf '\n'
msg_ok "Tsspeccy installed successfully."
if [[ -n "$IP" ]]; then
  printf '  Web:        http://%s/\n' "$IP"
else
  printf '  Web:        http://<lxc-ip>/\n'
fi
printf '  App:        %s\n' "${APP_DIR}"
printf '  ROMs:      /srv/tsspeccy/roms/\n'
printf '  Version:    %s\n' "${TSSPECCY_VERSION}"
printf '  Update:     sudo update\n'
