from __future__ import annotations

import asyncio
import contextlib
import logging
import os
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app.api.admin import router as admin_router
from app.api.auth import router as auth_router
from app.api.content import router as content_router
from app.api.games import router as games_router
from app.api.mcp import router as mcp_router
from app.api.onboarding import router as onboarding_router
from app.api.practice import router as practice_router
from app.api.profile import router as profile_router
from app.api.progress import router as progress_router
from app.api.review import router as review_router
from app.api.topics import router as topics_router
from app.api.ws import router as ws_router
from app.content.loader import load_overrides
from app.core.config import get_settings
from app.core.tasks import drain
from app.services.admin_report import AdminReporter
from app.services.container import Services, build_services
from app.services.storage import seed_admin_user, seed_dev_user

logger = logging.getLogger(__name__)


def create_app(services: Services | None = None) -> FastAPI:
    settings = services.settings if services is not None else get_settings()
    logging.basicConfig(
        level=settings.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        svc = services if services is not None else build_services(settings)
        app.state.services = svc
        if settings.auto_seed_dev_user:
            try:
                await seed_dev_user(svc.repo, settings.dev_user_email, settings.dev_user_password)
            except Exception as e:
                logger.warning("Demo user seed skipped: %s", e)
        if settings.admin_password:
            try:
                await seed_admin_user(
                    svc.repo, settings.admin_email, settings.admin_password, settings.dev_user_email
                )
            except Exception as e:
                logger.warning("Admin user seed skipped: %s", e)
        try:
            await load_overrides(svc.content, svc.docs)
        except Exception as e:
            logger.warning("Content difficulty overrides not loaded: %s", e)
        flusher = asyncio.create_task(
            svc.usage.run_flusher(svc.repo, settings.usage_flush_interval_s), name="usage-flusher"
        )
        logger.info("Kastu backend up: ai=%s storage=%s", svc.mode, svc.repo.name)
        yield
        flusher.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await flusher
        await drain()
        await svc.usage.flush_safely(svc.repo)  # don't lose the last <60s of counters
        await svc.aclose()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Kastu - spoken English voice agent with real-time grammar feedback",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )
    app.state.admin_reporter = AdminReporter()

    @app.middleware("http")
    async def count_requests(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        svc: Services | None = getattr(request.app.state, "services", None)
        if svc is not None and request.method != "OPTIONS":
            svc.usage.http_request()
        return await call_next(request)

    app.include_router(auth_router)
    app.include_router(admin_router)
    app.include_router(topics_router)
    app.include_router(profile_router)
    app.include_router(content_router)
    app.include_router(onboarding_router)
    app.include_router(practice_router)
    app.include_router(review_router)
    app.include_router(games_router)
    app.include_router(progress_router)
    app.include_router(mcp_router)
    app.include_router(ws_router)

    @app.get("/api/health")
    async def health(request: Request) -> dict[str, Any]:
        svc: Services = request.app.state.services
        return {
            "status": "ok",
            "app": settings.app_name,
            "version": settings.app_version,
            "environment": settings.environment,
            "ai": svc.mode,
            "groqKeys": len(svc.pool) if svc.pool is not None else 0,
            "storage": svc.repo.name,
        }

    @app.get("/api/metrics")
    async def metrics(request: Request) -> dict[str, Any]:
        svc: Services = request.app.state.services
        return {
            "turns": svc.metrics.summary(),
            "keyPool": svc.pool.stats() if svc.pool is not None else None,
        }

    return app


app = create_app()


if __name__ == "__main__":  # pragma: no cover
    import uvicorn

    uvicorn.run("app.main:app", host="0.0.0.0", port=int(os.environ.get("PORT", get_settings().port)))
