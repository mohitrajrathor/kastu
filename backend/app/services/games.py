"""Word Sprint and Phrase Match: rounds, server-side scoring and leaderboards.

game_rounds/{roundId}: userId, game, date, createdAt, createdTs, submitted, questions (answers kept
server-side; the client never sees them).

leaderboards/{game}_{periodKey}: game, period, entries {userId: {displayName, score, at, visible}}.
Period keys: ``2027-01-01`` (day), ``2027-W01`` (week), ``all``. Each user keeps their best score;
the top 100 are kept. ``visible`` mirrors the user's showInCommunity and is refreshed when it changes.
"""

from __future__ import annotations

import random
import time
import uuid
from datetime import date
from typing import Any

from app.content.loader import ContentLibrary
from app.core import clock
from app.services.docstore import DocStore

GAMES = ("word-sprint", "phrase-match")
PERIODS = ("day", "week", "all")
ROUNDS = "game_rounds"
BOARDS = "leaderboards"
ROUND_TTL_S = 120.0
BOARD_KEEP = 100
SPRINT_QUESTIONS = 20
SPRINT_SECONDS = 60
MATCH_PAIRS = 6
MATCH_SECONDS = 90


class RoundGone(Exception):
    """Already submitted or expired (HTTP 410)."""


def period_key(period: str, day: str | None = None) -> str:
    d = day or clock.today_ist()
    if period == "day":
        return d
    if period == "week":
        return clock.week_key(date.fromisoformat(d))
    return "all"


def board_id(game: str, key: str) -> str:
    return f"{game}_{key}"


def mcq_options(correct: str, distractors: list[str], rng: random.Random) -> tuple[list[str], int]:
    options = [correct, *distractors[:3]]
    rng.shuffle(options)
    return options, options.index(correct)


# ----------------------------------------------------------------------------- rounds


def pick_sprint_words(
    content: ContentLibrary, level: int, rng: random.Random, n: int = SPRINT_QUESTIONS
) -> list[Any]:
    words = content.words()
    near = [w for w in words if abs(w.difficulty - level) <= 1]
    rng.shuffle(near)
    if len(near) < n:
        rest = sorted(
            (w for w in words if abs(w.difficulty - level) > 1), key=lambda w: abs(w.difficulty - level)
        )
        near += rest[: n - len(near)]
    return near[:n]


async def new_word_sprint(
    docs: DocStore, content: ContentLibrary, user_id: str, level: int
) -> dict[str, Any]:
    round_id = uuid.uuid4().hex
    rng = random.Random(round_id)
    questions = []
    for w in pick_sprint_words(content, level, rng):
        options, answer = mcq_options(w.definition, w.distractors, rng)
        questions.append({"id": w.id, "word": w.word, "options": options, "answer": answer})
    await _save_round(docs, round_id, user_id, "word-sprint", {"questions": questions})
    return {
        "roundId": round_id,
        "durationSec": SPRINT_SECONDS,
        "questions": [{"id": q["id"], "word": q["word"], "options": q["options"]} for q in questions],
    }


async def new_phrase_match(docs: DocStore, content: ContentLibrary, user_id: str) -> dict[str, Any]:
    round_id = uuid.uuid4().hex
    rng = random.Random(round_id)
    seen_uses: set[str] = set()
    pool = []
    for lesson in content.lessons():
        for kp in lesson.keyPhrases:
            key = kp.use.strip().lower()
            if key and key not in seen_uses:
                seen_uses.add(key)
                pool.append(kp)
    rng.shuffle(pool)
    chosen = pool[:MATCH_PAIRS]
    situations = [{"id": f"s{i + 1}", "text": kp.use} for i, kp in enumerate(chosen)]
    order = list(range(len(chosen)))
    rng.shuffle(order)
    phrases = [{"id": f"p{j + 1}", "text": chosen[i].phrase} for j, i in enumerate(order)]
    pairs = {f"s{i + 1}": f"p{order.index(i) + 1}" for i in range(len(chosen))}
    items = {f"s{i + 1}": kp.id for i, kp in enumerate(chosen)}
    await _save_round(docs, round_id, user_id, "phrase-match", {"pairs": pairs, "items": items})
    return {"roundId": round_id, "durationSec": MATCH_SECONDS, "situations": situations, "phrases": phrases}


async def _save_round(docs: DocStore, round_id: str, user_id: str, game: str, data: dict[str, Any]) -> None:
    await docs.set(
        ROUNDS,
        round_id,
        {
            "userId": user_id,
            "game": game,
            "date": clock.today_ist(),
            "createdAt": clock.now_iso(),
            "createdTs": time.time(),
            "submitted": False,
            **data,
        },
    )


async def claim_round(docs: DocStore, round_id: str, user_id: str, game: str) -> dict[str, Any] | None:
    """The round doc, marked submitted. None = not found; RoundGone = used or expired."""
    doc = await docs.get(ROUNDS, round_id)
    if doc is None or doc.get("userId") != user_id or doc.get("game") != game:
        return None
    if doc.get("submitted") or time.time() - float(doc.get("createdTs", 0)) > ROUND_TTL_S:
        raise RoundGone
    await docs.set(ROUNDS, round_id, {"submitted": True, "submittedAt": clock.now_iso()}, merge=True)
    return doc


# ----------------------------------------------------------------------------- scoring


def score_word_sprint(
    questions: list[dict[str, Any]], answers: list[dict[str, Any]]
) -> tuple[int, int, int, list[tuple[str, bool, int]]]:
    """10 per correct + round(max(0, 5 - ms/1000)) speed bonus per correct.
    Returns (score, correct, total, [(wordId, correct, ms)])."""
    by_id = {q["id"]: q for q in questions}
    seen: set[str] = set()
    score = correct = 0
    results: list[tuple[str, bool, int]] = []
    for a in answers:
        qid = str(a.get("id", ""))
        q = by_id.get(qid)
        if q is None or qid in seen:
            continue
        seen.add(qid)
        ms = max(0, int(a.get("ms") or 0))
        ok = a.get("choice") is not None and a.get("choice") == q["answer"]
        if ok:
            correct += 1
            score += 10 + round(max(0.0, 5 - ms / 1000))
        results.append((qid, ok, ms))
    return score, correct, len(questions), results


def score_phrase_match(
    pairs: dict[str, str], matches: dict[str, str], ms: int
) -> tuple[int, int, int, list[str]]:
    """15 per correct + a time bonus of max(0, 30 - seconds), scaled by the share of correct pairs
    (so an instant empty submit scores 0). Returns (score, correct, total, correct situation ids)."""
    right = [sid for sid, pid in pairs.items() if matches.get(sid) == pid]
    total = len(pairs)
    bonus = max(0.0, 30 - max(0, ms) / 1000) * (len(right) / total if total else 0)
    return 15 * len(right) + round(bonus), len(right), total, right


# ----------------------------------------------------------------------------- leaderboards


def ranked(entries: dict[str, dict[str, Any]], me: str | None = None) -> list[tuple[str, dict[str, Any]]]:
    """Visible entries (plus ``me``), best first; ties go to whoever got there first."""
    rows = [(uid, e) for uid, e in entries.items() if e.get("visible", True) or uid == me]
    rows.sort(key=lambda r: (-int(r[1].get("score", 0)), str(r[1].get("at", ""))))
    return rows


def rank_of(entries: dict[str, dict[str, Any]], user_id: str) -> int | None:
    for i, (uid, _) in enumerate(ranked(entries, user_id)):
        if uid == user_id:
            return i + 1
    return None


def _trim(entries: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    rows = sorted(entries.items(), key=lambda r: (-int(r[1].get("score", 0)), str(r[1].get("at", ""))))
    return dict(rows[:BOARD_KEEP])


async def post_score(
    docs: DocStore, game: str, user_id: str, display_name: str, visible: bool, score: int
) -> dict[str, dict[str, dict[str, Any]]]:
    """Keep the user's best on the day, week and all-time boards. Returns entries per period.

    Only the user's own entry is written (a merge), so players submitting at the same time
    don't overwrite each other. Boards are pruned back to BOARD_KEEP once they reach twice that.
    """
    out: dict[str, dict[str, dict[str, Any]]] = {}
    at = clock.now_iso()
    for period in PERIODS:
        bid = board_id(game, period_key(period))
        doc = await docs.get(BOARDS, bid) or {}
        entries: dict[str, dict[str, Any]] = dict(doc.get("entries") or {})
        cur = entries.get(user_id)
        if cur is None or score > int(cur.get("score", 0)):
            entry = {"displayName": display_name, "score": score, "at": at, "visible": visible}
            update = {"game": game, "period": period_key(period), "entries": {user_id: entry}}
            await docs.set(BOARDS, bid, update, merge=True)
            entries[user_id] = entry
            if len(entries) >= 2 * BOARD_KEEP:
                entries = _trim(entries)
                await docs.set(BOARDS, bid, {"game": game, "period": period_key(period), "entries": entries})
        out[period] = _trim(entries)
    return out


async def get_board(docs: DocStore, game: str, period: str) -> dict[str, dict[str, Any]]:
    doc = await docs.get(BOARDS, board_id(game, period_key(period))) or {}
    return dict(doc.get("entries") or {})


def board_view(entries: dict[str, dict[str, Any]], period: str, me: str, top: int = 50) -> dict[str, Any]:
    rows = ranked(entries, me)
    visible_rows = [(i + 1, uid, e) for i, (uid, e) in enumerate(rows)]
    you = next(({"rank": r, "score": int(e["score"])} for r, uid, e in visible_rows if uid == me), None)
    return {
        "period": period,
        "periodKey": period_key(period),
        "entries": [
            {
                "rank": r,
                "displayName": e.get("displayName", ""),
                "score": int(e.get("score", 0)),
                "isYou": uid == me,
            }
            for r, uid, e in visible_rows[:top]
        ],
        "you": you,
    }


async def refresh_leaderboard_identity(docs: DocStore, user_id: str, profile: dict[str, Any]) -> None:
    """After a displayName / showInCommunity change, update this user's rows on the current boards."""
    name = profile.get("displayName", "")
    visible = bool(profile.get("showInCommunity", True))
    for game in GAMES:
        for period in PERIODS:
            bid = board_id(game, period_key(period))
            doc = await docs.get(BOARDS, bid)
            entries = (doc or {}).get("entries") or {}
            if user_id in entries:
                await docs.set(
                    BOARDS, bid, {"entries": {user_id: {"displayName": name, "visible": visible}}}, merge=True
                )
