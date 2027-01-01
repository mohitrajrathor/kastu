"""Onboarding assessment routes (always allowed; a retake overwrites the profile result)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.deps import Ctx, conflict, get_ctx, not_found, unprocessable
from app.core import clock
from app.services import onboarding as ob
from app.services.profiles import update_profile
from app.services.stats import ItemAnswer, bump_daily, record_items

router = APIRouter(prefix="/api/onboarding", tags=["onboarding"])

MIN_SUMMARY_WORDS = 10


class VocabAnswer(BaseModel):
    questionId: str
    choice: int | None = None
    elapsedMs: int = Field(0, ge=0)


class ReadingAnswer(BaseModel):
    readingMs: int = Field(ge=1)
    summary: str


class FinishRequest(BaseModel):
    skipSpeaking: bool = False


async def _attempt(ctx: Ctx, attempt_id: str) -> dict[str, Any]:
    doc = await ctx.svc.docs.get(ob.ATTEMPTS, attempt_id)
    if doc is None or doc.get("userId") != ctx.uid:
        raise not_found("Attempt not found")
    return doc


@router.post("/start")
async def start(ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    content = ctx.svc.content
    total = ob.total_questions(content)
    if total == 0:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="No vocabulary content loaded"
        )
    attempt_id, doc = ob.new_attempt(content, ctx.uid)
    await ctx.svc.docs.set(ob.ATTEMPTS, attempt_id, doc)
    return {"attemptId": attempt_id, "question": ob.public_question(doc["vocab"]["pending"], 0, total)}


@router.post("/{attempt_id}/vocab")
async def answer_vocab(attempt_id: str, body: VocabAnswer, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    doc = await _attempt(ctx, attempt_id)
    try:
        resp, vocab = ob.answer_vocab(
            ctx.svc.content, attempt_id, doc, body.questionId, body.choice, body.elapsedMs
        )
    except ob.AnswerError as e:
        raise conflict(str(e)) from e
    update: dict[str, Any] = {"vocab": vocab}
    if resp["next"] is None:
        reading = ob.pick_reading(ctx.svc.content, resp["vocabLevel"])
        if reading is not None:
            resp["reading"] = reading
            update["reading"] = {k: v for k, v in reading.items() if k != "body"}
    await ctx.svc.docs.set(ob.ATTEMPTS, attempt_id, update, merge=True)
    await record_items(ctx.svc.docs, [ItemAnswer(body.questionId, "word", resp["correct"], body.elapsedMs)])
    return resp


@router.post("/{attempt_id}/reading")
async def reading(attempt_id: str, body: ReadingAnswer, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    doc = await _attempt(ctx, attempt_id)
    info = doc.get("reading")
    if not info:
        raise conflict("Finish the vocabulary part first")
    summary = body.summary.strip()
    if len(summary.split()) < MIN_SUMMARY_WORDS:
        raise unprocessable(f"Write at least {MIN_SUMMARY_WORDS} words")
    article = ctx.svc.content.article(info["articleId"])
    title = article.title if article else info.get("title", "")
    text = article.body if article else ""
    fb = await ctx.svc.tutor.score_summary(title, text, summary)
    words_per_min = ob.wpm(int(info.get("wordCount", 0)), body.readingMs)
    writing = {
        "score": fb.score,
        "feedback": fb.feedback,
        "strengths": fb.strengths,
        "improvements": fb.improvements,
    }
    await ctx.svc.docs.set(
        ob.ATTEMPTS,
        attempt_id,
        {"reading": {"readingMs": body.readingMs, "wpm": words_per_min, "writing": writing}},
        merge=True,
    )
    await bump_daily(
        ctx.svc.docs,
        ctx.uid,
        {"wpmSum": words_per_min, "wpmCount": 1, "writingSum": fb.score, "writingCount": 1},
    )
    return {"wpm": words_per_min, "writing": writing}


@router.post("/{attempt_id}/finish")
async def finish(
    attempt_id: str, body: FinishRequest | None = None, ctx: Ctx = Depends(get_ctx)
) -> dict[str, Any]:
    doc = await _attempt(ctx, attempt_id)
    vocab = doc.get("vocab") or {}
    if not vocab.get("done"):
        raise conflict("Finish the vocabulary part first")
    skip = body.skipSpeaking if body else False
    vocab_lvl = ob.vocab_level(vocab.get("answers", []))
    reading = doc.get("reading") or {}
    reading_wpm = reading.get("wpm")
    writing = (reading.get("writing") or {}).get("score")
    speaking_doc = doc.get("speaking") or {}
    speaking = None if skip else speaking_doc.get("speakingScore")
    level = ob.final_level(vocab_lvl, writing, speaking)
    result = {
        "level": level,
        "vocabLevel": vocab_lvl,
        "readingWpm": reading_wpm,
        "writingScore": writing,
        "speakingScore": speaking,
        "summary": ob.result_summary(level, vocab_lvl, reading_wpm, writing, speaking),
    }
    await ctx.svc.docs.set(ob.ATTEMPTS, attempt_id, {"result": result}, merge=True)
    await ctx.profile()  # make sure the profile exists before the merge
    await update_profile(
        ctx.svc.docs,
        ctx.uid,
        {"level": level, "onboarding": {**result, "attemptId": attempt_id, "completedAt": clock.now_iso()}},
    )
    return result
