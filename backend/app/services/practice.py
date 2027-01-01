"""The daily practice session: an 8-step state machine plus the mixed quiz.

practice_sessions/{id}:
  userId, userDate ("{userId}_{YYYY-MM-DD}", for one equality query per day), articleId, articleTitle,
  date, startedAt, completedAt, voiceSessionId, steps {key: {status, score, data}}, quiz [questions
  with answers, server-side only]
"""

from __future__ import annotations

import random
import uuid
from typing import Any

from app.content.loader import ContentLibrary
from app.content.models import Article
from app.core import clock
from app.services import community, srs
from app.services.docstore import DocStore
from app.services.games import mcq_options
from app.services.profiles import advance_streak, append_capped, get_profile, update_profile
from app.services.stats import ItemAnswer, bump_daily

PRACTICE = "practice_sessions"
STEP_KEYS = ("vocab", "phrases", "read", "comprehension", "summary", "voice", "quiz", "game")
STEP_TITLES = {
    "vocab": "Key words",
    "phrases": "Useful phrases",
    "read": "Read",
    "comprehension": "Comprehension",
    "summary": "Summary",
    "voice": "Talk it through",
    "quiz": "Quiz",
    "game": "Game",
}
SKIPPABLE = ("voice", "game")
FINISHED = ("done", "skipped")
QUIZ_MAX = 8
QUIZ_REVIEW_MAX = 2
QUIZ_FIX_MAX = 2
COMPLETED_ARTICLES_KEEP = 500


class StepError(Exception):
    """A step posted out of order (HTTP 409)."""


def user_date(user_id: str, day: str) -> str:
    return f"{user_id}_{day}"


def new_session(article: Article, user_id: str) -> tuple[str, dict[str, Any]]:
    day = clock.today_ist()
    return uuid.uuid4().hex, {
        "userId": user_id,
        "userDate": user_date(user_id, day),
        "articleId": article.id,
        "articleTitle": article.title,
        "date": day,
        "startedAt": clock.now_iso(),
        "completedAt": None,
        "voiceSessionId": None,
        "steps": {k: {"status": "pending", "score": None, "data": {}} for k in STEP_KEYS},
    }


def current_key(doc: dict[str, Any]) -> str | None:
    steps = doc.get("steps") or {}
    for k in STEP_KEYS:
        if (steps.get(k) or {}).get("status") not in FINISHED:
            return k
    return None


def view(session_id: str, doc: dict[str, Any]) -> dict[str, Any]:
    cur = current_key(doc)
    steps = doc.get("steps") or {}
    out = []
    for k in STEP_KEYS:
        s = steps.get(k) or {}
        status = s.get("status", "pending")
        if k == cur:
            status = "active"
        out.append({"key": k, "title": STEP_TITLES[k], "status": status, "score": s.get("score")})
    return {
        "id": session_id,
        "articleId": doc.get("articleId"),
        "articleTitle": doc.get("articleTitle"),
        "date": doc.get("date"),
        "startedAt": doc.get("startedAt"),
        "completedAt": doc.get("completedAt"),
        "current": cur,
        "steps": out,
    }


async def today_sessions(docs: DocStore, user_id: str) -> list[tuple[str, dict[str, Any]]]:
    rows = await docs.where_eq(PRACTICE, "userDate", user_date(user_id, clock.today_ist()), limit=50)
    rows.sort(key=lambda r: str(r[1].get("startedAt", "")))
    return rows


async def get_session(docs: DocStore, session_id: str, user_id: str) -> dict[str, Any] | None:
    doc = await docs.get(PRACTICE, session_id)
    if doc is None or doc.get("userId") != user_id:
        return None
    return doc


def require_active(doc: dict[str, Any], key: str) -> None:
    if key not in STEP_KEYS:
        raise KeyError(key)
    cur = current_key(doc)
    if cur != key:
        raise StepError(f"Step '{key}' is not the current step ({cur or 'session complete'})")


def step_update(
    doc: dict[str, Any], key: str, status: str, score: int | None, data: dict[str, Any]
) -> dict[str, Any]:
    """Apply a step result to ``doc`` in place; returns the merge payload."""
    step = {"status": status, "score": score, "data": data}
    doc.setdefault("steps", {})[key] = step
    return {"steps": {key: step}}


async def finish_if_complete(
    docs: DocStore, session_id: str, doc: dict[str, Any], user_id: str, email: str = ""
) -> dict[str, Any]:
    """Set completedAt, update the streak and stats once every step is done or skipped."""
    if current_key(doc) is not None or doc.get("completedAt"):
        return {}
    doc["completedAt"] = clock.now_iso()
    await docs.set(PRACTICE, session_id, {"completedAt": doc["completedAt"]}, merge=True)
    profile = await get_profile(docs, user_id, email)
    streak, changed = advance_streak(profile)
    completed = profile.get("completedArticles") or []
    fields: dict[str, Any] = {"streak": streak}
    if doc.get("articleId") not in completed:
        fields["completedArticles"] = append_capped(
            completed, [doc.get("articleId")], COMPLETED_ARTICLES_KEEP
        )
    await update_profile(docs, user_id, fields)
    await bump_daily(docs, user_id, {"practiceDone": 1})
    if changed:
        await community.maybe_post_streak(docs, user_id, profile, streak["current"])
    return {"streak": streak}


async def record_voice(
    docs: DocStore, session_id: str, user_id: str, voice_session_id: str, data: dict[str, Any]
) -> bool:
    """Called by the WebSocket at session end. Marks the voice step done when it is the current step,
    otherwise just keeps the result for a later ``POST .../steps/voice``. Returns True when marked."""
    doc = await get_session(docs, session_id, user_id)
    if doc is None:
        return False
    payload: dict[str, Any] = {"voiceSessionId": voice_session_id}
    marked = current_key(doc) == "voice"
    status = "done" if marked else (doc.get("steps", {}).get("voice", {}).get("status") or "pending")
    payload.update(step_update(doc, "voice", status, None, {**data, "sessionId": voice_session_id}))
    await docs.set(PRACTICE, session_id, payload, merge=True)
    return marked


# ----------------------------------------------------------------------------- quiz


def _swap_variant(text: str, avoid: set[str]) -> str | None:
    """A deterministic wrong variant: swap two neighbouring words (middle first)."""
    words = text.split()
    if len(words) < 2:
        return None
    mid = (len(words) - 1) // 2
    order = [mid, *[i for i in range(len(words) - 1) if i != mid]]
    for i in order:
        w = list(words)
        w[i], w[i + 1] = w[i + 1], w[i]
        cand = " ".join(w)
        if cand.lower() not in avoid:
            return cand
    return None


def _q(
    qid: str, kind: str, prompt: str, options: list[str], answer: int, item_id: str, explanation: str
) -> dict[str, Any]:
    return {
        "id": qid,
        "kind": kind,
        "prompt": prompt,
        "options": options,
        "itemId": item_id,
        "answer": answer,
        "explanation": explanation,
    }


def build_quiz(
    content: ContentLibrary,
    article: Article,
    session_id: str,
    review_items: dict[str, srs.Card],
    corrections: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """6-8 MCQs: article vocab + phrases, up to 2 due SRS vocab cards, up to 2 "fix the sentence"."""
    rng = random.Random(session_id)
    fixes: list[dict[str, Any]] = []
    for c in corrections:
        if len(fixes) >= QUIZ_FIX_MAX:
            break
        original, corrected = str(c.get("original", "")).strip(), str(c.get("corrected", "")).strip()
        if not original or not corrected or original.lower() == corrected.lower():
            continue
        options = [corrected, original]
        variant = _swap_variant(corrected, {o.lower() for o in options})
        if variant:
            options.append(variant)
        rng.shuffle(options)
        key = srs.grammar_key(original, corrected)
        fixes.append(
            _q(
                "",
                "fix",
                "Which is the correct way to say it?",
                options,
                options.index(corrected),
                key,
                str(c.get("explanation", "")),
            )
        )

    article_vocab_ids = {v.id for v in article.vocab}
    reviews: list[dict[str, Any]] = []
    for card in srs.due_cards(review_items, 50, kind="vocab"):
        if len(reviews) >= QUIZ_REVIEW_MAX:
            break
        entry = content.vocab_entry(str(card.get("itemId", "")))
        if entry is None or entry.id in article_vocab_ids:
            continue
        options, answer = mcq_options(entry.definition, entry.distractors, rng)
        reviews.append(
            _q(
                "",
                "review",
                f"What does \u201c{entry.word}\u201d mean?",
                options,
                answer,
                card["key"],
                entry.example,
            )
        )

    room = QUIZ_MAX - len(fixes) - len(reviews)
    vocab_qs = []
    for v in article.vocab:
        options, answer = mcq_options(v.definition, v.distractors, rng)
        vocab_qs.append(
            _q("", "vocab", f"What does \u201c{v.word}\u201d mean?", options, answer, v.id, v.example)
        )
    other_meanings = [p.meaning for a in content.articles() if a.id != article.id for p in a.phrases]
    phrase_qs = []
    for p in article.phrases:
        pool = [x.meaning for x in article.phrases if x.id != p.id and x.meaning != p.meaning]
        extra = [m for m in other_meanings if m != p.meaning and m not in pool]
        rng.shuffle(extra)
        distractors = (pool + extra)[:3]
        options, answer = mcq_options(p.meaning, distractors, rng)
        phrase_qs.append(
            _q("", "phrase", f"What does \u201c{p.phrase}\u201d mean?", options, answer, p.id, p.example)
        )

    n_phrases = min(len(phrase_qs), 2, room)
    n_vocab = min(len(vocab_qs), room - n_phrases)
    n_phrases = min(len(phrase_qs), room - n_vocab)
    questions = vocab_qs[:n_vocab] + phrase_qs[:n_phrases] + reviews + fixes
    for i, q in enumerate(questions):
        q["id"] = f"q{i + 1}"
    return questions


def public_quiz(questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    keep = ("id", "kind", "prompt", "options", "itemId")
    return [{k: q[k] for k in keep} for q in questions]


def grade_quiz(
    questions: list[dict[str, Any]], answers: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], int, int]:
    given = {str(a.get("id")): a.get("answer") for a in answers}
    results = []
    correct = 0
    for q in questions:
        ok = given.get(q["id"]) == q["answer"]
        correct += ok
        results.append(
            {"id": q["id"], "correct": ok, "correctIndex": q["answer"], "explanation": q["explanation"]}
        )
    return results, correct, len(questions)


def quiz_srs_updates(
    content: ContentLibrary,
    article: Article,
    questions: list[dict[str, Any]],
    results: list[dict[str, Any]],
    items: dict[str, srs.Card],
) -> tuple[list[srs.Card], list[ItemAnswer]]:
    """Wrong answers enter (or restart) review; right answers on existing cards count as "good"."""
    by_id = {r["id"]: r["correct"] for r in results}
    phrases = {p.id: p for p in article.phrases}
    cards: list[srs.Card] = []
    stats: list[ItemAnswer] = []
    for q in questions:
        ok = by_id.get(q["id"], False)
        kind, item_id = q["kind"], q["itemId"]
        key: str | None = None
        base: srs.Card | None = None
        if kind == "vocab":
            key = f"vocab:{item_id}"
            entry = content.vocab_entry(item_id)
            base = srs.vocab_card(entry) if entry else None
            stats.append(ItemAnswer(item_id, "articleVocab", ok))
        elif kind == "phrase":
            key = f"phrase:{item_id}"
            p = phrases.get(item_id)
            base = srs.phrase_card(p.id, p.phrase, p.meaning, p.example) if p else None
            stats.append(ItemAnswer(item_id, "phrase", ok))
        elif kind in ("review", "fix"):
            key = item_id
        if key is None:
            continue
        card = items.get(key) or (base if not ok else None)
        if card is None:
            continue
        cards.append(srs.apply_grade(card, "good" if ok else "again"))
    return cards, stats
