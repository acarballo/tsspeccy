#!/usr/bin/env bash
set -euo pipefail

# Update an LXC deployment to the requested version.
# Usage: sudo update
#        sudo env TSSPECCY_VERSION=v0.1.0 update
#        sudo env TSSPECCY_VERSION=main update

APP_DIR="${APP_DIR:-/srv/tsspeccy/app}"
WEB_DIR="${WEB_DIR:-/var/www/tsspeccy}"
ENV_FILE="${ENV_FILE:-${APP_DIR}/.env}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this script as root (sudo)." >&2
  exit 1
fi

cd "${APP_DIR}"

if [[ ! -d .git ]]; then
  echo "Run this script from a git clone of tsspeccy." >&2
  exit 1
fi

validate_version() {
  if ! [[ "${TSSPECCY_VERSION}" =~ ^(main|edge|latest|v[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
    echo "Invalid TSSPECCY_VERSION: ${TSSPECCY_VERSION}." >&2
    echo "Use main, edge, latest or a vX.Y.Z tag." >&2
    exit 1
  fi
}

set_env_version() {
  local value="$1"
  if [[ ! -f "${ENV_FILE}" ]]; then
    printf 'TSSPECCY_VERSION=%s\n' "${value}" >"${ENV_FILE}"
  elif grep -q '^TSSPECCY_VERSION=' "${ENV_FILE}"; then
    sed -i "s#^TSSPECCY_VERSION=.*#TSSPECCY_VERSION=${value}#" "${ENV_FILE}"
  else
    printf '\nTSSPECCY_VERSION=%s\n' "${value}" >>"${ENV_FILE}"
  fi
}

if [[ -z "${TSSPECCY_VERSION:-}" && -f "${ENV_FILE}" ]]; then
  TSSPECCY_VERSION="$(
    sed -n 's/^TSSPECCY_VERSION=//p' "${ENV_FILE}" |
      tail -n 1 |
      tr -d '"' |
      tr -d '\r'
  )"
fi
TSSPECCY_VERSION="${TSSPECCY_VERSION:-main}"
validate_version

echo "==> Checking for local changes"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "There are uncommitted local changes. Commit or stash them before updating." >&2
  exit 1
fi

echo "==> Fetching tags"
git fetch --tags --prune origin

latest_tag() {
  git tag --list 'v*' |
    grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' |
    sort -V |
    tail -n 1 || true
}

case "${TSSPECCY_VERSION}" in
  main | edge)
    TARGET_REF="main"
    ;;
  latest)
    TARGET_REF="$(latest_tag)"
    if [[ -z "${TARGET_REF}" ]]; then
      echo "==> No vX.Y.Z tags found; using main"
      TARGET_REF="main"
    fi
    ;;
  *)
    TARGET_REF="${TSSPECCY_VERSION}"
    if ! git rev-parse -q --verify "refs/tags/${TARGET_REF}" >/dev/null; then
      echo "Tag ${TARGET_REF} does not exist." >&2
      exit 1
    fi
    ;;
esac

if [[ "${TARGET_REF}" == "main" ]]; then
  echo "==> Deploying main"
  git checkout -B main origin/main
else
  echo "==> Deploying ${TARGET_REF}"
  git checkout --detach "${TARGET_REF}"
fi

set_env_version "${TSSPECCY_VERSION}"

echo "==> Installing dependencies and building"
npm ci
npm run build

echo "==> Publishing static files"
install -d "$(dirname "${WEB_DIR}")"
STAGING="$(mktemp -d "$(dirname "${WEB_DIR}")/$(basename "${WEB_DIR}").tmp.XXXXXX")"
OLD="$(dirname "${WEB_DIR}")/$(basename "${WEB_DIR}").prev"
cp -a "${APP_DIR}/dist/." "${STAGING}/"
chmod -R a+rX "${STAGING}"

rm -rf "${OLD}"
if [[ -d "${WEB_DIR}" ]]; then
  mv "${WEB_DIR}" "${OLD}"
fi
mv "${STAGING}" "${WEB_DIR}"

install -d /srv/tsspeccy/roms/games /srv/tsspeccy/roms/system
install -m 0644 "${APP_DIR}/deploy/nginx/tsspeccy.conf" /etc/nginx/sites-available/tsspeccy.conf
ln -sf /etc/nginx/sites-available/tsspeccy.conf /etc/nginx/sites-enabled/tsspeccy.conf

if ! nginx -t || ! systemctl reload nginx || ! curl -fsS http://127.0.0.1/ >/dev/null 2>&1; then
  rm -rf "${WEB_DIR}"
  if [[ -d "${OLD}" ]]; then
    mv "${OLD}" "${WEB_DIR}"
  fi
  echo "Nginx validation or health check failed; restored the previous version." >&2
  exit 1
fi

rm -rf "${OLD}"
echo "==> tsspeccy updated successfully (${TARGET_REF})."
