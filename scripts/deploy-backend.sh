#!/usr/bin/env bash
# =============================================================================
# scripts/deploy-backend.sh -- build, push and deploy the kastu backend to Cloud Run
# =============================================================================
#
# This script is the SINGLE SOURCE OF TRUTH for the Cloud Run service flags.
# .github/workflows/deploy.yml calls it with --image (after building/pushing the
# image itself); humans run it directly for the first deploy or hotfixes.
#
# Prereqs: scripts/gcp-bootstrap.sh has been run for the project; you are logged
# in with `gcloud auth login`; docker is installed (or use --cloud-build).
#
# Usage:
#   scripts/deploy-backend.sh                    # build locally with docker, push, deploy
#   scripts/deploy-backend.sh --cloud-build      # build with Cloud Build instead of local docker
#   scripts/deploy-backend.sh --image IMAGE_URI  # skip build; deploy an already-pushed image
#   scripts/deploy-backend.sh --no-smoke-test    # skip the /api/health check
#
# Environment overrides (defaults in brackets):
#   PROJECT_ID       [gcloud config get-value project]
#   REGION           [asia-south1]
#   SERVICE          [kastu-api]
#   AR_REPO          [kastu]               Artifact Registry docker repo
#   IMAGE_TAG        [git short sha, else timestamp]
#   RUNTIME_SA       [kastu-run@PROJECT_ID.iam.gserviceaccount.com]
#   CORS_ORIGINS     [https://kastu.vercel.app]   comma-separated list is fine
#   AUTO_SEED_DEV_USER [true]
#   MIN_INSTANCES [0]  MAX_INSTANCES [3]
#
# Secrets (must already exist in Secret Manager -- created by gcp-bootstrap.sh):
#   GROQ_API_KEYS, JWT_SECRET, DEV_USER_PASSWORD, ADMIN_PASSWORD
#
# Prints the service URL on success (last line of stdout is the bare URL).
# =============================================================================
set -euo pipefail

log() { printf '\033[1;34m==>\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

IMAGE=""
BUILD_MODE="local"
SMOKE_TEST=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --image) IMAGE="${2:?--image needs a value}"; shift 2 ;;
    --image=*) IMAGE="${1#*=}"; shift ;;
    --cloud-build) BUILD_MODE="cloud"; shift ;;
    --no-smoke-test) SMOKE_TEST=0; shift ;;
    -h|--help) sed -n '3,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
done

command -v gcloud >/dev/null || die "gcloud CLI not found"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_ID="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
[[ -n "$PROJECT_ID" ]] || die "PROJECT_ID not set and no default gcloud project configured"
REGION="${REGION:-asia-south1}"
SERVICE="${SERVICE:-kastu-api}"
AR_REPO="${AR_REPO:-kastu}"
RUNTIME_SA="${RUNTIME_SA:-kastu-run@${PROJECT_ID}.iam.gserviceaccount.com}"
CORS_ORIGINS="${CORS_ORIGINS:-https://kastu.vercel.app}"
AUTO_SEED_DEV_USER="${AUTO_SEED_DEV_USER:-true}"
MIN_INSTANCES="${MIN_INSTANCES:-0}"
MAX_INSTANCES="${MAX_INSTANCES:-3}"

if [[ -z "$IMAGE" ]]; then
  if [[ -z "${IMAGE_TAG:-}" ]]; then
    IMAGE_TAG="$(git -C "$REPO_ROOT" rev-parse --short=12 HEAD 2>/dev/null || date -u +%Y%m%d%H%M%S)"
    # Mark builds from a dirty tree so they never collide with a CI-built sha tag.
    if ! git -C "$REPO_ROOT" diff --quiet HEAD -- backend Dockerfile 2>/dev/null; then
      IMAGE_TAG="${IMAGE_TAG}-dirty-$(date -u +%H%M%S)"
    fi
  fi
  IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/backend:${IMAGE_TAG}"

  case "$BUILD_MODE" in
    local)
      command -v docker >/dev/null || die "docker not found (use --cloud-build)"
      log "Configuring docker auth for ${REGION}-docker.pkg.dev"
      gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet >/dev/null
      log "Building ${IMAGE} (linux/amd64)"
      # --provenance/--sbom off: one plain manifest per push, nothing orphaned to clean up
      docker build --platform linux/amd64 --provenance=false --sbom=false -t "$IMAGE" -f "$REPO_ROOT/Dockerfile" "$REPO_ROOT"
      log "Pushing ${IMAGE}"
      docker push "$IMAGE"
      ;;
    cloud)
      # Cloud Build reads .gcloudignore, not .dockerignore; use a tight ignore file
      # so we only upload what the Dockerfile needs.
      log "Building ${IMAGE} with Cloud Build"
      gcloud builds submit "$REPO_ROOT" \
        --project="$PROJECT_ID" \
        --region="$REGION" \
        --tag="$IMAGE" \
        --ignore-file="scripts/cloudbuild.gcloudignore"
      ;;
  esac
fi

log "Deploying ${SERVICE} in ${REGION} (project ${PROJECT_ID})"
log "  image: ${IMAGE}"

# '^##^' switches gcloud's list delimiter so CORS_ORIGINS may contain commas.
ENV_VARS="^##^ENVIRONMENT=production##STORAGE_BACKEND=firestore##GOOGLE_CLOUD_PROJECT=${PROJECT_ID}##CORS_ORIGINS=${CORS_ORIGINS}##AUTO_SEED_DEV_USER=${AUTO_SEED_DEV_USER}##ADMIN_EMAIL=${ADMIN_EMAIL:-admin@kastu.ai}"
SECRETS="GROQ_API_KEYS=GROQ_API_KEYS:latest,JWT_SECRET=JWT_SECRET:latest,DEV_USER_PASSWORD=DEV_USER_PASSWORD:latest,ADMIN_PASSWORD=ADMIN_PASSWORD:latest"

gcloud run deploy "$SERVICE" \
  --project="$PROJECT_ID" \
  --region="$REGION" \
  --image="$IMAGE" \
  --platform=managed \
  --service-account="$RUNTIME_SA" \
  --allow-unauthenticated \
  --port=8080 \
  --timeout=3600 \
  --session-affinity \
  --min-instances="$MIN_INSTANCES" \
  --max-instances="$MAX_INSTANCES" \
  --concurrency=80 \
  --cpu=1 \
  --memory=512Mi \
  --cpu-boost \
  --execution-environment=gen2 \
  --startup-probe="httpGet.path=/api/health,httpGet.port=8080,initialDelaySeconds=0,periodSeconds=3,timeoutSeconds=2,failureThreshold=20" \
  --set-env-vars="$ENV_VARS" \
  --set-secrets="$SECRETS" \
  --labels="app=kastu,component=backend" \
  --quiet >&2

URL="$(gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --format='value(status.url)')"
[[ -n "$URL" ]] || die "could not read service URL"

if [[ "$SMOKE_TEST" == 1 ]]; then
  log "Smoke-testing ${URL}/api/health"
  ok=0
  for i in $(seq 1 10); do
    if body="$(curl -fsS --max-time 10 "${URL}/api/health")"; then
      printf '%s\n' "$body" >&2
      if grep -q '"status" *: *"ok"' <<<"$body"; then ok=1; break; fi
    fi
    log "  attempt ${i}/10 failed; retrying in 5s"
    sleep 5
  done
  [[ "$ok" == 1 ]] || die "health check failed for ${URL}/api/health"
fi

# ---------------------------------------------------------------------------
# Prune old images so Artifact Registry storage doesn't grow (and bill) forever.
# Keeps the KEEP_IMAGES newest digests plus whatever the live revision runs.
if [[ "${KEEP_IMAGES:-2}" -gt 0 ]]; then
  PKG="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/backend"
  LIVE_IMAGE="$(gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" \
    --format='value(spec.template.spec.containers[0].image)')"
  mapfile -t DIGESTS < <(gcloud artifacts docker images list "$PKG" --project="$PROJECT_ID" \
    --include-tags --filter='tags:*' --sort-by=~UPDATE_TIME --format='value(version)' 2>/dev/null || true)
  log "Pruning old images (keeping ${KEEP_IMAGES:-2} newest of ${#DIGESTS[@]})"
  for d in "${DIGESTS[@]:${KEEP_IMAGES:-2}}"; do
    [[ -n "$d" && "$LIVE_IMAGE" != *"$d"* ]] || continue
    if gcloud artifacts docker images delete "${PKG}@${d}" --project="$PROJECT_ID" \
      --delete-tags --quiet >/dev/null 2>&1; then
      log "  deleted ${d:0:19}"
    else
      log "  could not delete ${d:0:19}"
    fi
  done
fi

log "Backend deployed: ${URL}"
log "  REST: ${URL}/api   WebSocket: ${URL/https:/wss:}/ws/{userId}?token=..."
echo "$URL"
