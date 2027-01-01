"""Progress analytics route."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query

from app.api.deps import Ctx, get_ctx
from app.services.progress import progress

router = APIRouter(prefix="/api", tags=["progress"])


@router.get("/progress")
async def get_progress(days: int = Query(30, ge=1, le=365), ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    return await progress(ctx.svc.docs, ctx.uid, ctx.user.email, days)
