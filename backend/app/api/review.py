"""Spaced-repetition review routes."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.api.deps import Ctx, get_ctx, not_found
from app.services import srs
from app.services.stats import bump_daily

router = APIRouter(prefix="/api/review", tags=["review"])


class GradeRequest(BaseModel):
    grade: Literal["again", "hard", "good", "easy"]
    elapsedMs: int = Field(0, ge=0)


@router.get("/due")
async def due(limit: int = Query(20, ge=1, le=100), ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    items = await srs.load(ctx.svc.docs, ctx.uid)
    return {"cards": srs.due_cards(items, limit), "stats": srs.stats(items)}


@router.get("/stats")
async def review_stats(ctx: Ctx = Depends(get_ctx)) -> dict[str, int]:
    return srs.stats(await srs.load(ctx.svc.docs, ctx.uid))


@router.post("/{key}")
async def grade(key: str, body: GradeRequest, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    items = await srs.load(ctx.svc.docs, ctx.uid)
    card = items.get(key)
    if card is None:
        raise not_found("Card not found")
    updated = srs.apply_grade(card, body.grade)
    items[key] = updated
    await srs.save_cards(ctx.svc.docs, ctx.uid, [updated])
    await bump_daily(ctx.svc.docs, ctx.uid, {"reviews": 1})
    return {"card": updated, "stats": srs.stats(items)}
