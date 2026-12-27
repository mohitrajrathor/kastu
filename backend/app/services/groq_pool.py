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
  * every HTTP attempt is reported to an optional ``UsageRecorder`` (kind, model, key, status,
    latency, tokens / audio seconds / characters), and ``x-ratelimit-*`` headers are kept as
    per-(key, model) quota snapshots on the ``KeyState``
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
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

from app.services.usage import UsageRecorder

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


_QUOTA_HEADERS = {
    "limitRequests": "x-ratelimit-limit-requests",
    "remainingRequests": "x-ratelimit-remaining-requests",
    "limitTokens": "x-ratelimit-limit-tokens",
    "remainingTokens": "x-ratelimit-remaining-tokens",
}


def parse_ratelimit_headers(headers: Mapping[str, str], now: datetime | None = None) -> dict[str, Any]:
    """Quota snapshot from Groq's ``x-ratelimit-*`` headers (empty dict when none are present).

    Groq reports requests per *day* and tokens per *minute*; reset durations such as
    ``"3h36m0s"`` are converted to absolute ISO timestamps.
    """
    now = now or datetime.now(UTC)
    out: dict[str, Any] = {}
    for name, header in _QUOTA_HEADERS.items():
        raw = headers.get(header)
        if raw is None:
            continue
        try:
            out[name] = int(float(raw))
        except ValueError:
            continue
    for name, header in (
        ("resetAt", "x-ratelimit-reset-requests"),
        ("resetTokensAt", "x-ratelimit-reset-tokens"),
    ):
        raw = headers.get(header)
        secs = parse_duration(raw) if raw else None
        if secs is not None:
            out[name] = (now + timedelta(seconds=secs)).isoformat()
    if out:
        out["updatedAt"] = now.isoformat()
    return out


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
    quota: dict[str, dict[str, Any]] = field(default_factory=dict)  # model -> last rate-limit snapshot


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
                    "quota": {m: dict(q) for m, q in ks.quota.items()},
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


STT_MIN_BILLED_S = 10.0  # Groq bills every transcription as at least 10 seconds of audio


def _kind_for(path: str, kind: str | None) -> str:
    if kind:
        return kind
    if "transcriptions" in path or "translations" in path:
        return "stt"
    if "speech" in path:
        return "tts"
    return "chat"


def extract_usage(data: Any) -> dict[str, int] | None:
    """Token usage from a chat response or final stream chunk (``usage`` or ``x_groq.usage``)."""
    if not isinstance(data, dict):
        return None
    usage = data.get("usage")
    if not isinstance(usage, dict):
        xg = data.get("x_groq")
        usage = xg.get("usage") if isinstance(xg, dict) else None
    if not isinstance(usage, dict):
        return None
    try:
        return {
            "input_tokens": int(usage.get("prompt_tokens") or 0),
            "output_tokens": int(usage.get("completion_tokens") or 0),
        }
    except (TypeError, ValueError):
        return None


class SSEStream:
    """Async iterator over parsed SSE events that remembers the token usage chunk.

    Iterates exactly like ``iter_sse`` (existing callers are unaffected); ``usage`` is set
    once a chunk carrying ``usage`` / ``x_groq.usage`` has been seen.
    """

    def __init__(self, events: AsyncIterator[dict[str, Any]]) -> None:
        self._events = events
        self.usage: dict[str, int] | None = None
        self.failed = False

    def __aiter__(self) -> SSEStream:
        return self

    async def __anext__(self) -> dict[str, Any]:
        try:
            event = await self._events.__anext__()
        except StopAsyncIteration:
            raise
        except Exception:
            self.failed = True
            raise
        usage = extract_usage(event)
        if usage is not None:
            self.usage = usage
        return event


class GroqClient:
    def __init__(
        self,
        pool: KeyPool,
        base_url: str = "https://api.groq.com/openai/v1",
        timeout: float = 20.0,
        http2: bool = True,
        transport: httpx.AsyncBaseTransport | None = None,
        max_transient_retries: int = 1,
        usage: UsageRecorder | None = None,
    ) -> None:
        self.pool = pool
        self.max_transient_retries = max_transient_retries
        self.usage = usage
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

    # ------------------------------------------------------------------ accounting
    @staticmethod
    def _elapsed_ms(started: float) -> float:
        return (time.perf_counter() - started) * 1000.0

    def _record(
        self, kind: str, model: str, ks: KeyState, status: str, started: float, **amounts: float
    ) -> None:
        if self.usage is None:
            return
        try:
            self.usage.record_call(kind, model, ks.key_id, status, self._elapsed_ms(started), **amounts)
        except Exception:  # accounting must never break a request
            logger.exception("usage recording failed")

    @staticmethod
    def _capture_quota(ks: KeyState, model: str, headers: Mapping[str, str]) -> None:
        snap = parse_ratelimit_headers(headers)
        if snap:
            ks.quota[model] = {**ks.quota.get(model, {}), **snap}

    # ------------------------------------------------------------------ send
    async def _send(
        self, model: str, build: Callable[[str], httpx.Request], stream: bool = False, kind: str = "chat"
    ) -> tuple[httpx.Response, KeyState, float]:
        """Send with failover. Returns a successful (2xx) response, the key that served it and the
        attempt's start time (perf_counter); for stream=True the caller must close the response.
        Failed attempts are recorded here; the caller records the successful one (it knows the usage)."""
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
                if self.usage is not None:
                    self.usage.record_failover(prev.key_id)
            ks.requests += 1
            if stats is not None:
                stats.requests += 1
            started = time.perf_counter()
            try:
                resp = await self._http.send(build(ks.key), stream=stream)
            except httpx.TransportError as e:
                ks.errors += 1
                last_exc = e
                self._record(kind, model, ks, "error", started)
                logger.warning("Groq transport error on %s (%s): %s", ks.key_id, model, type(e).__name__)
                if transient_left > 0:
                    transient_left -= 1
                    prev = ks
                    continue
                raise GroqAPIError(0, f"transport error: {type(e).__name__}") from e

            self._capture_quota(ks, model, resp.headers)
            if resp.status_code < 400:
                return resp, ks, started

            if stream:
                await resp.aread()
                await resp.aclose()
            self._record(kind, model, ks, "429" if resp.status_code == 429 else "error", started)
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

    async def post_json(
        self, path: str, model: str, payload: dict[str, Any], kind: str | None = None
    ) -> dict[str, Any]:
        body = {"model": model, **payload}
        kind = _kind_for(path, kind)

        def build(key: str) -> httpx.Request:
            return self._http.build_request("POST", path, json=body, headers=self._auth(key))

        resp, ks, started = await self._send(model, build, kind=kind)
        data: dict[str, Any] = resp.json()
        self._record(kind, model, ks, "ok", started, **(extract_usage(data) or {}))
        return data

    async def post_bytes(
        self, path: str, model: str, payload: dict[str, Any], kind: str | None = None
    ) -> bytes:
        body = {"model": model, **payload}
        kind = _kind_for(path, kind)

        def build(key: str) -> httpx.Request:
            return self._http.build_request("POST", path, json=body, headers=self._auth(key))

        resp, ks, started = await self._send(model, build, kind=kind)
        text = body.get("input")
        self._record(kind, model, ks, "ok", started, chars=len(text) if isinstance(text, str) else 0)
        return resp.content

    async def post_multipart(
        self,
        path: str,
        model: str,
        data: dict[str, str],
        files: dict[str, tuple[str, bytes, str]],
        kind: str | None = None,
    ) -> dict[str, Any]:
        form = {"model": model, **data}
        kind = _kind_for(path, kind)

        def build(key: str) -> httpx.Request:
            return self._http.build_request("POST", path, data=form, files=files, headers=self._auth(key))

        resp, ks, started = await self._send(model, build, kind=kind)
        out: dict[str, Any] = resp.json()
        amounts: dict[str, float] = {}
        if kind == "stt":
            try:
                duration = float(out.get("duration") or 0.0)
            except (TypeError, ValueError):
                duration = 0.0
            amounts = {"audio_seconds": duration, "billed_audio_seconds": max(duration, STT_MIN_BILLED_S)}
        self._record(kind, model, ks, "ok", started, **amounts)
        return out

    @asynccontextmanager
    async def stream_sse(
        self, path: str, model: str, payload: dict[str, Any], kind: str | None = None
    ) -> AsyncIterator[SSEStream]:
        """Yield an async iterator of parsed SSE `data:` JSON events (stops at [DONE]).

        Asks Groq for a final usage chunk (``stream_options.include_usage``); the iterator's
        ``usage`` attribute holds it and the call is recorded when the stream is closed."""
        body = {"model": model, "stream": True, "stream_options": {"include_usage": True}, **payload}
        kind = _kind_for(path, kind)

        def build(key: str) -> httpx.Request:
            headers = {**self._auth(key), "Accept": "text/event-stream"}
            return self._http.build_request("POST", path, json=body, headers=headers)

        resp, ks, started = await self._send(model, build, stream=True, kind=kind)
        events = SSEStream(iter_sse(resp.aiter_lines()))
        try:
            yield events
        finally:
            await resp.aclose()
            self._record(kind, model, ks, "error" if events.failed else "ok", started, **(events.usage or {}))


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
