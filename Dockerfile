# syntax=docker/dockerfile:1.7
#
# kastu backend image (FastAPI + uvicorn) for Google Cloud Run.
# Backend only -- the frontend is deployed separately on Vercel.
#
# Build context is the REPO ROOT (see /.dockerignore, which excludes frontend/):
#   docker build -t kastu-backend .
#   docker run --rm -p 8080:8080 -e ENVIRONMENT=development kastu-backend
#   curl localhost:8080/api/health

ARG PYTHON_VERSION=3.13
ARG UV_VERSION=0.9.21

############################
# Stage 1: resolve + install deps into /app/.venv with uv
############################
FROM ghcr.io/astral-sh/uv:${UV_VERSION} AS uv
FROM python:${PYTHON_VERSION}-slim AS builder

COPY --from=uv /uv /bin/uv

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv

WORKDIR /app

# Dependencies first (cached layer; only invalidated when the lockfile changes).
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=backend/pyproject.toml,target=pyproject.toml \
    --mount=type=bind,source=backend/uv.lock,target=uv.lock \
    uv sync --frozen --no-dev --no-install-project

# Application source.
COPY backend/pyproject.toml backend/uv.lock ./
COPY backend/app ./app
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-editable

############################
# Stage 2: minimal runtime (no uv, no build tooling)
############################
FROM python:${PYTHON_VERSION}-slim AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH="/app/.venv/bin:${PATH}" \
    PORT=8080 \
    WEB_CONCURRENCY=1

RUN groupadd --system --gid 10001 app \
 && useradd --system --uid 10001 --gid app --home-dir /app --no-create-home --shell /usr/sbin/nologin app

WORKDIR /app
COPY --from=builder --chown=app:app /app /app

USER app:app
EXPOSE 8080

# Cloud Run ignores Docker HEALTHCHECK (it uses the startup probe configured at
# deploy time on /api/health); this is for local `docker run` / compose.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["python", "-c", "import os,sys,urllib.request; sys.exit(0 if urllib.request.urlopen(f\"http://127.0.0.1:{os.environ.get('PORT','8080')}/api/health\", timeout=2).status == 200 else 1)"]

# Shell form so $PORT expands; `exec` keeps uvicorn as PID 1 for clean SIGTERM.
# --proxy-headers/--forwarded-allow-ips: trust X-Forwarded-* from Cloud Run's front end.
# --ws-ping-interval: keep idle websockets alive through the Google front end.
CMD exec uvicorn app.main:app \
    --host 0.0.0.0 \
    --port "${PORT}" \
    --workers "${WEB_CONCURRENCY}" \
    --proxy-headers \
    --forwarded-allow-ips='*' \
    --ws-ping-interval 20 \
    --ws-ping-timeout 20 \
    --timeout-graceful-shutdown 8 \
    --no-server-header
