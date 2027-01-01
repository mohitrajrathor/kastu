"""Learner profiles (``profiles/{userId}``), plans and the free voice allowance.

A profile doc may exist partially (e.g. written by the WebSocket before the first
``GET /api/me/profile``), so reads always go through ``normalize``.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from app.core import clock
from app.core.config import Settings
from app.services.docstore import DocStore
from app.services.stats import tutor_seconds_today

PROFILES = "profiles"
PRO_ROLES = ("admin", "developer")
MEMORY_KEEP = 5
MISTAKES_KEEP = 50


def display_name_from_email(email: str) -> str:
    local = (email.split("@", 1)[0] if email else "").replace(".", " ").replace("_", " ").strip()
    name = local[:30].strip() or "Learner"
    if len(name) < 2:
        name = f"{name} learner"
    return name[:1].upper() + name[1:]


def default_profile(email: str) -> dict[str, Any]:
    return {
        "displayName": display_name_from_email(email),
        "email": email.lower(),
        "plan": "free",
        "proUntil": None,
        "trialUsed": False,
        "level": None,
        "onboarding": None,
        "streak": {"current": 0, "longest": 0, "lastDate": None},
        "memory": [],
        "recentMistakes": [],
        "gameBests": {},
        "showInCommunity": True,
        "mcpTokenLast4": None,
        "mcpTokenHash": None,
        "createdAt": clock.now_iso(),
        "listed": True,  # constant: lets the admin list profiles with one equality query
    }


def normalize(doc: dict[str, Any] | None, email: str = "") -> dict[str, Any]:
    base = default_profile(email or (doc or {}).get("email", ""))
    if doc:
        base.update(
            {k: v for k, v in doc.items() if v is not None or k in ("level", "onboarding", "proUntil")}
        )
        if not isinstance(base.get("streak"), dict):
            base["streak"] = {"current": 0, "longest": 0, "lastDate": None}
    return base


async def get_profile(docs: DocStore, user_id: str, email: str = "") -> dict[str, Any]:
    """Read the profile, creating it (one write) on first use."""
    doc = await docs.get(PROFILES, user_id)
    if doc is not None and doc.get("createdAt"):
        return normalize(doc, email)
    profile = normalize(doc, email)
    await docs.set(PROFILES, user_id, profile, merge=True)
    return profile


async def update_profile(docs: DocStore, user_id: str, fields: dict[str, Any]) -> None:
    await docs.set(PROFILES, user_id, fields, merge=True)


def is_pro(profile: dict[str, Any], role: str = "user", at: datetime | None = None) -> bool:
    if role in PRO_ROLES:
        return True
    if profile.get("plan") != "pro":
        return False
    until = clock.parse_iso(profile.get("proUntil"))
    return until is None or until > (at or clock.now())


def streak_view(profile: dict[str, Any], today: str | None = None) -> dict[str, Any]:
    """A streak whose last practice day is before yesterday shows as 0."""
    s = profile.get("streak") or {}
    day = today or clock.today_ist()
    last = s.get("lastDate")
    current = int(s.get("current", 0) or 0)
    if last not in (day, clock.shift_day(day, -1)):
        current = 0
    return {"current": current, "longest": int(s.get("longest", 0) or 0), "lastDate": last}


def advance_streak(profile: dict[str, Any], today: str | None = None) -> tuple[dict[str, Any], bool]:
    """Count today as a practice day. Returns (new streak, changed)."""
    day = today or clock.today_ist()
    s = profile.get("streak") or {}
    last = s.get("lastDate")
    if last == day:
        return streak_view(profile, day), False
    current = int(s.get("current", 0) or 0) + 1 if last == clock.shift_day(day, -1) else 1
    longest = max(int(s.get("longest", 0) or 0), current)
    return {"current": current, "longest": longest, "lastDate": day}, True


async def voice_limits(docs: DocStore, settings: Settings, user_id: str) -> dict[str, int]:
    used = await tutor_seconds_today(docs, user_id)
    free = settings.free_voice_seconds_per_day
    return {
        "freeVoiceSecondsPerDay": free,
        "voiceSecondsUsedToday": used,
        "voiceSecondsLeftToday": max(0, free - used),
    }


def trial_available(profile: dict[str, Any], role: str = "user") -> bool:
    return not profile.get("trialUsed") and not is_pro(profile, role)


def trial_fields(settings: Settings) -> dict[str, Any]:
    until = clock.now() + timedelta(days=settings.pro_trial_days)
    return {"plan": "pro", "proUntil": until.isoformat(), "trialUsed": True}


def profile_view(
    user_id: str, email: str, role: str, profile: dict[str, Any], limits: dict[str, int]
) -> dict[str, Any]:
    return {
        "userId": user_id,
        "email": email or profile.get("email", ""),
        "displayName": profile["displayName"],
        "plan": profile.get("plan", "free"),
        "isPro": is_pro(profile, role),
        "proUntil": profile.get("proUntil"),
        "trialAvailable": trial_available(profile, role),
        "level": profile.get("level"),
        "onboarded": profile.get("onboarding") is not None,
        "onboarding": profile.get("onboarding"),
        "streak": streak_view(profile),
        "showInCommunity": bool(profile.get("showInCommunity", True)),
        "limits": limits,
        "mcp": {"enabled": bool(profile.get("mcpTokenHash")), "last4": profile.get("mcpTokenLast4")},
    }


def append_capped(items: list[Any] | None, new: list[Any], keep: int) -> list[Any]:
    return [*(items or []), *new][-keep:]
