"""Community feed and the weekly challenge.

community_feed/{id}: displayName, kind, text, at, visible. Ids sort newest-first (inverted epoch
milliseconds), so ``where_eq("visible", True, limit=50)`` - ordered by id - returns the newest docs.

community_challenges/{challengeId}_{weekKey}: participants {userId: true}, written once per user
the first time they view the challenge with some progress.
"""

from __future__ import annotations

import secrets
import time
from dataclasses import dataclass
from datetime import date
from typing import Any

from app.core import clock
from app.services.docstore import DocStore
from app.services.stats import get_days, num

FEED = "community_feed"
CHALLENGES = "community_challenges"
FEED_READ = 50
FEED_SHOW = 30
STREAK_MILESTONES = (3, 7, 14, 30)
_MAX_MS = 10**13


def feed_id(now_ms: int | None = None) -> str:
    ms = now_ms if now_ms is not None else int(time.time() * 1000)
    return f"{_MAX_MS - ms:013d}-{secrets.token_hex(3)}"


async def post(docs: DocStore, user_id: str, display_name: str, kind: str, text: str) -> None:
    await docs.set(
        FEED,
        feed_id(),
        {
            "userId": user_id,
            "displayName": display_name,
            "kind": kind,
            "text": text,
            "at": clock.now_iso(),
            "visible": True,
        },
    )


async def read_feed(docs: DocStore, limit: int = FEED_SHOW) -> list[dict[str, Any]]:
    rows = await docs.where_eq(FEED, "visible", True, limit=FEED_READ)
    items = [d for _, d in rows]
    items.sort(key=lambda d: str(d.get("at", "")), reverse=True)
    return [
        {
            "displayName": d.get("displayName", ""),
            "kind": d.get("kind", ""),
            "text": d.get("text", ""),
            "at": d.get("at"),
        }
        for d in items[:limit]
    ]


async def maybe_post_streak(docs: DocStore, user_id: str, profile: dict[str, Any], streak: int) -> bool:
    if streak not in STREAK_MILESTONES or not profile.get("showInCommunity", True):
        return False
    name = profile.get("displayName", "A learner")
    await post(docs, user_id, name, "streak", f"{name} practised {streak} days in a row.")
    return True


GAME_NAMES = {"word-sprint": "Word Sprint", "phrase-match": "Phrase Match"}


async def maybe_post_best(
    docs: DocStore, user_id: str, profile: dict[str, Any], game: str, score: int
) -> bool:
    if score <= 0 or not profile.get("showInCommunity", True):
        return False
    name = profile.get("displayName", "A learner")
    await post(
        docs, user_id, name, "best", f"{name} set a new {GAME_NAMES.get(game, game)} best: {score} points."
    )
    return True


@dataclass(frozen=True)
class Challenge:
    id: str
    title: str
    description: str
    goal: int
    metric: str  # daily_stats field
    divisor: float = 1.0  # e.g. seconds -> minutes


CHALLENGES_LIST = (
    Challenge(
        "practice-5",
        "Finish 5 practice sessions",
        "Complete five daily practice sessions this week.",
        5,
        "practiceDone",
    ),
    Challenge("review-50", "Review 50 cards", "Go through fifty review cards this week.", 50, "reviews"),
    Challenge(
        "games-10",
        "Play 10 game rounds",
        "Play ten rounds of Word Sprint or Phrase Match this week.",
        10,
        "gamesPlayed",
    ),
    Challenge(
        "speak-20",
        "Speak for 20 minutes",
        "Spend twenty minutes talking with the tutor this week.",
        20,
        "secondsSpoken",
        60.0,
    ),
)


def challenge_for(day: date | None = None) -> tuple[Challenge, str]:
    d = day or clock.ist_date()
    week = d.isocalendar()[1]
    return CHALLENGES_LIST[week % len(CHALLENGES_LIST)], clock.week_key(d)


async def challenge_view(docs: DocStore, user_id: str, day: date | None = None) -> dict[str, Any]:
    ch, week = challenge_for(day)
    days = await get_days(docs, user_id, clock.week_days(day))
    progress = int(sum(num(doc, ch.metric) for doc in days.values()) / ch.divisor)
    doc_id = f"{ch.id}_{week}"
    doc = await docs.get(CHALLENGES, doc_id) or {}
    participants: dict[str, Any] = dict(doc.get("participants") or {})
    if progress > 0 and user_id not in participants:
        participants[user_id] = True
        await docs.set(
            CHALLENGES,
            doc_id,
            {"participants": {user_id: True}, "challenge": ch.id, "week": week},
            merge=True,
        )
    return {
        "id": doc_id,
        "title": ch.title,
        "description": ch.description,
        "goal": ch.goal,
        "progress": min(progress, ch.goal),
        "endsAt": clock.week_ends_at(day),
        "participants": len(participants),
    }
