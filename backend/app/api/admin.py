"""Admin dashboard API. Contract: .scratch/ADMIN_CONTRACT.md."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from app.api.auth import UserResponse, get_current_user, get_repo
from app.core import clock
from app.services import learning_admin as la
from app.services.admin_report import AdminReporter
from app.services.container import Services
from app.services.storage import DEV_USER_ID, Repository, User

router = APIRouter(prefix="/api/admin", tags=["admin"])


async def require_admin(
    request: Request,
    current: UserResponse = Depends(get_current_user),
    repo: Repository = Depends(get_repo),
) -> User:
    """Valid token AND role admin in storage (the JWT claim alone is not trusted).
    The public demo account is never an admin."""
    services: Services = request.app.state.services
    user = await repo.get_user(current.userId)
    demo_email = services.settings.dev_user_email.lower()
    if user is None or user.role != "admin" or user.userId == DEV_USER_ID or user.email == demo_email:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required")
    return user


@router.get("/overview")
async def overview(
    request: Request,
    days: int = Query(14, ge=1, le=90),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    services: Services = request.app.state.services
    reporter: AdminReporter = request.app.state.admin_reporter
    return await reporter.overview(services, days)


# ----------------------------------------------------------------------------- learning


class DifficultyUpdate(BaseModel):
    difficulty: int | None = Field(None, ge=1, le=5)  # null clears the override


class PlanUpdate(BaseModel):
    plan: Literal["free", "pro"]
    proUntil: str | None = None


@router.get("/learning")
async def learning(request: Request, _admin: User = Depends(require_admin)) -> dict[str, Any]:
    return await la.learning_overview(request.app.state.services)


@router.get("/difficulty")
async def difficulty(
    request: Request, minAttempts: int = Query(20, ge=1), _admin: User = Depends(require_admin)
) -> list[dict[str, Any]]:
    return await la.difficulty_table(request.app.state.services, minAttempts)


@router.put("/difficulty/{item_id}")
async def put_difficulty(
    item_id: str, body: DifficultyUpdate, request: Request, admin: User = Depends(require_admin)
) -> dict[str, Any]:
    services: Services = request.app.state.services
    if item_id not in services.content.items:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown content item")
    return await la.set_override(services, item_id, body.difficulty, admin.email)


@router.get("/users")
async def users(
    request: Request, query: str = Query(""), _admin: User = Depends(require_admin)
) -> list[dict[str, Any]]:
    return await la.search_users(request.app.state.services, query)


@router.patch("/users/{user_id}/plan")
async def patch_plan(
    user_id: str, body: PlanUpdate, request: Request, _admin: User = Depends(require_admin)
) -> dict[str, Any]:
    if body.proUntil is not None and clock.parse_iso(body.proUntil) is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="proUntil must be an ISO date"
        )
    out = await la.set_plan(request.app.state.services, user_id, body.plan, body.proUntil)
    if out is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return out
