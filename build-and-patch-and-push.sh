#!/usr/bin/env bash
set -euo pipefail

# You may need to run:
# docker login -u mindcrime30
#
# Usage: ./build-and-push.sh [--patch] [--fail-on-vulns] [--skip-push]
#   --patch          Run Copacetic in-place OS patching if Trivy finds fixable OS vulns
#   --fail-on-vulns  Abort before pushing if HIGH/CRITICAL fixable vulns remain
#   --skip-push      Build, scan (and patch) only; do not tag/push anything
#
# Env overrides: SEVERITY, COPA_ADDR, REPORT_DIR

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO=mindcrime30/mayhem
LOCAL_IMAGE="${REPO}:latest"
CANDIDATE_IMAGE="${REPO}:candidate"
PATCHED_TAG="candidate-patched"
PATCHED_IMAGE="${REPO}:${PATCHED_TAG}"

SEVERITY="${SEVERITY:-HIGH,CRITICAL}"
# docker:// lets Copa use the buildkit built into Docker; set COPA_ADDR to
# e.g. tcp://127.0.0.1:1234 if you run a standalone buildkitd.
COPA_ADDR="${COPA_ADDR:-docker://}"
REPORT_DIR="${REPORT_DIR:-${SCRIPT_DIR}/.scan}"

DO_PATCH=1
FAIL_ON_VULNS=1
SKIP_PUSH=0
for arg in "$@"; do
  case "$arg" in
    --patch)          DO_PATCH=1 ;;
    --fail-on-vulns)  FAIL_ON_VULNS=1 ;;
    --skip-push)      SKIP_PUSH=1 ;;
    -h|--help)        sed -n '4,10p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

require() { command -v "$1" >/dev/null 2>&1 || { echo "ERROR: '$1' not found in PATH" >&2; exit 1; }; }
require docker
require trivy
[ "$DO_PATCH" -eq 1 ] && require copa

export GIT_SSH_COMMAND='ssh -i ~/.ssh/8layer8_github -o IdentitiesOnly=yes'
# Fargate runs linux/amd64; without this, builds on Apple Silicon target arm64.
export DOCKER_DEFAULT_PLATFORM=linux/amd64

mkdir -p "$REPORT_DIR"

# ---------------------------------------------------------------- build
# Build to a local candidate tag so nothing is pushed until it passes the gates.
docker build --no-cache -t "$CANDIDATE_IMAGE" -f "${SCRIPT_DIR}/Dockerfile" "${SCRIPT_DIR}"
FINAL_IMAGE="$CANDIDATE_IMAGE"

# ---------------------------------------------------------------- scan
echo "==> Trivy scan: $CANDIDATE_IMAGE"
trivy image --platform linux/amd64 --pkg-types os --ignore-unfixed \
  --format json --output "${REPORT_DIR}/trivy-os.json" "$CANDIDATE_IMAGE"
# Human-readable summary (full scan: OS + libraries, all fixable findings at SEVERITY)
trivy image --platform linux/amd64 --ignore-unfixed --severity "$SEVERITY" "$CANDIDATE_IMAGE" || true

# ---------------------------------------------------------------- patch (optional)
if [ "$DO_PATCH" -eq 1 ]; then
  FIXABLE_OS_VULNS="$(trivy image --platform linux/amd64 --pkg-types os --ignore-unfixed \
      --format json "$CANDIDATE_IMAGE" 2>/dev/null \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); print(sum(len(r.get("Vulnerabilities") or []) for r in d.get("Results",[])))')"

  if [ "${FIXABLE_OS_VULNS:-0}" -eq 0 ]; then
    echo "==> Copacetic: no fixable OS vulnerabilities, skipping patch"
  else
    echo "==> Copacetic: patching ${FIXABLE_OS_VULNS} fixable OS vulnerabilities"
    if copa patch -i "$CANDIDATE_IMAGE" -r "${REPORT_DIR}/trivy-os.json" \
         -t "$PATCHED_TAG" --addr "$COPA_ADDR"; then
      if docker image inspect "$PATCHED_IMAGE" >/dev/null 2>&1; then
        FINAL_IMAGE="$PATCHED_IMAGE"
        echo "==> Re-scanning patched image"
        trivy image --platform linux/amd64 --ignore-unfixed --severity "$SEVERITY" "$FINAL_IMAGE" || true
      else
        echo "WARN: Copa reported success but $PATCHED_IMAGE not found; using unpatched image" >&2
      fi
    else
      echo "WARN: Copa patch failed; using unpatched image" >&2
    fi
  fi
fi

# ---------------------------------------------------------------- gate
if ! trivy image --platform linux/amd64 --ignore-unfixed --severity "$SEVERITY" \
       --exit-code 1 --quiet "$FINAL_IMAGE" >/dev/null 2>&1; then
  echo "WARN: $FINAL_IMAGE still has fixable ${SEVERITY} vulnerabilities" >&2
  if [ "$FAIL_ON_VULNS" -eq 1 ]; then
    echo "ERROR: --fail-on-vulns set; aborting before push" >&2
    exit 1
  fi
fi

if [ "$SKIP_PUSH" -eq 1 ]; then
  echo "==> --skip-push set; final image is $FINAL_IMAGE"
  exit 0
fi

# ---------------------------------------------------------------- tag + push
# Only bump the version once the image has cleared the gates.
VERSION="$("${SCRIPT_DIR}/version.sh" patch)"

docker tag "$FINAL_IMAGE" "$LOCAL_IMAGE"
docker push "$LOCAL_IMAGE"

docker tag "$FINAL_IMAGE" "${REPO}:${VERSION}"
docker push "${REPO}:${VERSION}"

echo "==> Pushed ${LOCAL_IMAGE} and ${REPO}:${VERSION}"

