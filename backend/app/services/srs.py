"""Spaced repetition (SM-2). One document per user: review/{userId} = {items: {itemKey: card}}.

Item keys: ``vocab:{wordId}``, ``phrase:{phraseId}``, ``grammar:{sha1(original|corrected)[:12]}``.
"""

from __future__ import annotations

import hashlib
from datetime import date, timedelta
from typing import Any

from app.content.loader import VocabEntry
from app.core import clock
from app.services.docstore import DocStore

REVIEW = "review"
GRADES = {"again": 1, "hard": 3, "good": 4, "easy": 5}
START_EASE = 2.5
MIN_EASE = 1.3
MASTERED_DAYS = 21

Card = dict[str, Any]


def grammar_key(original: str, corrected: str) -> str:
    return "grammar:" + hashlib.sha1(f"{original}|{corrected}".encode()).hexdigest()[:12]


def new_card(
    key: str, kind: str, front: str, back: str, hint: str, item_id: str, today: str | None = None
) -> Card:
    day = today or clock.today_ist()
    return {
        "key": key,
        "kind": kind,
        "front": front,
        "back": back,
        "hint": hint,
        "itemId": item_id,
        "ease": START_EASE,
        "interval": 0,
        "reps": 0,
        "due": day,
        "lapses": 0,
        "addedAt": clock.now_iso(),
    }


def vocab_card(entry: VocabEntry) -> Card:
    return new_card(f"vocab:{entry.id}", "vocab", entry.word, entry.definition, entry.example, entry.id)


def phrase_card(phrase_id: str, phrase: str, meaning: str, example: str) -> Card:
    return new_card(f"phrase:{phrase_id}", "phrase", phrase, meaning, example, phrase_id)


def grammar_card(original: str, corrected: str, explanation: str, error_type: str) -> Card:
    key = grammar_key(original, corrected)
    back = f"{corrected} \u2014 {explanation}" if explanation else corrected
    return new_card(key, "grammar", original, back, error_type, key.split(":", 1)[1])


def apply_grade(card: Card, grade: str, today: str | None = None) -> Card:
    """SM-2 with q = again 1 / hard 3 / good 4 / easy 5. "again" resets reps and is due today."""
    q = GRADES[grade]
    day = date.fromisoformat(today or clock.today_ist())
    c = dict(card)
    ease = float(c.get("ease", START_EASE))
    ease = max(MIN_EASE, ease + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
    if q < 3:
        c["reps"] = 0
        c["interval"] = 0
        c["lapses"] = int(c.get("lapses", 0)) + 1
    else:
        reps = int(c.get("reps", 0)) + 1
        if reps == 1:
            interval = 1
        elif reps == 2:
            interval = 6
        else:
            interval = max(1, round(int(c.get("interval", 0)) * ease))
        c["reps"] = reps
        c["interval"] = interval
    c["ease"] = round(ease, 3)
    c["due"] = (day + timedelta(days=int(c["interval"]))).isoformat()
    c["lastReviewedAt"] = clock.now_iso()
    return c


def is_due(card: Card, today: str) -> bool:
    return str(card.get("due", "")) <= today


def stats(items: dict[str, Card], today: str | None = None) -> dict[str, int]:
    day = today or clock.today_ist()
    mastered = sum(1 for c in items.values() if int(c.get("interval", 0)) >= MASTERED_DAYS)
    return {
        "due": sum(1 for c in items.values() if is_due(c, day)),
        "learning": len(items) - mastered,
        "mastered": mastered,
        "total": len(items),
    }


def due_cards(
    items: dict[str, Card], limit: int, today: str | None = None, kind: str | None = None
) -> list[Card]:
    day = today or clock.today_ist()
    cards = [c for c in items.values() if is_due(c, day) and (kind is None or c.get("kind") == kind)]
    cards.sort(key=lambda c: (str(c.get("due", "")), str(c.get("addedAt", ""))))
    return cards[:limit]


async def load(docs: DocStore, user_id: str) -> dict[str, Card]:
    doc = await docs.get(REVIEW, user_id) or {}
    items = doc.get("items") or {}
    return dict(items) if isinstance(items, dict) else {}


async def add_cards(
    docs: DocStore, user_id: str, cards: list[Card], items: dict[str, Card] | None = None
) -> int:
    """Add cards whose key is new (existing progress is kept). One read (unless given) + one merged write."""
    current = items if items is not None else await load(docs, user_id)
    fresh = {c["key"]: c for c in cards if c["key"] not in current}
    if fresh:
        await docs.set(REVIEW, user_id, {"items": fresh}, merge=True)
        current.update(fresh)
    return len(fresh)


async def save_cards(docs: DocStore, user_id: str, cards: list[Card]) -> None:
    if cards:
        await docs.set(REVIEW, user_id, {"items": {c["key"]: c for c in cards}}, merge=True)
