"""MCP token management (/api/me/mcp-token) and the MCP endpoint (/mcp/{token})."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse

from app.api.deps import Ctx, get_ctx, get_services
from app.services import mcp
from app.services.container import Services

router = APIRouter(tags=["mcp"])

_limiters: dict[int, mcp.RateLimiter] = {}


def _limiter(per_minute: int) -> mcp.RateLimiter:
    if per_minute not in _limiters:
        _limiters[per_minute] = mcp.RateLimiter(per_minute)
    return _limiters[per_minute]


def mcp_url(request: Request, svc: Services, token: str) -> str:
    base = svc.settings.public_api_url or str(request.base_url)
    return f"{base.rstrip('/')}/mcp/{token}"


@router.post("/api/me/mcp-token")
async def create_token(request: Request, ctx: Ctx = Depends(get_ctx)) -> dict[str, str]:
    token = await mcp.issue_token(ctx.svc.docs, ctx.uid, ctx.user.email)
    return {"token": token, "url": mcp_url(request, ctx.svc, token)}


@router.delete("/api/me/mcp-token")
async def delete_token(ctx: Ctx = Depends(get_ctx)) -> dict[str, bool]:
    await mcp.revoke_token(ctx.svc.docs, ctx.uid, ctx.user.email)
    return {"revoked": True}


def _rpc_error(code: int, message: str, status: int = 200) -> JSONResponse:
    return JSONResponse(
        {"jsonrpc": "2.0", "id": None, "error": {"code": code, "message": message}}, status_code=status
    )


@router.post("/mcp/{token}")
async def mcp_endpoint(token: str, request: Request, svc: Services = Depends(get_services)) -> Response:
    user_id = await mcp.resolve_token(svc.docs, token)
    if user_id is None:
        return JSONResponse({"error": "Unknown or revoked link"}, status_code=404)
    if not _limiter(svc.settings.mcp_rate_limit_per_min).allow(mcp.hash_token(token)):
        return JSONResponse({"error": "Too many requests"}, status_code=429, headers={"Retry-After": "60"})
    try:
        message: Any = json.loads(await request.body())
    except (ValueError, UnicodeDecodeError):
        return _rpc_error(-32700, "Parse error", 400)
    if isinstance(message, list):
        return _rpc_error(-32600, "Batch requests are not supported", 400)
    ctx = mcp.ToolContext(svc.docs, svc.content, user_id)
    reply = await mcp.handle(message, ctx, svc.settings.app_version)
    if reply is None:
        return Response(status_code=202)
    return JSONResponse(reply)


@router.get("/mcp/{token}")
@router.delete("/mcp/{token}")
async def mcp_no_stream(token: str) -> Response:
    return Response(status_code=405, headers={"Allow": "POST"})
