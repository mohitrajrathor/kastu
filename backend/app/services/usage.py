"""In-process usage counters with write-frugal daily rollups.

Every Groq call and app event increments flat counters for the current UTC day, e.g.
``turns``, ``sessions``, ``m.<kind>__<model_slug>.inputTokens``, ``topics.<id>.turns``.
``flush(repo)`` (every ~60s and on shutdown) applies them to ONE document per day
(``usage_daily/{YYYY-MM-DD}``) with Firestore ``Increment``/``ArrayUnion``, so many
instances can flush concurrently without read-modify-write. Nothing changed -> no write.

Readers (the admin overview) merge persisted days with ``unflushed()`` so numbers are live.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Protocol

logger = logging.getLogger(__name__)

KINDS = ("stt", "chat", "grammar", "tts")

# Counters that only piggyback on a flush; on their own they never trigger one
# (otherwise each flush's own write would cause the next flush, forever).
PASSIVE_COUNTERS = frozenset({"fs.reads", "fs.writes"})

_PART_RE = re.compile(r"[^A-Za-z0-9_-]")


def utc_now() -> datetime:
    return datetime.now(UTC)


def day_key(ts: datetime) -> str:
    return ts.astimezone(UTC).strftime("%Y-%m-%d")


def field_part(value: str) -> str:
    """One Firestore-safe field-path segment (no dots, slashes or spaces)."""
    return _PART_RE.sub("_", value.strip())[:80] or "_"


def model_slug(kind: str, model: str) -> str:
    return f"{field_part(kind)}__{field_part(model)}"


@dataclass
class DayUsage:
    """Counters for one UTC day. ``models`` maps slug -> {"model", "kind"} (the slug is lossy)."""

    counters: dict[str, float] = field(default_factory=dict)
    active_users: set[str] = field(default_factory=set)
    models: dict[str, dict[str, str]] = field(default_factory=dict)

    def inc(self, key: str, amount: float = 1) -> None:
        if amount:
            self.counters[key] = self.counters.get(key, 0) + amount

    def get(self, key: str) -> float:
        return self.counters.get(key, 0)

    def is_empty(self) -> bool:
        return not self.active_users and not self.models and all(k in PASSIVE_COUNTERS for k in self.counters)

    def merge(self, other: DayUsage) -> None:
        for k, v in other.counters.items():
            self.inc(k, v)
        self.active_users |= other.active_users
        for slug, meta in other.models.items():
            self.models.setdefault(slug, dict(meta))

    def copy(self) -> DayUsage:
        out = DayUsage()
        out.merge(self)
        return out

    def with_prefix(self, prefix: str) -> dict[str, dict[str, float]]:
        """``{"<id>": {"<field>": value}}`` for counters named ``<prefix>.<id>.<field>``."""
        out: dict[str, dict[str, float]] = {}
        head = prefix + "."
        for k, v in self.counters.items():
            if not k.startswith(head):
                continue
            ident, _, fld = k[len(head) :].rpartition(".")
            if not ident:  # "<prefix>.<id>" (no field), e.g. errorTypes.tense
                ident, fld = fld, "count"
            out.setdefault(ident, {})[fld] = v
        return out


class UsageRepository(Protocol):
    async def apply_usage(self, date: str, usage: DayUsage) -> None: ...


class UsageRecorder:
    def __init__(self, clock: Callable[[], datetime] = utc_now) -> None:
        self._clock = clock
        self._pending: dict[str, DayUsage] = {}
        self._inflight: dict[str, DayUsage] = {}
        self._flush_lock = asyncio.Lock()
        self._ops_reported = (0, 0)
        self.live_since = clock().isoformat()
        self.last_flush_at: str | None = None
        self.generation = 0  # bumped after each successful flush (lets readers drop caches)
        self.flush_count = 0
        self.flush_failures = 0

    # ------------------------------------------------------------------ primitives
    def _today(self) -> DayUsage:
        return self._pending.setdefault(day_key(self._clock()), DayUsage())

    def incr(self, key: str, amount: float = 1) -> None:
        self._today().inc(key, amount)

    def mark_active(self, user_id: str) -> None:
        if user_id:
            self._today().active_users.add(user_id)

    # ------------------------------------------------------------------ groq calls
    def record_call(
        self,
        kind: str,
        model: str,
        key_id: str,
        status: str,
        latency_ms: float,
        input_tokens: float = 0,
        output_tokens: float = 0,
        audio_seconds: float = 0,
        billed_audio_seconds: float = 0,
        chars: float = 0,
    ) -> None:
        """One HTTP attempt against Groq. ``status`` is ``ok`` | ``429`` | ``error``."""
        d = self._today()
        slug = model_slug(kind, model)
        d.models.setdefault(slug, {"model": model, "kind": kind})
        m = f"m.{slug}."
        d.inc("groqRequests")
        d.inc(m + "requests")
        if status == "ok":
            d.inc(m + "latencyMsSum", round(latency_ms, 1))
            d.inc(m + "latencyCount")
        elif status == "429":
            d.inc("rateLimited429")
            d.inc(m + "rateLimited429")
        else:
            d.inc("groqErrors")
            d.inc(m + "errors")
        for name, total, amount in (
            ("inputTokens", "inputTokens", input_tokens),
            ("outputTokens", "outputTokens", output_tokens),
            ("audioSeconds", "sttAudioSeconds", audio_seconds),
            ("billedAudioSeconds", "sttBilledAudioSeconds", billed_audio_seconds),
            ("chars", "ttsChars", chars),
        ):
            if amount:
                d.inc(m + name, amount)
                d.inc(total, amount)

    def record_failover(self, key_id: str) -> None:
        self.incr("failovers")

    # ------------------------------------------------------------------ app events
    def user_registered(self, user_id: str) -> None:
        self.incr("newUsers")

    def user_login(self, user_id: str) -> None:
        self.incr("logins")

    def http_request(self) -> None:
        self.incr("httpRequests")

    def ws_connected(self) -> None:
        self.incr("wsConnections")

    def session_started(self, user_id: str, topic: str) -> None:
        self.incr("sessionsStarted")
        self.mark_active(user_id)

    def session_ended(self, user_id: str, topic: str, duration_s: float, turns: int) -> None:
        d = self._today()
        d.inc("sessions")
        d.inc("sessionSeconds", max(0, round(duration_s)))
        d.inc("sessionTurns", turns)
        d.inc(f"topics.{field_part(topic)}.sessions")

    def turn_completed(
        self,
        user_id: str,
        topic: str,
        tts_fallbacks: int = 0,
        reply_fallback: bool = False,
        error_types: Iterable[str] = (),
    ) -> None:
        d = self._today()
        d.inc("turns")
        d.inc(f"topics.{field_part(topic)}.turns")
        d.inc("ttsFallbacks", tts_fallbacks)
        if reply_fallback:
            d.inc("replyFallbacks")
        for et in error_types:
            d.inc("corrections")
            d.inc(f"errorTypes.{field_part(et.lower() or 'grammar')}")
        if user_id:
            d.active_users.add(user_id)

    def turn_failed(self, user_id: str) -> None:
        self.incr("turnsFailed")

    # ------------------------------------------------------------------ flush / read
    def has_pending(self) -> bool:
        return any(not d.is_empty() for d in self._pending.values())

    def unflushed(self) -> dict[str, DayUsage]:
        """Copy of everything not yet persisted (pending + a flush currently in flight)."""
        out: dict[str, DayUsage] = {}
        for src in (self._inflight, self._pending):
            for date, du in src.items():
                out.setdefault(date, DayUsage()).merge(du)
        return out

    async def consistent_read(
        self, load: Callable[[], Awaitable[dict[str, DayUsage]]]
    ) -> tuple[dict[str, DayUsage], dict[str, DayUsage]]:
        """Run ``load`` (persisted docs) and snapshot ``unflushed()`` with no flush in between,
        so a batch is never counted twice (persisted AND in flight) or not at all."""
        async with self._flush_lock:
            persisted = await load()
            return persisted, self.unflushed()

    def unreported_ops(self, repo: Any) -> tuple[int, int]:
        """Storage reads/writes made since the last flush (not yet in any day's counters)."""
        ops = getattr(repo, "ops", None)
        if ops is None:
            return 0, 0
        return int(ops.reads) - self._ops_reported[0], int(ops.writes) - self._ops_reported[1]

    async def flush(self, repo: UsageRepository) -> int:
        """Persist pending counters; returns the number of day documents written (0 = skipped)."""
        async with self._flush_lock:
            if not self.has_pending():
                return 0
            ops = getattr(repo, "ops", None)
            if ops is not None:  # piggyback the storage reads/writes made since the last flush
                reads, writes = int(ops.reads), int(ops.writes)
                today = self._today()
                today.inc("fs.reads", reads - self._ops_reported[0])
                today.inc("fs.writes", writes - self._ops_reported[1])
                self._ops_reported = (reads, writes)
            batch, self._pending = self._pending, {}
            self._inflight = batch
            written: list[str] = []
            try:
                for date in sorted(batch):
                    if batch[date].is_empty():
                        written.append(date)  # passive-only leftovers: carried by the next flush
                        self._pending.setdefault(date, DayUsage()).merge(batch[date])
                        continue
                    await repo.apply_usage(date, batch[date])
                    written.append(date)
            except Exception:
                self.flush_failures += 1
                for date, du in batch.items():
                    if date not in written:
                        self._pending.setdefault(date, DayUsage()).merge(du)
                raise
            finally:
                self._inflight = {}
            self.flush_count += 1
            self.generation += 1
            self.last_flush_at = self._clock().isoformat()
            return sum(1 for d in written if not batch[d].is_empty())

    async def flush_safely(self, repo: UsageRepository) -> int:
        try:
            return await self.flush(repo)
        except Exception as e:
            logger.warning("Usage flush failed (%s); counters kept for the next attempt", e)
            return 0

    async def run_flusher(self, repo: UsageRepository, interval_s: float) -> None:
        """Background loop: flush every ``interval_s`` seconds until cancelled."""
        while True:
            await asyncio.sleep(interval_s)
            await self.flush_safely(repo)
