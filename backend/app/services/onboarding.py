"""Adaptive onboarding assessment: a vocab staircase, a reading + summary step, optional speaking.

onboarding_attempts/{attemptId}:
  userId, createdAt,
  vocab {asked [ids], answers [{id, difficulty, correct, ms}], current, pending {id, word, options,
         answer, difficulty}, done},
  reading {articleId, title, wordCount, readingMs, wpm, writing}, speaking {...} | null, result | null
"""

from __future__ import annotations

import random
import uuid
from typing import Any

from app.content.loader import ContentLibrary
from app.content.models import CEFR, DIFFICULTY_LABELS
from app.core import clock
from app.services.games import mcq_options

ATTEMPTS = "onboarding_attempts"
TOTAL_QUESTIONS = 10
START_DIFFICULTY = 2
TIME_LIMIT_SEC = 20
TIMEOUT_GRACE_MS = 2000
WEIGHTS = {"vocab": 0.4, "writing": 0.3, "speaking": 0.3}


def total_questions(content: ContentLibrary) -> int:
    return min(TOTAL_QUESTIONS, len(content.words()))


def next_difficulty(current: int, correct: bool) -> int:
    return min(5, current + 1) if correct else max(1, current - 1)


def vocab_level(answers: list[dict[str, Any]]) -> int:
    """Mean difficulty of the last 4 correctly answered questions, rounded; 1 if none."""
    right = [int(a["difficulty"]) for a in answers if a.get("correct")][-4:]
    if not right:
        return 1
    return int(round_half_up(sum(right) / len(right)))


def round_half_up(x: float) -> int:
    return int(x + 0.5)


def pick_question(
    content: ContentLibrary, difficulty: int, asked: list[str], rng: random.Random
) -> dict[str, Any] | None:
    unasked = [w for w in content.words() if w.id not in asked]
    if not unasked:
        return None
    best = min(abs(w.difficulty - difficulty) for w in unasked)
    pool = [w for w in unasked if abs(w.difficulty - difficulty) == best]
    w = rng.choice(pool)
    options, answer = mcq_options(w.definition, w.distractors, rng)
    return {"id": w.id, "word": w.word, "options": options, "answer": answer, "difficulty": w.difficulty}


def public_question(q: dict[str, Any], index: int, total: int) -> dict[str, Any]:
    return {
        "id": q["id"],
        "word": q["word"],
        "prompt": f"What does \u201c{q['word']}\u201d mean?",
        "options": q["options"],
        "difficulty": q["difficulty"],
        "index": index,  # 0-based
        "total": total,
        "timeLimitSec": TIME_LIMIT_SEC,
    }


def new_attempt(content: ContentLibrary, user_id: str) -> tuple[str, dict[str, Any]]:
    attempt_id = uuid.uuid4().hex
    rng = random.Random(f"{attempt_id}:0")
    q = pick_question(content, START_DIFFICULTY, [], rng)
    doc = {
        "userId": user_id,
        "createdAt": clock.now_iso(),
        "vocab": {
            "asked": [q["id"]] if q else [],
            "answers": [],
            "current": START_DIFFICULTY,
            "pending": q,
            "done": q is None,
        },
        "reading": None,
        "speaking": None,
        "result": None,
    }
    return attempt_id, doc


class AnswerError(Exception):
    pass


def answer_vocab(
    content: ContentLibrary,
    attempt_id: str,
    doc: dict[str, Any],
    question_id: str,
    choice: int | None,
    elapsed_ms: int,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Apply one answer. Returns (response, updated vocab state)."""
    vocab = dict(doc["vocab"])
    pending = vocab.get("pending")
    if vocab.get("done") or not pending:
        raise AnswerError("The vocabulary part is already finished")
    if pending["id"] != question_id:
        raise AnswerError("That is not the current question")
    timed_out = choice is None or elapsed_ms > TIME_LIMIT_SEC * 1000 + TIMEOUT_GRACE_MS
    correct = not timed_out and choice == pending["answer"]
    answers = [
        *vocab["answers"],
        {"id": pending["id"], "difficulty": pending["difficulty"], "correct": correct, "ms": elapsed_ms},
    ]
    current = next_difficulty(int(vocab["current"]), correct)
    total = total_questions(content)
    nxt = None
    if len(answers) < total:
        rng = random.Random(f"{attempt_id}:{len(answers)}")
        nxt = pick_question(content, current, vocab["asked"], rng)
    vocab.update(
        answers=answers,
        current=current,
        pending=nxt,
        asked=[*vocab["asked"], nxt["id"]] if nxt else vocab["asked"],
        done=nxt is None,
    )
    resp: dict[str, Any] = {
        "correct": correct,
        "correctIndex": pending["answer"],
        "next": public_question(nxt, len(answers), total) if nxt else None,
        "vocabLevel": vocab_level(answers),
    }
    return resp, vocab


def pick_reading(content: ContentLibrary, level: int) -> dict[str, Any] | None:
    articles = content.articles()
    if not articles:
        return None
    a = min(articles, key=lambda x: (abs(x.difficulty - level), x.word_count))
    return {"articleId": a.id, "title": a.title, "body": a.body, "wordCount": a.word_count}


MAX_WPM = 900  # faster than this is skimming, not reading


def wpm(word_count: int, reading_ms: int) -> int:
    return min(MAX_WPM, round(word_count / (max(1, reading_ms) / 60000)))


def score_to_level(score: float) -> float:
    return max(1.0, min(5.0, score / 20))


def final_level(vocab: int, writing: int | None, speaking: int | None) -> int:
    parts = [(WEIGHTS["vocab"], float(vocab))]
    if writing is not None:
        parts.append((WEIGHTS["writing"], score_to_level(writing)))
    if speaking is not None:
        parts.append((WEIGHTS["speaking"], score_to_level(speaking)))
    total_w = sum(w for w, _ in parts)
    level = round_half_up(sum(w * v for w, v in parts) / total_w)
    return max(1, min(5, level))


def result_summary(
    level: int, vocab: int, reading_wpm: int | None, writing: int | None, speaking: int | None
) -> str:
    parts = [f"You're at level {level}, {DIFFICULTY_LABELS[level]} (about {CEFR[level]})."]
    parts.append(f"Your vocabulary sits around level {vocab}.")
    if reading_wpm is not None:
        parts.append(f"You read at about {reading_wpm} words a minute.")
    if writing is not None:
        parts.append(f"Your summary scored {writing} out of 100.")
    if speaking is not None:
        parts.append(f"Speaking scored {speaking} out of 100.")
    return " ".join(parts)
