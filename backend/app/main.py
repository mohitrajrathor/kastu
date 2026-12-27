from __future__ import annotations

import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api.auth import router as auth_router
from app.api.topics import router as topics_router
from app.api.ws import router as ws_router
from app.core.config import get_settings
from app.core.tasks import drain
from app.services.container import Services, build_services
from app.services.storage import seed_dev_user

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
        logger.info("Kastu backend up: ai=%s storage=%s", svc.mode, svc.repo.name)
        yield
        await drain()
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
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )
    app.include_router(auth_router)
    app.include_router(topics_router)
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
