"""Profile and plan routes: /api/me/profile, /api/me/trial."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.api.deps import Ctx, conflict, get_ctx, unprocessable
from app.services import games
from app.services.profiles import (
    profile_view,
    trial_fields,
    update_profile,
    voice_limits,
)

router = APIRouter(prefix="/api/me", tags=["profile"])


class ProfilePatch(BaseModel):
    displayName: str | None = None
    showInCommunity: bool | None = None


async def build_view(ctx: Ctx, profile: dict[str, Any] | None = None) -> dict[str, Any]:
    profile = profile or await ctx.profile()
    limits = await voice_limits(ctx.svc.docs, ctx.svc.settings, ctx.uid)
    return profile_view(ctx.uid, ctx.user.email, ctx.user.role, profile, limits)


@router.get("/profile")
async def read_profile(ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    return await build_view(ctx)


@router.patch("/profile")
async def patch_profile(body: ProfilePatch, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    profile = await ctx.profile()
    fields: dict[str, Any] = {}
    if body.displayName is not None:
        name = " ".join(body.displayName.split())
        if not 2 <= len(name) <= 30:
            raise unprocessable("displayName must be 2-30 characters")
        fields["displayName"] = name
    if body.showInCommunity is not None:
        fields["showInCommunity"] = body.showInCommunity
    if fields:
        await update_profile(ctx.svc.docs, ctx.uid, fields)
        old_visible = bool(profile.get("showInCommunity", True))
        profile.update(fields)
        if fields.get("showInCommunity", old_visible) != old_visible or "displayName" in fields:
            await games.refresh_leaderboard_identity(ctx.svc.docs, ctx.uid, profile)
    return await build_view(ctx, profile)


@router.post("/trial")
async def start_trial(ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    profile = await ctx.profile()
    if profile.get("trialUsed"):
        raise conflict("The free trial has already been used")
    fields = trial_fields(ctx.svc.settings)
    await update_profile(ctx.svc.docs, ctx.uid, fields)
    profile.update(fields)
    return await build_view(ctx, profile)
