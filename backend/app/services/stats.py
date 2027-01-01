"""Per-user daily counters (``daily_stats``) and per-item answer stats (``item_stats``).

daily_stats/{userId}_{YYYY-MM-DD} (IST):
  secondsSpoken, wordsSpoken, errors, errorsByType.{type}, voiceSessions, tutorSeconds (practice and
  scenario sessions; drives the free cap), practiceDone, articlesRead, quizCorrect, quizTotal,
  reviews, gamesPlayed, wpmSum / wpmCount, writingSum / writingCount, userId, date

item_stats/{itemId}: attempts, correct, msTotal, kind, listed (constant, for admin listing)
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Any

from app.core import clock
from app.services.docstore import DocStore

logger = logging.getLogger(__name__)

DAILY = "daily_stats"
ITEMS = "item_stats"


def daily_id(user_id: str, date: str) -> str:
    return f"{user_id}_{date}"


async def bump_daily(
    docs: DocStore, user_id: str, fields: dict[str, int | float], date: str | None = None
) -> None:
    day = date or clock.today_ist()
    fields = {k: v for k, v in fields.items() if v}
    if not fields:
        return
    await docs.increment(DAILY, daily_id(user_id, day), fields, extra={"userId": user_id, "date": day})


async def get_days(docs: DocStore, user_id: str, dates: list[str]) -> dict[str, dict[str, Any]]:
    got = await docs.get_many(DAILY, [daily_id(user_id, d) for d in dates])
    return {d: got.get(daily_id(user_id, d), {}) for d in dates}


async def tutor_seconds_today(docs: DocStore, user_id: str) -> int:
    doc = await docs.get(DAILY, daily_id(user_id, clock.today_ist())) or {}
    return int(doc.get("tutorSeconds", 0) or 0)


def num(doc: dict[str, Any], key: str) -> float:
    v = doc.get(key, 0)
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else 0.0


@dataclass
class ItemAnswer:
    item_id: str
    kind: str
    correct: bool
    ms: int = 0


async def record_items(docs: DocStore, answers: list[ItemAnswer]) -> None:
    """One merged increment per item (no reads). Failures are logged, never raised."""

    async def one(a: ItemAnswer) -> None:
        await docs.increment(
            ITEMS,
            a.item_id,
            {"attempts": 1, "correct": 1 if a.correct else 0, "msTotal": max(0, int(a.ms))},
            extra={"kind": a.kind, "listed": True},
        )

    if not answers:
        return
    results = await asyncio.gather(*(one(a) for a in answers), return_exceptions=True)
    for r in results:
        if isinstance(r, Exception):
            logger.warning("item_stats write failed: %r", r)
