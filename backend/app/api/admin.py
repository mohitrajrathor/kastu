"""Admin dashboard API. Contract: .scratch/ADMIN_CONTRACT.md."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.api.auth import UserResponse, get_current_user, get_repo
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
