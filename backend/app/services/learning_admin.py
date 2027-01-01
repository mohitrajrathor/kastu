"""Admin learning analytics, difficulty recalibration and plan management.

Only single-field equality queries: profiles and item_stats carry a constant ``listed: true``;
practice sessions and game rounds are read one day at a time via their ``date`` field.
"""

from __future__ import annotations

from typing import Any

from app.core import clock
from app.services.container import Services
from app.services.games import ROUNDS
from app.services.practice import PRACTICE, STEP_KEYS
from app.services.profiles import PROFILES, default_profile, is_pro, normalize
from app.services.stats import ITEMS

OVERRIDES = "content_overrides"
SCAN_LIMIT = 10_000


def suggest_difficulty(tag: int, accuracy: float) -> int:
    if accuracy >= 0.9:
        s = tag - 1
    elif accuracy >= 0.75:
        s = tag
    elif accuracy >= 0.5:
        s = tag + 1
    else:
        s = tag + 2
    return max(1, min(5, s))


async def _profiles(svc: Services) -> list[tuple[str, dict[str, Any]]]:
    return await svc.docs.where_eq(PROFILES, "listed", True, limit=SCAN_LIMIT)


async def learning_overview(svc: Services) -> dict[str, Any]:
    profiles = await _profiles(svc)
    by_plan = {"free": 0, "pro": 0}
    onboarded = 0
    for _, p in profiles:
        by_plan["pro" if is_pro(p) else "free"] += 1
        onboarded += p.get("level") is not None
    started = completed = rounds = 0
    step_done = dict.fromkeys(STEP_KEYS, 0)
    for day in clock.last_days(7):
        for _, s in await svc.docs.where_eq(PRACTICE, "date", day, limit=SCAN_LIMIT):
            started += 1
            completed += bool(s.get("completedAt"))
            for k, step in (s.get("steps") or {}).items():
                if k in step_done and (step or {}).get("status") == "done":
                    step_done[k] += 1
        rounds += len(await svc.docs.where_eq(ROUNDS, "date", day, limit=SCAN_LIMIT))
    total = await svc.repo.count_users()
    # users who never opened the app have no profile yet: they're on the free plan
    by_plan["free"] += max(0, total - len(profiles))
    return {
        "users": {"total": total, "byPlan": by_plan, "onboarded": onboarded},
        "practice": {"started7d": started, "completed7d": completed, "stepDone": step_done},
        "games": {"rounds7d": rounds},
        "content": svc.content.counts(),
    }


async def difficulty_table(svc: Services, min_attempts: int) -> list[dict[str, Any]]:
    rows = await svc.docs.where_eq(ITEMS, "listed", True, limit=SCAN_LIMIT)
    out: list[dict[str, Any]] = []
    for item_id, st in rows:
        info = svc.content.items.get(item_id)
        attempts = int(st.get("attempts", 0) or 0)
        if info is None or attempts < min_attempts or attempts == 0:
            continue
        accuracy = int(st.get("correct", 0) or 0) / attempts
        out.append(
            {
                "itemId": item_id,
                "kind": info.kind,
                "title": info.title,
                "tag": info.difficulty,
                "attempts": attempts,
                "accuracy": round(accuracy, 3),
                "avgMs": round(float(st.get("msTotal", 0) or 0) / attempts),
                "suggested": suggest_difficulty(info.difficulty, accuracy),
                "override": svc.content.overrides.get(item_id),
            }
        )
    out.sort(key=lambda r: (-abs(r["suggested"] - r["tag"]), -r["attempts"], r["itemId"]))
    return out


async def set_override(
    svc: Services, item_id: str, difficulty: int | None, admin_email: str
) -> dict[str, Any]:
    doc = {
        "difficulty": difficulty,
        "updatedBy": admin_email,
        "updatedAt": clock.now_iso(),
        "active": difficulty is not None,
    }
    await svc.docs.set(OVERRIDES, item_id, doc)
    svc.content.set_override(item_id, difficulty)
    return {"itemId": item_id, **doc}


async def search_users(svc: Services, query: str, limit: int = 50) -> list[dict[str, Any]]:
    q = query.strip().lower()
    matches = []
    for uid, p in await _profiles(svc):
        hay = f"{uid} {p.get('email', '')} {p.get('displayName', '')}".lower()
        if not q or q in hay:
            matches.append((uid, p))
    if q and "@" in q and not matches:  # a registered user who hasn't opened the app yet
        u = await svc.repo.get_user_by_email(q)
        if u is not None:
            matches.append((u.userId, normalize(None, u.email)))
    matches.sort(key=lambda m: str(m[1].get("createdAt", "")), reverse=True)
    out = []
    for uid, p in matches[:limit]:
        user = await svc.repo.get_user(uid)
        out.append(
            {
                "userId": uid,
                "email": user.email if user else p.get("email", ""),
                "displayName": p.get("displayName", ""),
                "plan": p.get("plan", "free"),
                "proUntil": p.get("proUntil"),
                "level": p.get("level"),
                "role": user.role if user else "user",
                "lastLoginAt": user.lastLoginAt if user else None,
            }
        )
    return out


async def set_plan(svc: Services, user_id: str, plan: str, pro_until: str | None) -> dict[str, Any] | None:
    user = await svc.repo.get_user(user_id)
    if user is None:
        return None
    existing = await svc.docs.get(PROFILES, user_id)
    fields: dict[str, Any] = {"plan": plan, "proUntil": pro_until if plan == "pro" else None}
    if existing is None or not existing.get("createdAt"):
        fields = {**default_profile(user.email), **(existing or {}), **fields}
    await svc.docs.set(PROFILES, user_id, fields, merge=True)
    return {"userId": user_id, "plan": plan, "proUntil": fields["proUntil"]}
