"""Shared FastAPI dependencies for the learning routes."""

from __future__ import annotations

from typing import Any

from fastapi import Depends, HTTPException, Request, status

from app.api.auth import UserResponse, get_current_user
from app.services.container import Services
from app.services.profiles import get_profile


def get_services(request: Request) -> Services:
    svc: Services = request.app.state.services
    return svc


class Ctx:
    """The caller plus the service container, for route handlers."""

    def __init__(self, user: UserResponse, svc: Services) -> None:
        self.user = user
        self.svc = svc

    @property
    def uid(self) -> str:
        return self.user.userId

    async def profile(self) -> dict[str, Any]:
        return await get_profile(self.svc.docs, self.user.userId, self.user.email)


def get_ctx(user: UserResponse = Depends(get_current_user), svc: Services = Depends(get_services)) -> Ctx:
    return Ctx(user, svc)


def not_found(what: str = "Not found") -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=what)


def conflict(what: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=what)


def unprocessable(what: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=what)
