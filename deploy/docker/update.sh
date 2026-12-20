#!/usr/bin/env bash
set -euo pipefail

# Update a Docker deployment to the requested version.
# Usage: ./deploy/docker/update.sh
#        TSSPECCY_VERSION=v0.1.0 ./deploy/docker/update.sh
#        TSSPECCY_VERSION=main ./deploy/docker/update.sh

ROOT_DIR="${ROOT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
ENV_FILE="${ENV_FILE:-${ROOT_DIR}/docker.env}"

cd "${ROOT_DIR}"

if [[ ! -d .git ]]; then
  echo "Run this script from a git clone of tsspeccy." >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing ${ENV_FILE}. Copy docker.env.example and configure it." >&2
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
  if grep -q '^TSSPECCY_VERSION=' "${ENV_FILE}"; then
    sed -i "s#^TSSPECCY_VERSION=.*#TSSPECCY_VERSION=${value}#" "${ENV_FILE}"
  else
    printf '\nTSSPECCY_VERSION=%s\n' "${value}" >>"${ENV_FILE}"
  fi
}

if [[ -z "${TSSPECCY_VERSION:-}" ]]; then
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

echo "==> Rebuilding containers"
docker compose --env-file "${ENV_FILE}" up -d --build

echo "==> tsspeccy updated successfully (${TARGET_REF})."
