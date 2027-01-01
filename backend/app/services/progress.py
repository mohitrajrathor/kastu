"""Progress analytics from daily_stats, the review doc and the profile (no scans of sessions)."""

from __future__ import annotations

from typing import Any

from app.core import clock
from app.services import srs
from app.services.docstore import DocStore
from app.services.practice import PRACTICE
from app.services.profiles import get_profile, streak_view
from app.services.stats import get_days, num


def _per100(errors: float, words: float) -> float:
    return round(errors / words * 100, 1) if words else 0.0


def aggregate(
    profile: dict[str, Any], items: dict[str, srs.Card], days: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    dates = sorted(days)
    total = {
        k: 0.0
        for k in (
            "practiceDone",
            "voiceSessions",
            "secondsSpoken",
            "wordsSpoken",
            "articlesRead",
            "reviews",
            "errors",
            "quizCorrect",
            "quizTotal",
            "writingSum",
            "writingCount",
        )
    }
    by_type: dict[str, int] = {}
    trend = []
    history = []
    for d in dates:
        doc = days[d]
        for k in total:
            total[k] += num(doc, k)
        for t, n in (doc.get("errorsByType") or {}).items():
            if isinstance(n, (int, float)):
                by_type[t] = by_type.get(t, 0) + int(n)
        trend.append(
            {
                "date": d,
                "wordsSpoken": int(num(doc, "wordsSpoken")),
                "errorsPer100": _per100(num(doc, "errors"), num(doc, "wordsSpoken")),
                "practiceDone": int(num(doc, "practiceDone")),
            }
        )
        if num(doc, "wpmCount"):
            history.append({"date": d, "wpm": round(num(doc, "wpmSum") / num(doc, "wpmCount"))})
    st = srs.stats(items)
    onboarding = profile.get("onboarding") or {}
    bests = profile.get("gameBests") or {}
    return {
        "streak": streak_view(profile),
        "totals": {
            "practiceSessions": int(total["practiceDone"]),
            "voiceSessions": int(total["voiceSessions"]),
            "minutesSpoken": round(total["secondsSpoken"] / 60, 1),
            "wordsSpoken": int(total["wordsSpoken"]),
            "articlesRead": int(total["articlesRead"]),
            "reviews": int(total["reviews"]),
        },
        "errors": {"per100Words": _per100(total["errors"], total["wordsSpoken"]), "byType": by_type},
        "trend": trend,
        "vocab": {"learning": st["learning"], "mastered": st["mastered"], "due": st["due"]},
        "quiz": {
            "accuracy": round(total["quizCorrect"] / total["quizTotal"], 3) if total["quizTotal"] else None
        },
        "reading": {
            "latestWpm": history[-1]["wpm"] if history else onboarding.get("readingWpm"),
            "history": history,
        },
        "writing": {
            "avgScore": round(total["writingSum"] / total["writingCount"]) if total["writingCount"] else None
        },
        "level": {"current": profile.get("level"), "onboarding": onboarding.get("level")},
        "games": {"wordSprintBest": bests.get("word-sprint"), "phraseMatchBest": bests.get("phrase-match")},
    }


async def progress(docs: DocStore, user_id: str, email: str = "", days: int = 30) -> dict[str, Any]:
    profile = await get_profile(docs, user_id, email)
    items = await srs.load(docs, user_id)
    daily = await get_days(docs, user_id, clock.last_days(days))
    return aggregate(profile, items, daily)


async def practice_history(docs: DocStore, user_id: str, limit: int = 30) -> list[dict[str, Any]]:
    rows = await docs.where_eq(PRACTICE, "userId", user_id, limit=500)
    rows.sort(key=lambda r: str(r[1].get("startedAt", "")), reverse=True)
    out = []
    for sid, d in rows[:limit]:
        steps = d.get("steps") or {}
        out.append(
            {
                "id": sid,
                "date": d.get("date"),
                "articleId": d.get("articleId"),
                "articleTitle": d.get("articleTitle"),
                "completed": bool(d.get("completedAt")),
                "scores": {
                    k: (steps.get(k) or {}).get("score") for k in ("comprehension", "summary", "quiz", "game")
                },
            }
        )
    return out
