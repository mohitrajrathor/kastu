"""A minimal, read-only MCP server (Streamable HTTP, stateless, JSON responses, JSON-RPC 2.0).

The credential is the token in the URL (``/mcp/{token}``); only its sha256 is stored:
mcp_tokens/{sha256(token)} = {userId, createdAt}. The profile keeps the hash (to revoke on rotation)
and the last 4 characters (to show in settings).
"""

from __future__ import annotations

import hashlib
import json
import secrets
import time
from collections import deque
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from app.content.loader import ContentLibrary
from app.core import clock
from app.services import srs
from app.services.docstore import DocStore
from app.services.profiles import get_profile, update_profile
from app.services.progress import practice_history, progress

TOKENS = "mcp_tokens"
DEFAULT_PROTOCOL = "2025-06-18"
SERVER_NAME = "kastu"

INSTRUCTIONS = (
    "Read-only access to one learner's spoken-English practice on kastu: progress, recent grammar "
    "mistakes, vocabulary in review, practice history and suggested next steps. Use it to give the "
    "learner specific, encouraging advice. Nothing here can be changed."
)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def issue_token(docs: DocStore, user_id: str, email: str = "") -> str:
    """Create or rotate the user's token (the old one stops working)."""
    profile = await get_profile(docs, user_id, email)
    old = profile.get("mcpTokenHash")
    if old:
        await docs.delete(TOKENS, old)
    token = secrets.token_urlsafe(32)
    digest = hash_token(token)
    await docs.set(TOKENS, digest, {"userId": user_id, "createdAt": clock.now_iso()})
    await update_profile(docs, user_id, {"mcpTokenHash": digest, "mcpTokenLast4": token[-4:]})
    return token


async def revoke_token(docs: DocStore, user_id: str, email: str = "") -> None:
    profile = await get_profile(docs, user_id, email)
    old = profile.get("mcpTokenHash")
    if old:
        await docs.delete(TOKENS, old)
    await update_profile(docs, user_id, {"mcpTokenHash": None, "mcpTokenLast4": None})


async def resolve_token(docs: DocStore, token: str) -> str | None:
    doc = await docs.get(TOKENS, hash_token(token))
    uid = (doc or {}).get("userId")
    return str(uid) if uid else None


class RateLimiter:
    """Sliding one-minute window per key, in memory (per instance)."""

    def __init__(self, per_minute: int, clock_fn: Callable[[], float] = time.monotonic) -> None:
        self.per_minute = per_minute
        self._clock = clock_fn
        self._hits: dict[str, deque[float]] = {}

    def allow(self, key: str) -> bool:
        now = self._clock()
        q = self._hits.setdefault(key, deque())
        while q and now - q[0] >= 60:
            q.popleft()
        if len(q) >= self.per_minute:
            return False
        q.append(now)
        if len(self._hits) > 10_000:  # drop idle keys
            self._hits = {k: v for k, v in self._hits.items() if v}
        return True


# ----------------------------------------------------------------------------- tools


@dataclass
class ToolContext:
    docs: DocStore
    content: ContentLibrary
    user_id: str


def _int_arg(args: dict[str, Any], name: str, default: int, hi: int) -> int:
    v = args.get(name, default)
    if not isinstance(v, int) or isinstance(v, bool) or v < 1:
        raise ValueError(f"'{name}' must be a positive integer")
    return min(v, hi)


async def tool_progress(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    return await progress(ctx.docs, ctx.user_id)


async def tool_mistakes(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    limit = _int_arg(args, "limit", 20, 50)
    profile = await get_profile(ctx.docs, ctx.user_id)
    items = list(reversed(profile.get("recentMistakes") or []))[:limit]
    return {"mistakes": items}


def card_status(card: srs.Card, today: str) -> str:
    if int(card.get("interval", 0)) >= srs.MASTERED_DAYS:
        return "mastered"
    return "due" if srs.is_due(card, today) else "learning"


async def tool_vocabulary(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    status = args.get("status")
    if status not in (None, "due", "learning", "mastered"):
        raise ValueError("'status' must be due, learning or mastered")
    today = clock.today_ist()
    items = await srs.load(ctx.docs, ctx.user_id)
    out = []
    for c in sorted(items.values(), key=lambda c: str(c.get("due", ""))):
        st = card_status(c, today)
        # "learning" covers every card that is not mastered (due ones included), as in review stats
        if status == "learning" and st == "mastered":
            continue
        if status in ("due", "mastered") and st != status:
            continue
        out.append(
            {
                "kind": c.get("kind"),
                "front": c.get("front"),
                "back": c.get("back"),
                "status": st,
                "due": c.get("due"),
                "intervalDays": c.get("interval"),
            }
        )
    return {"items": out[:200], "count": len(out)}


async def tool_history(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    return {"sessions": await practice_history(ctx.docs, ctx.user_id, _int_arg(args, "limit", 10, 30))}


ERROR_TIPS = {
    "tense": "Practise telling a story about last weekend, in the past tense.",
    "article": "Watch a/an/the before nouns; read one sentence aloud and check each noun.",
    "preposition": "Collect the preposition phrases you get wrong and say each in a sentence.",
    "agreement": "Check he/she/it + verb-s in the present tense.",
    "word_order": "Keep questions in question order: Where do you work?",
    "vocabulary": "Try one new word from your review cards in every answer.",
}


async def tool_recommendations(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    profile = await get_profile(ctx.docs, ctx.user_id)
    summary = await progress(ctx.docs, ctx.user_id)
    level = profile.get("level") or 2
    by_type: dict[str, int] = summary["errors"]["byType"]
    weakest = max(by_type, key=lambda t: by_type[t]) if by_type else None
    done = set(profile.get("completedArticles") or [])
    articles = sorted(ctx.content.articles(), key=lambda a: (a.id in done, abs(a.difficulty - level)))
    lessons = sorted(ctx.content.lessons(), key=lambda x: abs(x.difficulty - level))
    scenarios = sorted(ctx.content.scenarios(), key=lambda s: abs(s.difficulty - level))

    def pick(items: list[Any]) -> dict[str, Any] | None:
        return (
            {"id": items[0].id, "title": items[0].title, "difficulty": items[0].difficulty} if items else None
        )

    return {
        "level": level,
        "weakestErrorType": weakest,
        "tip": ERROR_TIPS.get(weakest or "", "Keep a daily practice streak going."),
        "article": pick(articles),
        "lesson": pick(lessons),
        "scenario": pick(scenarios),
    }


Tool = Callable[[ToolContext, dict[str, Any]], Awaitable[dict[str, Any]]]

TOOLS: dict[str, tuple[Tool, str, dict[str, Any]]] = {
    "get_progress_summary": (
        tool_progress,
        "The learner's last 30 days: streak, totals, error rate and types, vocabulary, quiz, reading, level, games.",
        {"type": "object", "properties": {}, "additionalProperties": False},
    ),
    "get_recent_mistakes": (
        tool_mistakes,
        "Recent grammar corrections from voice sessions, newest first.",
        {
            "type": "object",
            "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20}},
            "additionalProperties": False,
        },
    ),
    "get_vocabulary": (
        tool_vocabulary,
        "Words, phrases and corrections in the learner's spaced-repetition review.",
        {
            "type": "object",
            "properties": {"status": {"type": "string", "enum": ["due", "learning", "mastered"]}},
            "additionalProperties": False,
        },
    ),
    "get_practice_history": (
        tool_history,
        "Recent daily practice sessions with step scores, newest first.",
        {
            "type": "object",
            "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 30, "default": 10}},
            "additionalProperties": False,
        },
    ),
    "get_recommendations": (
        tool_recommendations,
        "A suggested article, lesson and scenario from the learner's level and weakest error type.",
        {"type": "object", "properties": {}, "additionalProperties": False},
    ),
}


# ----------------------------------------------------------------------------- JSON-RPC


def _error(req_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def _result(req_id: Any, result: dict[str, Any]) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


async def handle(message: Any, ctx: ToolContext, version: str) -> dict[str, Any] | None:
    """One JSON-RPC message -> a response, or None for notifications (HTTP 202)."""
    if (
        not isinstance(message, dict)
        or message.get("jsonrpc") != "2.0"
        or not isinstance(message.get("method"), str)
    ):
        return _error(message.get("id") if isinstance(message, dict) else None, -32600, "Invalid Request")
    method = message["method"]
    if "id" not in message:
        return None  # notification (notifications/initialized, cancelled, ...)
    req_id = message["id"]
    params = message.get("params") or {}
    if not isinstance(params, dict):
        return _error(req_id, -32602, "params must be an object")

    if method == "initialize":
        proto = params.get("protocolVersion")
        return _result(
            req_id,
            {
                "protocolVersion": proto if isinstance(proto, str) and proto else DEFAULT_PROTOCOL,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": SERVER_NAME, "version": version},
                "instructions": INSTRUCTIONS,
            },
        )
    if method == "ping":
        return _result(req_id, {})
    if method == "tools/list":
        return _result(
            req_id,
            {
                "tools": [
                    {
                        "name": name,
                        "description": desc,
                        "inputSchema": schema,
                        "annotations": {"readOnlyHint": True},
                    }
                    for name, (_, desc, schema) in TOOLS.items()
                ]
            },
        )
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        if name not in TOOLS:
            return _error(req_id, -32602, f"Unknown tool: {name}")
        if not isinstance(args, dict):
            return _error(req_id, -32602, "arguments must be an object")
        fn = TOOLS[str(name)][0]
        try:
            data = await fn(ctx, args)
        except ValueError as e:
            return _result(req_id, {"content": [{"type": "text", "text": str(e)}], "isError": True})
        return _result(
            req_id,
            {
                "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}],
                "structuredContent": data,
            },
        )
    return _error(req_id, -32601, f"Method not found: {method}")
