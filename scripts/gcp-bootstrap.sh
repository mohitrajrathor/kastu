#!/usr/bin/env bash
# =============================================================================
# scripts/gcp-bootstrap.sh -- one-time (idempotent) GCP setup for kastu
# =============================================================================
#
# Creates everything the backend and the GitHub deploy workflow need. Safe to
# re-run: existing resources are detected and left alone (secrets only get a
# new version when you explicitly pass a new value via the environment).
#
#   * APIs: run, artifactregistry, firestore, secretmanager, iamcredentials,
#           cloudbuild, sts (+ iam, cloudresourcemanager for the setup itself)
#   * Artifact Registry docker repo   REGION-docker.pkg.dev/PROJECT/kastu
#   * Firestore (Native mode) database "(default)" in REGION
#   * Runtime SA  kastu-run@      roles/datastore.user + secretAccessor on the 3 secrets
#   * Deployer SA kastu-deployer@ roles/run.admin, artifactregistry.writer (repo),
#                                 iam.serviceAccountUser on kastu-run
#   * Workload Identity Federation pool "github" + OIDC provider "github-oidc",
#     restricted to assertion.repository == GITHUB_REPO; the repo's principalSet
#     gets roles/iam.workloadIdentityUser on the deployer SA (no JSON keys)
#   * Secret Manager secrets GROQ_API_KEYS, JWT_SECRET, DEV_USER_PASSWORD, ADMIN_PASSWORD
#
# Usage:
#   scripts/gcp-bootstrap.sh [--project ID] [--region R] [--repo OWNER/NAME] [--set-gh-vars]
#
#   --set-gh-vars   also run `gh variable set ...` for the repo (needs `gh auth login`)
#
# Environment (all optional):
#   PROJECT_ID         [gcloud config get-value project]
#   REGION             [asia-south1]
#   GITHUB_REPO        [mohitrajrathor/kastu]
#   GROQ_API_KEYS      comma-separated Groq keys; prompted (hidden) if the secret
#                      does not exist yet. If set and the secret exists, a new
#                      version is added (= key rotation).
#   JWT_SECRET         [auto: openssl rand -hex 48] only used when creating
#   DEV_USER_PASSWORD  [Password123!] only used when creating (or set to rotate)
#   ADMIN_PASSWORD     [random]  admin dashboard login (admin@kastu.ai); read it back with
#                      gcloud secrets versions access latest --secret=ADMIN_PASSWORD
#
# Requires: gcloud (authenticated as a project Owner or equivalent), openssl.
# =============================================================================
set -euo pipefail

log()  { printf '\033[1;34m==>\033[0m %s\n' "$*" >&2; }
skip() { printf '    \033[2m%s (exists)\033[0m\n' "$*" >&2; }
die()  { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

SET_GH_VARS=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project) PROJECT_ID="${2:?}"; shift 2 ;;
    --region)  REGION="${2:?}"; shift 2 ;;
    --repo)    GITHUB_REPO="${2:?}"; shift 2 ;;
    --set-gh-vars) SET_GH_VARS=1; shift ;;
    -h|--help) sed -n '3,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
done

command -v gcloud  >/dev/null || die "gcloud CLI not found"
command -v openssl >/dev/null || die "openssl not found"

PROJECT_ID="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
[[ -n "$PROJECT_ID" ]] || die "PROJECT_ID not set and no default gcloud project configured"
REGION="${REGION:-asia-south1}"
GITHUB_REPO="${GITHUB_REPO:-mohitrajrathor/kastu}"

AR_REPO="kastu"
RUN_SA_NAME="kastu-run"
DEPLOYER_SA_NAME="kastu-deployer"
RUN_SA="${RUN_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
DEPLOYER_SA="${DEPLOYER_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
WIF_POOL="github"
WIF_PROVIDER="github-oidc"
SECRETS=(GROQ_API_KEYS JWT_SECRET DEV_USER_PASSWORD ADMIN_PASSWORD)

G=(--project="$PROJECT_ID" --quiet)

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')" \
  || die "cannot describe project ${PROJECT_ID} (does it exist / are you authenticated?)"

log "Project ${PROJECT_ID} (#${PROJECT_NUMBER}), region ${REGION}, GitHub repo ${GITHUB_REPO}"

# Retry wrapper: IAM is eventually consistent, so bindings on a just-created
# service account can fail for a few seconds.
retry() {
  local n=0
  until "$@"; do
    n=$((n + 1))
    [[ $n -ge 6 ]] && return 1
    log "  retrying in $((n * 5))s: $*"
    sleep $((n * 5))
  done
}

# ---------------------------------------------------------------------------
log "Enabling APIs (no-op if already enabled)"
gcloud services enable "${G[@]}" \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  firestore.googleapis.com \
  secretmanager.googleapis.com \
  iamcredentials.googleapis.com \
  cloudbuild.googleapis.com \
  sts.googleapis.com \
  iam.googleapis.com \
  cloudresourcemanager.googleapis.com

# ---------------------------------------------------------------------------
log "Artifact Registry repo '${AR_REPO}' in ${REGION}"
if gcloud artifacts repositories describe "$AR_REPO" --location="$REGION" "${G[@]}" >/dev/null 2>&1; then
  skip "$AR_REPO"
else
  gcloud artifacts repositories create "$AR_REPO" "${G[@]}" \
    --location="$REGION" --repository-format=docker \
    --description="kastu container images"
fi
# Storage costs money: let Artifact Registry itself delete everything except the
# 3 newest backend images (deploy-backend.sh also prunes right after each deploy).
log "  cleanup policy: keep 3 newest images, delete the rest"
gcloud artifacts repositories set-cleanup-policies "$AR_REPO" "${G[@]}" \
  --location="$REGION" --policy="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ar-cleanup-policy.json" --no-dry-run >/dev/null

# ---------------------------------------------------------------------------
log "Firestore (Native) database '(default)' in ${REGION}"
if gcloud firestore databases describe --database='(default)' "${G[@]}" >/dev/null 2>&1; then
  loc="$(gcloud firestore databases describe --database='(default)' "${G[@]}" --format='value(locationId)')"
  skip "(default) @ ${loc}"
  [[ "$loc" == "$REGION" ]] || log "  NOTE: existing database is in ${loc}, not ${REGION} (location is immutable)"
else
  gcloud firestore databases create "${G[@]}" \
    --database='(default)' --location="$REGION" --type=firestore-native
fi

# ---------------------------------------------------------------------------
ensure_sa() {
  local name="$1" display="$2"
  if gcloud iam service-accounts describe "${name}@${PROJECT_ID}.iam.gserviceaccount.com" "${G[@]}" >/dev/null 2>&1; then
    skip "$name"
  else
    gcloud iam service-accounts create "$name" "${G[@]}" --display-name="$display"
  fi
}
log "Service accounts"
ensure_sa "$RUN_SA_NAME"      "kastu Cloud Run runtime"
ensure_sa "$DEPLOYER_SA_NAME" "kastu GitHub Actions deployer"

log "IAM: runtime SA -> roles/datastore.user"
retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --quiet \
  --member="serviceAccount:${RUN_SA}" --role="roles/datastore.user" --condition=None >/dev/null

log "IAM: deployer SA -> roles/run.admin"
retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --quiet \
  --member="serviceAccount:${DEPLOYER_SA}" --role="roles/run.admin" --condition=None >/dev/null

log "IAM: deployer SA -> roles/artifactregistry.repoAdmin on repo ${AR_REPO}"
retry gcloud artifacts repositories add-iam-policy-binding "$AR_REPO" "${G[@]}" \
  --location="$REGION" \
  --member="serviceAccount:${DEPLOYER_SA}" --role="roles/artifactregistry.repoAdmin" >/dev/null

log "IAM: deployer SA -> roles/iam.serviceAccountUser on ${RUN_SA}"
retry gcloud iam service-accounts add-iam-policy-binding "$RUN_SA" "${G[@]}" \
  --member="serviceAccount:${DEPLOYER_SA}" --role="roles/iam.serviceAccountUser" >/dev/null

# ---------------------------------------------------------------------------
log "Workload Identity Federation pool '${WIF_POOL}'"
pool_state="$(gcloud iam workload-identity-pools describe "$WIF_POOL" --location=global "${G[@]}" --format='value(state)' 2>/dev/null || true)"
case "$pool_state" in
  ACTIVE)  skip "$WIF_POOL" ;;
  DELETED) log "  pool is soft-deleted; undeleting"
           gcloud iam workload-identity-pools undelete "$WIF_POOL" --location=global "${G[@]}" ;;
  *)       gcloud iam workload-identity-pools create "$WIF_POOL" --location=global "${G[@]}" \
             --display-name="GitHub Actions" ;;
esac

log "OIDC provider '${WIF_PROVIDER}' (restricted to ${GITHUB_REPO})"
ATTR_MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_owner=assertion.repository_owner,attribute.ref=assertion.ref,attribute.actor=assertion.actor"
ATTR_CONDITION="assertion.repository=='${GITHUB_REPO}'"
prov_state="$(gcloud iam workload-identity-pools providers describe "$WIF_PROVIDER" \
  --workload-identity-pool="$WIF_POOL" --location=global "${G[@]}" --format='value(state)' 2>/dev/null || true)"
case "$prov_state" in
  ACTIVE|DELETED)
    if [[ "$prov_state" == DELETED ]]; then
      log "  provider is soft-deleted; undeleting"
      gcloud iam workload-identity-pools providers undelete "$WIF_PROVIDER" \
        --workload-identity-pool="$WIF_POOL" --location=global "${G[@]}"
    else
      skip "$WIF_PROVIDER"
    fi
    # Re-assert mapping/condition so a re-run fixes drift (e.g. a renamed repo).
    gcloud iam workload-identity-pools providers update-oidc "$WIF_PROVIDER" \
      --workload-identity-pool="$WIF_POOL" --location=global "${G[@]}" \
      --attribute-mapping="$ATTR_MAPPING" --attribute-condition="$ATTR_CONDITION" >/dev/null
    ;;
  *)
    gcloud iam workload-identity-pools providers create-oidc "$WIF_PROVIDER" \
      --workload-identity-pool="$WIF_POOL" --location=global "${G[@]}" \
      --display-name="GitHub OIDC" \
      --issuer-uri="https://token.actions.githubusercontent.com" \
      --attribute-mapping="$ATTR_MAPPING" \
      --attribute-condition="$ATTR_CONDITION"
    ;;
esac

WIF_PROVIDER_NAME="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${WIF_POOL}/providers/${WIF_PROVIDER}"
PRINCIPAL_SET="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${WIF_POOL}/attribute.repository/${GITHUB_REPO}"

log "IAM: ${GITHUB_REPO} (via WIF) -> roles/iam.workloadIdentityUser on ${DEPLOYER_SA}"
retry gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER_SA" "${G[@]}" \
  --member="$PRINCIPAL_SET" --role="roles/iam.workloadIdentityUser" >/dev/null

# ---------------------------------------------------------------------------
secret_exists() { gcloud secrets describe "$1" "${G[@]}" >/dev/null 2>&1; }

# create_or_add_secret NAME VALUE
create_secret() {
  printf '%s' "$2" | gcloud secrets create "$1" "${G[@]}" \
    --replication-policy=user-managed --locations="$REGION" \
    --labels=app=kastu --data-file=- >/dev/null
}
add_version() {
  printf '%s' "$2" | gcloud secrets versions add "$1" "${G[@]}" --data-file=- >/dev/null
}

log "Secret Manager"

# GROQ_API_KEYS: env value wins; else prompt only if the secret doesn't exist.
if secret_exists GROQ_API_KEYS; then
  if [[ -n "${GROQ_API_KEYS:-}" ]]; then
    add_version GROQ_API_KEYS "$GROQ_API_KEYS"; log "  GROQ_API_KEYS: added new version"
  else
    skip "GROQ_API_KEYS"
  fi
else
  if [[ -z "${GROQ_API_KEYS:-}" ]]; then
    [[ -t 0 ]] || die "GROQ_API_KEYS not set and stdin is not a TTY; export GROQ_API_KEYS=key1,key2"
    read -r -s -p "    Enter GROQ_API_KEYS (comma-separated, input hidden): " GROQ_API_KEYS; echo >&2
  fi
  GROQ_API_KEYS="$(tr -d '[:space:]' <<<"$GROQ_API_KEYS")"
  [[ -n "$GROQ_API_KEYS" ]] || die "GROQ_API_KEYS is empty"
  create_secret GROQ_API_KEYS "$GROQ_API_KEYS"; log "  GROQ_API_KEYS: created ($(tr ',' '\n' <<<"$GROQ_API_KEYS" | grep -c .) key(s))"
fi

if secret_exists JWT_SECRET; then
  if [[ -n "${JWT_SECRET:-}" ]]; then
    add_version JWT_SECRET "$JWT_SECRET"; log "  JWT_SECRET: added new version (existing tokens become invalid)"
  else
    skip "JWT_SECRET"
  fi
else
  create_secret JWT_SECRET "${JWT_SECRET:-$(openssl rand -hex 48)}"; log "  JWT_SECRET: created"
fi

if secret_exists DEV_USER_PASSWORD; then
  if [[ -n "${DEV_USER_PASSWORD:-}" ]]; then
    add_version DEV_USER_PASSWORD "$DEV_USER_PASSWORD"; log "  DEV_USER_PASSWORD: added new version"
  else
    skip "DEV_USER_PASSWORD"
  fi
else
  create_secret DEV_USER_PASSWORD "${DEV_USER_PASSWORD:-Password123!}"; log "  DEV_USER_PASSWORD: created"
fi

if secret_exists ADMIN_PASSWORD; then
  if [[ -n "${ADMIN_PASSWORD:-}" ]]; then
    add_version ADMIN_PASSWORD "$ADMIN_PASSWORD"; log "  ADMIN_PASSWORD: added new version"
  else
    skip "ADMIN_PASSWORD"
  fi
else
  create_secret ADMIN_PASSWORD "${ADMIN_PASSWORD:-$(openssl rand -base64 18 | tr -d '/+=')}"
  log "  ADMIN_PASSWORD: created (read it: gcloud secrets versions access latest --secret=ADMIN_PASSWORD)"
fi

for s in "${SECRETS[@]}"; do
  log "IAM: runtime SA -> secretAccessor on ${s}"
  retry gcloud secrets add-iam-policy-binding "$s" "${G[@]}" \
    --member="serviceAccount:${RUN_SA}" --role="roles/secretmanager.secretAccessor" >/dev/null
done

# ---------------------------------------------------------------------------
GH_VARS=(
  "GCP_PROJECT_ID=${PROJECT_ID}"
  "GCP_REGION=${REGION}"
  "GCP_WIF_PROVIDER=${WIF_PROVIDER_NAME}"
  "GCP_DEPLOYER_SA=${DEPLOYER_SA}"
)

echo >&2
log "Done. GitHub repository variables for .github/workflows/deploy.yml:"
for kv in "${GH_VARS[@]}"; do
  printf '  gh variable set %s --repo %s --body %q\n' "${kv%%=*}" "$GITHUB_REPO" "${kv#*=}"
done

if [[ "$SET_GH_VARS" == 1 ]]; then
  command -v gh >/dev/null || die "--set-gh-vars given but gh CLI not found"
  gh auth status >/dev/null 2>&1 || die "--set-gh-vars given but gh is not authenticated (gh auth login)"
  for kv in "${GH_VARS[@]}"; do
    gh variable set "${kv%%=*}" --repo "$GITHUB_REPO" --body "${kv#*=}"
  done
  log "GitHub variables set on ${GITHUB_REPO}"
else
  log "(re-run with --set-gh-vars to set them automatically)"
fi

cat >&2 <<NEXT

Next steps:
  1. First backend deploy:   scripts/deploy-backend.sh
  2. Frontend on Vercel:     scripts/deploy-frontend.sh <backend-url>
  3. Push to main -> GitHub Actions deploys the backend; Vercel deploys the frontend.
NEXT
