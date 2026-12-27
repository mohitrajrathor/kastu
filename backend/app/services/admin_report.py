"""Builds ``GET /api/admin/overview`` (shape: .scratch/ADMIN_CONTRACT.md).

Daily/kpi/byModel numbers = persisted ``usage_daily`` docs merged with this instance's unflushed
counters. Latency and key health are in-process (since ``liveSince``).

Firestore reads per overview call: 1 (admin re-check) + ``days`` docs (cached ``admin_days_cache_s``)
+ 1 count() aggregation per 1000 users (cached ``admin_user_count_cache_s``).
"""

from __future__ import annotations

import time
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from app.api.topics import DEFAULT_TOPICS, TOPICS_BY_ID
from app.core.pricing import firestore_cost, load_pricing, model_cost
from app.services.usage import KINDS, DayUsage, day_key, utc_now

if TYPE_CHECKING:
    from app.services.container import Services
    from app.services.storage import Repository

KIND_CATEGORY = {"chat": "llm", "grammar": "llm", "stt": "stt", "tts": "tts"}
LATENCY_FIELDS = ("sttMs", "llmFirstTokenMs", "firstAudioMs", "grammarMs", "totalMs")


def _num(v: float, digits: int = 0) -> float | int:
    if digits == 0:
        return round(v)
    return round(v, digits)


def _usd(v: float) -> float:
    return round(v, 6)


def _div(a: float, b: float) -> float:
    return a / b if b else 0.0


def model_rows(du: DayUsage, pricing: dict[str, Any]) -> list[dict[str, Any]]:
    """Per (kind, model) usage + list-price cost for the given (possibly multi-day) usage."""
    rows: list[dict[str, Any]] = []
    for slug, f in du.with_prefix("m").items():
        meta = du.models.get(slug) or {
            "model": slug.partition("__")[2] or slug,
            "kind": slug.partition("__")[0],
        }
        model, kind = meta["model"], meta["kind"]
        cost = model_cost(
            pricing,
            model,
            input_tokens=f.get("inputTokens", 0),
            output_tokens=f.get("outputTokens", 0),
            billed_audio_seconds=f.get("billedAudioSeconds", 0),
            chars=f.get("chars", 0),
        )
        rows.append(
            {
                "model": model,
                "kind": kind,
                "requests": _num(f.get("requests", 0)),
                "errors": _num(f.get("errors", 0)),
                "rateLimited429": _num(f.get("rateLimited429", 0)),
                "inputTokens": _num(f.get("inputTokens", 0)),
                "outputTokens": _num(f.get("outputTokens", 0)),
                "audioSeconds": _num(f.get("audioSeconds", 0), 1),
                "chars": _num(f.get("chars", 0)),
                "costUsd": _usd(cost or 0.0),
                "avgLatencyMs": _num(_div(f.get("latencyMsSum", 0), f.get("latencyCount", 0))),
                "_priced": cost is not None,
                "_billedAudioSeconds": f.get("billedAudioSeconds", 0),
            }
        )
    order = {k: i for i, k in enumerate(KINDS)}
    rows.sort(key=lambda r: (order.get(r["kind"], 99), r["model"]))
    return rows


class AdminReporter:
    def __init__(
        self, clock: Callable[[], datetime] = utc_now, monotonic: Callable[[], float] = time.monotonic
    ) -> None:
        self._clock = clock
        self._mono = monotonic
        # (dates, flush generation) -> (expires_at, persisted docs)
        self._days_cache: dict[tuple[tuple[str, ...], int], tuple[float, dict[str, DayUsage]]] = {}
        self._count_cache: tuple[float, int] | None = None

    async def _persisted(
        self, repo: Repository, dates: list[str], generation: int, ttl: float
    ) -> dict[str, DayUsage]:
        key = (tuple(dates), generation)
        hit = self._days_cache.get(key)
        now = self._mono()
        if hit is not None and hit[0] > now:
            return {d: du.copy() for d, du in hit[1].items()}
        data = await repo.get_usage_days(dates)
        self._days_cache = {k: v for k, v in self._days_cache.items() if k[1] == generation and v[0] > now}
        self._days_cache[key] = (now + ttl, {d: du.copy() for d, du in data.items()})
        return data

    async def _total_users(self, repo: Repository, ttl: float) -> int:
        now = self._mono()
        if self._count_cache is not None and self._count_cache[0] > now:
            return self._count_cache[1]
        total = await repo.count_users()
        self._count_cache = (now + ttl, total)
        return total

    async def overview(self, svc: Services, days: int) -> dict[str, Any]:
        settings = svc.settings
        pricing = load_pricing(settings.pricing_json)
        free_groq = bool(pricing.get("groqFreeTier", True))
        now = self._clock()
        dates = [day_key(now - timedelta(days=i)) for i in range(days - 1, -1, -1)]
        today = dates[-1]
        usage = svc.usage

        async def load() -> dict[str, DayUsage]:
            return await self._persisted(svc.repo, dates, usage.generation, settings.admin_days_cache_s)

        persisted, unflushed = await usage.consistent_read(load)
        unreported_reads, unreported_writes = usage.unreported_ops(svc.repo)
        merged: dict[str, DayUsage] = {}
        for d in dates:
            du = persisted.get(d, DayUsage())
            if d in unflushed:
                du.merge(unflushed[d])
            if d == today:
                du.inc("fs.reads", unreported_reads)
                du.inc("fs.writes", unreported_writes)
            merged[d] = du
        rng = DayUsage()
        for du in merged.values():
            rng.merge(du)

        total_users = await self._total_users(svc.repo, settings.admin_user_count_cache_s)

        # ---- per model / cost
        by_model = model_rows(rng, pricing)
        cost_breakdown: list[dict[str, Any]] = []
        unpriced: list[str] = []
        for r in by_model:
            if not r["_priced"]:
                unpriced.append(r["model"])
            if r["kind"] in ("chat", "grammar"):
                detail = f"{r['inputTokens']:,} in / {r['outputTokens']:,} out tokens"
            elif r["kind"] == "stt":
                detail = (
                    f"{r['audioSeconds']:,} s audio ({r['_billedAudioSeconds']:,.0f} s billed, 10 s minimum)"
                )
            else:
                detail = f"{r['chars']:,} characters"
            notes = [detail]
            if not r["_priced"]:
                notes.append("no price configured (set PRICING_JSON)")
            if free_groq:
                notes.append("Groq free tier: not billed")
            cost_breakdown.append(
                {
                    "item": f"Groq · {r['kind']} ({r['model']})",
                    "category": KIND_CATEGORY.get(r["kind"], "llm"),
                    "costUsd": r["costUsd"],
                    "billedUsd": 0.0 if free_groq else r["costUsd"],
                    "note": "; ".join(notes),
                }
            )
        is_firestore = svc.repo.name == "firestore"  # memory backend ops are counted but free
        fs_list = fs_billed = 0.0
        for du in merged.values() if is_firestore else ():
            listed, billed = firestore_cost(pricing, du.get("fs.reads"), du.get("fs.writes"))
            fs_list += listed
            fs_billed += billed
        fs_reads, fs_writes = rng.get("fs.reads"), rng.get("fs.writes")
        fs_cfg = pricing.get("firestore", {})
        cost_breakdown.append(
            {
                "item": f"Firestore ({svc.repo.name})",
                "category": "database",
                "costUsd": _usd(fs_list),
                "billedUsd": _usd(fs_billed),
                "note": (
                    ("" if is_firestore else "in-memory storage (dev): no database cost; ")
                    + f"{int(fs_reads):,} reads / {int(fs_writes):,} writes made by the app; "
                    f"free quota {int(fs_cfg.get('free_reads_per_day', 0)):,} reads + "
                    f"{int(fs_cfg.get('free_writes_per_day', 0)):,} writes per day"
                ),
            }
        )
        cost_breakdown.append(
            {
                "item": "Cloud Run",
                "category": "compute",
                "costUsd": 0.0,
                "billedUsd": 0.0,
                "note": (
                    f"estimated $0 within free tier; {int(rng.get('httpRequests')):,} HTTP requests + "
                    f"{int(rng.get('wsConnections')):,} WebSocket connections"
                ),
            }
        )
        cost_total = sum(c["costUsd"] for c in cost_breakdown)
        billed_total = sum(c["billedUsd"] for c in cost_breakdown)
        for r in by_model:
            r.pop("_priced")
            r.pop("_billedAudioSeconds")

        # ---- daily series
        daily: list[dict[str, Any]] = []
        for d in dates:
            du = merged[d]
            day_cost = sum(r["costUsd"] for r in model_rows(du, pricing))
            if is_firestore:
                day_cost += firestore_cost(pricing, du.get("fs.reads"), du.get("fs.writes"))[0]
            daily.append(
                {
                    "date": d,
                    "activeUsers": len(du.active_users),
                    "newUsers": _num(du.get("newUsers")),
                    "sessions": _num(du.get("sessions")),
                    "turns": _num(du.get("turns")),
                    "inputTokens": _num(du.get("inputTokens")),
                    "outputTokens": _num(du.get("outputTokens")),
                    "ttsChars": _num(du.get("ttsChars")),
                    "sttAudioSeconds": _num(du.get("sttAudioSeconds"), 1),
                    "groqRequests": _num(du.get("groqRequests")),
                    "rateLimited429": _num(du.get("rateLimited429")),
                    "costUsd": _usd(day_cost),
                }
            )

        sessions, turns = rng.get("sessions"), rng.get("turns")
        corrections = rng.get("corrections")
        kpis = {
            "totalUsers": total_users,
            "newUsers": _num(rng.get("newUsers")),
            "activeUsersToday": len(merged[today].active_users),
            "activeUsersRange": len(rng.active_users),
            "sessions": _num(sessions),
            "turns": _num(turns),
            "avgSessionSeconds": _num(_div(rng.get("sessionSeconds"), sessions), 1),
            "avgTurnsPerSession": _num(_div(rng.get("sessionTurns"), sessions), 2),
            "corrections": _num(corrections),
            "correctionsPerTurn": _num(_div(corrections, turns), 3),
            "costUsd": _usd(cost_total),
            "billedUsd": _usd(billed_total),
            "costPerTurnUsd": _usd(_div(cost_total, turns)),
            "inputTokens": _num(rng.get("inputTokens")),
            "outputTokens": _num(rng.get("outputTokens")),
            "sttAudioSeconds": _num(rng.get("sttAudioSeconds"), 1),
            "ttsChars": _num(rng.get("ttsChars")),
            "groqRequests": _num(rng.get("groqRequests")),
            "rateLimited429": _num(rng.get("rateLimited429")),
            "failovers": _num(rng.get("failovers")),
            "ttsFallbacks": _num(rng.get("ttsFallbacks")),
            "replyFallbacks": _num(rng.get("replyFallbacks")),
        }

        # ---- latency (in-process rolling window)
        summary = svc.metrics.summary()
        latency: dict[str, Any] = {"count": summary["count"]}
        for f in LATENCY_FIELDS:
            stat = summary.get(f) or {}
            latency[f] = {
                "p50": None if stat.get("p50") is None else round(stat["p50"]),
                "p95": None if stat.get("p95") is None else round(stat["p95"]),
            }

        # ---- keys (in-process)
        keys: list[dict[str, Any]] = []
        if svc.pool is not None:
            for k in svc.pool.stats()["keys"]:
                keys.append(
                    {
                        "id": k["id"],
                        "requests": k["requests"],
                        "rateLimited429": k["rateLimited"],
                        "failovers": k["failovers"],
                        "errors": k["errors"],
                        "disabled": k["disabled"],
                        "coolingModels": k["coolingModels"],
                        "quota": k["quota"],
                    }
                )

        # ---- topics / error types
        topic_stats = rng.with_prefix("topics")
        topic_ids = [t.id for t in DEFAULT_TOPICS] + sorted(set(topic_stats) - set(TOPICS_BY_ID))
        topics = [
            {
                "topic": tid,
                "title": TOPICS_BY_ID[tid].title if tid in TOPICS_BY_ID else tid,
                "sessions": _num(topic_stats.get(tid, {}).get("sessions", 0)),
                "turns": _num(topic_stats.get(tid, {}).get("turns", 0)),
            }
            for tid in topic_ids
        ]
        topics.sort(key=lambda t: (-float(t["sessions"]), -float(t["turns"])))
        error_types = sorted(
            (
                {"errorType": et, "count": _num(v.get("count", 0))}
                for et, v in rng.with_prefix("errorTypes").items()
            ),
            key=lambda e: (-float(e["count"]), str(e["errorType"])),
        )

        return {
            "generatedAt": now.isoformat(),
            "liveSince": usage.live_since,
            "range": {"from": dates[0], "to": today, "days": days},
            "kpis": kpis,
            "daily": daily,
            "byModel": by_model,
            "costBreakdown": cost_breakdown,
            "latency": latency,
            "keys": keys,
            "topics": topics,
            "errorTypes": error_types,
            "storage": {
                "backend": svc.repo.name,
                "reads": svc.repo.ops.reads,
                "writes": svc.repo.ops.writes,
                "rangeReads": int(fs_reads),
                "rangeWrites": int(fs_writes),
                "lastFlushAt": usage.last_flush_at,
                "flushIntervalS": settings.usage_flush_interval_s,
            },
            "pricing": {
                "source": pricing.get("source", ""),
                "checkedAt": pricing.get("checkedAt", ""),
                "freeTier": free_groq,
                "unpricedModels": sorted(set(unpriced)),
            },
        }
