"""Groq API key pool + async HTTP client with immediate failover.

KeyPool
  * round-robin over keys
  * on 429: the (key, model) pair is cooled down using `retry-after` or the
    `x-ratelimit-reset-*` headers (fallback: default cooldown), and the request is
    retried immediately with the next usable key
  * on 401: key is disabled for the life of the process
  * if every key is cooling for that model -> RateLimited
  * never logs full keys; keys are identified as ``key#1``, ``key#2`` ...

GroqClient
  * one shared ``httpx.AsyncClient`` (HTTP/2 when available)
  * ``post_json`` / ``post_multipart`` / ``post_bytes`` / ``stream_sse``
"""

from __future__ import annotations

import contextvars
import json
import logging
import re
import time
from collections.abc import AsyncIterator, Callable, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any

import httpx

logger = logging.getLogger(__name__)

MAX_COOLDOWN_S = 24 * 3600.0


class GroqError(Exception):
    """Base class for Groq failures."""


class RateLimited(GroqError):
    """All keys are cooling down for the requested model."""

    def __init__(self, model: str, retry_after: float) -> None:
        super().__init__(f"All Groq keys rate-limited for {model}; retry in {retry_after:.1f}s")
        self.model = model
        self.retry_after = retry_after


class NoUsableKeys(GroqError):
    """No keys configured, or all keys disabled (401)."""


class GroqAPIError(GroqError):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"Groq API error {status}: {message}")
        self.status = status


# --------------------------------------------------------------------------- per-turn accounting


@dataclass
class CallStats:
    """Mutable counter shared by all tasks spawned within a turn (via contextvars)."""

    key_switches: int = 0
    requests: int = 0


_current_stats: contextvars.ContextVar[CallStats | None] = contextvars.ContextVar(
    "groq_call_stats", default=None
)


def begin_call_stats() -> CallStats:
    """Install a fresh CallStats in the current context; child tasks created afterwards share it."""
    stats = CallStats()
    _current_stats.set(stats)
    return stats


# --------------------------------------------------------------------------- header parsing

_DURATION_RE = re.compile(r"(?P<num>\d+(?:\.\d+)?)(?P<unit>ms|h|m|s)")


def parse_duration(value: str) -> float | None:
    """Parse Groq/OpenAI style durations: '30', '1.5', '7.66s', '2m59.56s', '120ms', '1h2m'."""
    value = value.strip()
    if not value:
        return None
    try:
        return float(value)
    except ValueError:
        pass
    total = 0.0
    matched = False
    for m in _DURATION_RE.finditer(value):
        matched = True
        num = float(m.group("num"))
        unit = m.group("unit")
        total += {"ms": num / 1000.0, "s": num, "m": num * 60.0, "h": num * 3600.0}[unit]
    return total if matched else None


def cooldown_from_headers(headers: Mapping[str, str], default: float) -> float:
    ra = headers.get("retry-after")
    if ra:
        parsed = parse_duration(ra)
        if parsed is not None and parsed >= 0:
            return min(max(parsed, 0.1), MAX_COOLDOWN_S)
    resets = []
    for h in ("x-ratelimit-reset-requests", "x-ratelimit-reset-tokens"):
        v = headers.get(h)
        if v:
            p = parse_duration(v)
            if p is not None:
                resets.append(p)
    if resets:
        return min(max(max(resets), 0.1), MAX_COOLDOWN_S)
    return default


# --------------------------------------------------------------------------- key pool


@dataclass
class KeyState:
    key: str = field(repr=False)
    key_id: str
    disabled: bool = False
    cooldown_until: dict[str, float] = field(default_factory=dict)  # model -> monotonic deadline
    requests: int = 0
    rate_limited: int = 0
    failovers: int = 0
    errors: int = 0


class KeyPool:
    def __init__(
        self,
        keys: list[str],
        default_cooldown: float = 30.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._keys = [KeyState(key=k, key_id=f"key#{i + 1}") for i, k in enumerate(keys)]
        self._next = 0
        self.default_cooldown = default_cooldown
        self._clock = clock
        self.total_rate_limited_errors = 0  # requests that could not be served at all

    def __len__(self) -> int:
        return len(self._keys)

    @property
    def active_count(self) -> int:
        return sum(1 for k in self._keys if not k.disabled)

    def acquire(self, model: str) -> KeyState:
        """Return the next usable key for ``model`` (round-robin)."""
        n = len(self._keys)
        if n == 0 or self.active_count == 0:
            raise NoUsableKeys("No usable Groq API keys (none configured or all disabled)")
        now = self._clock()
        soonest = float("inf")
        for i in range(n):
            idx = (self._next + i) % n
            ks = self._keys[idx]
            if ks.disabled:
                continue
            until = ks.cooldown_until.get(model, 0.0)
            if until <= now:
                self._next = (idx + 1) % n
                return ks
            soonest = min(soonest, until - now)
        self.total_rate_limited_errors += 1
        raise RateLimited(model, soonest if soonest != float("inf") else self.default_cooldown)

    def mark_rate_limited(self, ks: KeyState, model: str, cooldown: float) -> None:
        ks.rate_limited += 1
        ks.cooldown_until[model] = self._clock() + cooldown
        logger.warning("Groq 429 on %s for model %s; cooling down %.1fs", ks.key_id, model, cooldown)

    def mark_model_blocked(self, ks: KeyState, model: str, code: str) -> None:
        ks.errors += 1
        ks.cooldown_until[model] = self._clock() + MODEL_BLOCK_S
        logger.error("Groq %s on %s for model %s; skipping this key for that model", code, ks.key_id, model)

    def mark_unauthorized(self, ks: KeyState) -> None:
        ks.disabled = True
        logger.error("Groq 401 on %s; key disabled", ks.key_id)

    def stats(self) -> dict[str, Any]:
        now = self._clock()
        keys = []
        for ks in self._keys:
            cooling = {m: round(until - now, 1) for m, until in ks.cooldown_until.items() if until > now}
            keys.append(
                {
                    "id": ks.key_id,
                    "requests": ks.requests,
                    "rateLimited": ks.rate_limited,
                    "failovers": ks.failovers,
                    "errors": ks.errors,
                    "disabled": ks.disabled,
                    "coolingModels": cooling,
                }
            )
        return {
            "keys": keys,
            "totalRequests": sum(k.requests for k in self._keys),
            "rateLimitedAbsorbed": sum(k.failovers for k in self._keys),
            "total429s": sum(k.rate_limited for k in self._keys),
            "rateLimitedErrors": self.total_rate_limited_errors,
        }


# --------------------------------------------------------------------------- client


KEY_MODEL_BLOCKED_CODES = {"model_terms_required", "model_not_found", "model_permission_blocked"}
MODEL_BLOCK_S = 3600.0  # re-check hourly, e.g. after terms are accepted


def _error_code(resp: httpx.Response) -> str:
    try:
        err = resp.json().get("error")
        return str(err.get("code", "")) if isinstance(err, dict) else ""
    except (ValueError, AttributeError):
        return ""


def _error_message(resp: httpx.Response) -> str:
    try:
        data = resp.json()
        if isinstance(data, dict):
            err = data.get("error")
            if isinstance(err, dict):
                return str(err.get("message", ""))[:300]
            return str(data)[:300]
    except (ValueError, json.JSONDecodeError):
        pass
    return resp.text[:300] if resp.text else resp.reason_phrase


class GroqClient:
    def __init__(
        self,
        pool: KeyPool,
        base_url: str = "https://api.groq.com/openai/v1",
        timeout: float = 20.0,
        http2: bool = True,
        transport: httpx.AsyncBaseTransport | None = None,
        max_transient_retries: int = 1,
    ) -> None:
        self.pool = pool
        self.max_transient_retries = max_transient_retries
        if http2:
            try:
                import h2  # noqa: F401
            except ImportError:  # pragma: no cover
                http2 = False
        self._http = httpx.AsyncClient(
            base_url=base_url.rstrip("/") + "/",
            timeout=httpx.Timeout(timeout, connect=5.0),
            limits=httpx.Limits(max_connections=50, max_keepalive_connections=20, keepalive_expiry=60),
            http2=http2 if transport is None else False,
            transport=transport,
        )

    async def aclose(self) -> None:
        await self._http.aclose()

    async def _send(
        self, model: str, build: Callable[[str], httpx.Request], stream: bool = False
    ) -> httpx.Response:
        """Send with failover. Returns a successful (2xx) response; for stream=True caller must close."""
        stats = _current_stats.get()
        transient_left = self.max_transient_retries
        prev: KeyState | None = None
        last_exc: Exception | None = None
        # Each key may be tried at most once per 429/401; bound attempts generously.
        for _ in range(len(self.pool) + self.max_transient_retries + 1):
            ks = self.pool.acquire(model)  # raises RateLimited / NoUsableKeys
            if prev is not None and prev is not ks:
                prev.failovers += 1
                if stats is not None:
                    stats.key_switches += 1
            ks.requests += 1
            if stats is not None:
                stats.requests += 1
            try:
                resp = await self._http.send(build(ks.key), stream=stream)
            except httpx.TransportError as e:
                ks.errors += 1
                last_exc = e
                logger.warning("Groq transport error on %s (%s): %s", ks.key_id, model, type(e).__name__)
                if transient_left > 0:
                    transient_left -= 1
                    prev = ks
                    continue
                raise GroqAPIError(0, f"transport error: {type(e).__name__}") from e

            if resp.status_code < 400:
                return resp

            if stream:
                await resp.aread()
                await resp.aclose()
            if resp.status_code == 429:
                cd = cooldown_from_headers(resp.headers, self.pool.default_cooldown)
                self.pool.mark_rate_limited(ks, model, cd)
                prev = ks
                continue
            if resp.status_code == 401:
                self.pool.mark_unauthorized(ks)
                prev = ks
                continue
            if resp.status_code in (400, 403, 404) and _error_code(resp) in KEY_MODEL_BLOCKED_CODES:
                # This key's account can't use this model (terms not accepted, no access).
                # Other keys may be fine, so park the pair and fail over.
                self.pool.mark_model_blocked(ks, model, _error_code(resp))
                prev = ks
                continue
            ks.errors += 1
            if resp.status_code >= 500 and transient_left > 0:
                transient_left -= 1
                prev = ks
                logger.warning("Groq %s on %s (%s); retrying", resp.status_code, ks.key_id, model)
                continue
            raise GroqAPIError(resp.status_code, _error_message(resp))
        if last_exc is not None:
            raise GroqAPIError(0, f"transport error: {type(last_exc).__name__}") from last_exc
        raise GroqAPIError(0, "exhausted retries")

    @staticmethod
    def _auth(key: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {key}"}

    async def post_json(self, path: str, model: str, payload: dict[str, Any]) -> dict[str, Any]:
        body = {"model": model, **payload}

        def build(key: str) -> httpx.Request:
            return self._http.build_request("POST", path, json=body, headers=self._auth(key))

        resp = await self._send(model, build)
        data: dict[str, Any] = resp.json()
        return data

    async def post_bytes(self, path: str, model: str, payload: dict[str, Any]) -> bytes:
        body = {"model": model, **payload}

        def build(key: str) -> httpx.Request:
            return self._http.build_request("POST", path, json=body, headers=self._auth(key))

        resp = await self._send(model, build)
        return resp.content

    async def post_multipart(
        self,
        path: str,
        model: str,
        data: dict[str, str],
        files: dict[str, tuple[str, bytes, str]],
    ) -> dict[str, Any]:
        form = {"model": model, **data}

        def build(key: str) -> httpx.Request:
            return self._http.build_request("POST", path, data=form, files=files, headers=self._auth(key))

        resp = await self._send(model, build)
        out: dict[str, Any] = resp.json()
        return out

    @asynccontextmanager
    async def stream_sse(
        self, path: str, model: str, payload: dict[str, Any]
    ) -> AsyncIterator[AsyncIterator[dict[str, Any]]]:
        """Yield an async iterator of parsed SSE `data:` JSON events (stops at [DONE])."""
        body = {"model": model, "stream": True, **payload}

        def build(key: str) -> httpx.Request:
            headers = {**self._auth(key), "Accept": "text/event-stream"}
            return self._http.build_request("POST", path, json=body, headers=headers)

        resp = await self._send(model, build, stream=True)
        try:
            yield iter_sse(resp.aiter_lines())
        finally:
            await resp.aclose()


async def iter_sse(lines: AsyncIterator[str]) -> AsyncIterator[dict[str, Any]]:
    """Parse server-sent events. Supports multi-line `data:` fields and ignores comments."""
    buf: list[str] = []
    async for raw in lines:
        line = raw.rstrip("\r")
        if line == "":
            if buf:
                data = "\n".join(buf)
                buf = []
                if data.strip() == "[DONE]":
                    return
                event = json.loads(data)
                if isinstance(event, dict) and "error" in event and "choices" not in event:
                    err = event["error"]
                    msg = err.get("message", str(err)) if isinstance(err, dict) else str(err)
                    raise GroqAPIError(500, f"stream error: {msg}")
                yield event
            continue
        if line.startswith(":"):
            continue
        if line.startswith("data:"):
            buf.append(line[5:].lstrip(" "))
    if buf:
        data = "\n".join(buf)
        if data.strip() != "[DONE]":
            yield json.loads(data)
