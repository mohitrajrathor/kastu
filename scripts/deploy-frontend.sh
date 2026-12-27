#!/usr/bin/env bash
# =============================================================================
# scripts/deploy-frontend.sh -- create/link the Vercel project and deploy frontend/
# =============================================================================
#
# Usage:
#   scripts/deploy-frontend.sh <BACKEND_URL> [--no-deploy] [--scope TEAM]
#     BACKEND_URL  Cloud Run URL, e.g. https://kastu-api-xxxxxxxxxx-el.a.run.app
#                  (printed by scripts/deploy-backend.sh)
#
# What it does (idempotent):
#   1. `vercel link` the REPO ROOT to a project named "kastu" (created if missing).
#      The link lives in /.vercel (gitignored); /.vercelignore limits the upload
#      to frontend/.
#   2. sets project settings: framework vite, Root Directory "frontend" -- the
#      same setting is used by CLI deploys (run from the repo root) and by the
#      Git integration, so both build frontend/ with frontend/vercel.json.
#   3. sets PRODUCTION env vars (overwriting existing values):
#        VITE_API_URL = https://<backend>      VITE_WS_URL = wss://<backend>
#      and the same for PREVIEW so PR previews talk to the prod API too.
#   4. `vercel --prod` (skip with --no-deploy)
#
# Prereqs: `vercel login` (or VERCEL_TOKEN in env). Note: VITE_* vars are baked
# in at BUILD time, so changing them requires a redeploy.
#
# Hooking up automatic deploys (one time, after this script):
#   vercel git connect https://github.com/mohitrajrathor/kastu   # from the repo root
# (or Dashboard -> Project -> Settings -> Git). Then every push to main is a
# production deploy and every PR gets a preview URL; Root Directory must be
# "frontend" (this script sets it).
#
# The production domain is https://<project>.vercel.app -- "kastu.vercel.app"
# only if that name is free; otherwise add the domain you get to the backend's
# CORS_ORIGINS (GitHub variable CORS_ORIGINS + redeploy backend).
#
# Env overrides: VERCEL_PROJECT [kastu], VERCEL_SCOPE [personal account]
# =============================================================================
set -euo pipefail

log() { printf '\033[1;34m==>\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

BACKEND_URL=""
DEPLOY=1
VERCEL_PROJECT="${VERCEL_PROJECT:-kastu}"
VERCEL_SCOPE="${VERCEL_SCOPE:-}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-deploy) DEPLOY=0; shift ;;
    --scope) VERCEL_SCOPE="${2:?}"; shift 2 ;;
    -h|--help) sed -n '3,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) die "unknown flag: $1 (see --help)" ;;
    *) [[ -z "$BACKEND_URL" ]] || die "unexpected argument: $1"; BACKEND_URL="$1"; shift ;;
  esac
done

[[ -n "$BACKEND_URL" ]] || die "usage: $0 <BACKEND_URL>  (e.g. https://kastu-api-xxxx-el.a.run.app)"
BACKEND_URL="${BACKEND_URL%/}"
[[ "$BACKEND_URL" =~ ^https://[^/]+$ ]] || die "BACKEND_URL must look like https://host (no path), got: $BACKEND_URL"
API_URL="$BACKEND_URL"
WS_URL="wss://${BACKEND_URL#https://}"

command -v vercel >/dev/null || die "vercel CLI not found (npm i -g vercel)"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

V=(vercel)
[[ -n "$VERCEL_SCOPE" ]] && V+=(--scope "$VERCEL_SCOPE")
[[ -n "${VERCEL_TOKEN:-}" ]] && V+=(--token "$VERCEL_TOKEN")

if ! "${V[@]}" whoami >/dev/null 2>&1; then
  die "not logged in to Vercel: run 'vercel login' (or export VERCEL_TOKEN)"
fi

log "Linking repo root to Vercel project '${VERCEL_PROJECT}'"
if ! "${V[@]}" project inspect "$VERCEL_PROJECT" >/dev/null 2>&1; then
  log "  project not found; creating"
  "${V[@]}" project create "$VERCEL_PROJECT"
fi
"${V[@]}" link --yes --project "$VERCEL_PROJECT"

log "Project settings: framework=vite, root-directory=frontend"
"${V[@]}" project update "$VERCEL_PROJECT" --framework vite --root-directory frontend \
  --install-command "npm ci" --build-command "npm run build" --output-directory dist >/dev/null

set_env() { # NAME VALUE ENVIRONMENT
  "${V[@]}" env add "$1" "$3" --value "$2" --force --yes --no-sensitive >/dev/null
  log "  $1 ($3) = $2"
}
log "Environment variables"
for env in production preview; do
  set_env VITE_API_URL "$API_URL" "$env"
  set_env VITE_WS_URL  "$WS_URL"  "$env"
done

if [[ "$DEPLOY" == 1 ]]; then
  log "Deploying to production (vercel --prod)"
  # Run from the repo root: Vercel applies Root Directory "frontend" on top of it
  # (deploying from frontend/ itself would resolve to frontend/frontend).
  url="$("${V[@]}" deploy --prod --yes)"
  log "Deployed: ${url}"
  echo "$url"
else
  log "Skipping deploy (--no-deploy)"
fi

cat >&2 <<NEXT

Enable Git-based deploys (once, from the repo root):
  vercel git connect https://github.com/mohitrajrathor/kastu
Make sure the backend allows your production origin:
  CORS_ORIGINS must contain https://${VERCEL_PROJECT}.vercel.app (or your custom domain)
NEXT
