"""Daily practice session routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel, Field, ValidationError

from app.api.deps import Ctx, conflict, get_ctx, not_found, unprocessable
from app.content.models import Article
from app.services import onboarding as ob
from app.services import practice as pr
from app.services import srs
from app.services.practice import PRACTICE, StepError
from app.services.stats import ItemAnswer, bump_daily, record_items

router = APIRouter(prefix="/api/practice", tags=["practice"])

MIN_SUMMARY_WORDS = 10


class StartRequest(BaseModel):
    articleId: str


class VocabStep(BaseModel):
    learning: list[str] = []
    known: list[str] = []


class ReadStep(BaseModel):
    readingMs: int = Field(ge=1)


class ComprehensionStep(BaseModel):
    answers: list[int | None] = []


class SummaryStep(BaseModel):
    text: str


class VoiceStep(BaseModel):
    voiceSessionId: str


class QuizAnswer(BaseModel):
    id: str
    answer: int | None = None


class QuizStep(BaseModel):
    answers: list[QuizAnswer] = []


class GameStep(BaseModel):
    score: int | None = None


async def _load(ctx: Ctx, session_id: str) -> tuple[dict[str, Any], Article]:
    doc = await pr.get_session(ctx.svc.docs, session_id, ctx.uid)
    if doc is None:
        raise not_found("Practice session not found")
    article = ctx.svc.content.article(str(doc.get("articleId")))
    if article is None:
        raise not_found("The article for this session no longer exists")
    return doc, article


@router.post("")
async def start(body: StartRequest, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    article = ctx.svc.content.article(body.articleId)
    if article is None:
        raise not_found("Article not found")
    for sid, doc in reversed(await pr.today_sessions(ctx.svc.docs, ctx.uid)):
        if doc.get("articleId") == article.id and not doc.get("completedAt"):
            return pr.view(sid, doc)
    sid, doc = pr.new_session(article, ctx.uid)
    await ctx.svc.docs.set(PRACTICE, sid, doc)
    return pr.view(sid, doc)


@router.get("/today")
async def today(ctx: Ctx = Depends(get_ctx)) -> dict[str, Any] | None:
    rows = await pr.today_sessions(ctx.svc.docs, ctx.uid)
    if not rows:
        return None
    sid, doc = rows[-1]
    return pr.view(sid, doc)


@router.get("/{session_id}")
async def get_practice(session_id: str, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    doc, _ = await _load(ctx, session_id)
    return pr.view(session_id, doc)


async def _corrections(doc: dict[str, Any]) -> list[dict[str, Any]]:
    data = ((doc.get("steps") or {}).get("voice") or {}).get("data") or {}
    corr = data.get("corrections") or []
    return [c for c in corr if isinstance(c, dict)]


async def _quiz(ctx: Ctx, session_id: str, doc: dict[str, Any], article: Article) -> list[dict[str, Any]]:
    questions = doc.get("quiz")
    if isinstance(questions, list) and questions:
        return questions
    items = await srs.load(ctx.svc.docs, ctx.uid)
    questions = pr.build_quiz(ctx.svc.content, article, session_id, items, await _corrections(doc))
    doc["quiz"] = questions
    await ctx.svc.docs.set(PRACTICE, session_id, {"quiz": questions}, merge=True)
    return questions


@router.get("/{session_id}/quiz")
async def get_quiz(session_id: str, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    doc, article = await _load(ctx, session_id)
    return {"questions": pr.public_quiz(await _quiz(ctx, session_id, doc, article))}


def _check_active(doc: dict[str, Any], key: str) -> None:
    try:
        pr.require_active(doc, key)
    except KeyError as e:
        raise not_found(f"Unknown step '{key}'") from e
    except StepError as e:
        raise conflict(str(e)) from e


async def _commit(
    ctx: Ctx,
    session_id: str,
    doc: dict[str, Any],
    key: str,
    status: str,
    score: int | None,
    data: dict[str, Any],
    result: dict[str, Any],
) -> dict[str, Any]:
    await ctx.svc.docs.set(PRACTICE, session_id, pr.step_update(doc, key, status, score, data), merge=True)
    await pr.finish_if_complete(ctx.svc.docs, session_id, doc, ctx.uid, ctx.user.email)
    return {"session": pr.view(session_id, doc), "result": result}


@router.post("/{session_id}/steps/{key}/skip")
async def skip_step(session_id: str, key: str, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    doc, _ = await _load(ctx, session_id)
    if key not in pr.SKIPPABLE:
        raise conflict(f"Step '{key}' can't be skipped")
    _check_active(doc, key)
    return await _commit(ctx, session_id, doc, key, "skipped", None, {}, {})


@router.post("/{session_id}/steps/{key}")
async def post_step(
    session_id: str, key: str, body: dict[str, Any] = Body(default_factory=dict), ctx: Ctx = Depends(get_ctx)
) -> dict[str, Any]:
    doc, article = await _load(ctx, session_id)
    docs = ctx.svc.docs

    if key == "voice":  # idempotent when the WebSocket already marked it
        req_v = _parse(VoiceStep, body)
        step = (doc.get("steps") or {}).get("voice") or {}
        data = step.get("data") or {}
        if data.get("sessionId") != req_v.voiceSessionId:
            raise not_found("Voice session not found for this practice")
        result = {k: data.get(k) for k in ("turns", "wordsSpoken", "vocabUsed")}
        if step.get("status") == "done":
            return {"session": pr.view(session_id, doc), "result": result}
        _check_active(doc, key)
        return await _commit(ctx, session_id, doc, key, "done", None, data, result)

    _check_active(doc, key)

    if key == "vocab":
        req = _parse(VocabStep, body)
        ids = {v.id for v in article.vocab}
        cards = [
            srs.vocab_card(e)
            for wid in req.learning
            if wid in ids and (e := ctx.svc.content.vocab_entry(wid))
        ]
        added = await srs.add_cards(docs, ctx.uid, cards)
        data = {
            "learning": [w for w in req.learning if w in ids],
            "known": [w for w in req.known if w in ids],
        }
        return await _commit(ctx, session_id, doc, key, "done", None, data, {"added": added})

    if key == "phrases":
        return await _commit(ctx, session_id, doc, key, "done", None, {}, {})

    if key == "read":
        req_r = _parse(ReadStep, body)
        wpm = ob.wpm(article.word_count, req_r.readingMs)
        await bump_daily(docs, ctx.uid, {"articlesRead": 1, "wpmSum": wpm, "wpmCount": 1})
        return await _commit(
            ctx, session_id, doc, key, "done", None, {"readingMs": req_r.readingMs, "wpm": wpm}, {"wpm": wpm}
        )

    if key == "comprehension":
        req_c = _parse(ComprehensionStep, body)
        results: list[dict[str, Any]] = []
        answers: list[ItemAnswer] = []
        for i, q in enumerate(article.comprehension):
            given = req_c.answers[i] if i < len(req_c.answers) else None
            ok = given == q.answer
            results.append(
                {"id": q.id, "correct": ok, "correctIndex": q.answer, "explanation": q.explanation}
            )
            answers.append(ItemAnswer(q.id, "comprehension", ok))
        correct, total = sum(a.correct for a in answers), len(answers)
        score = round(100 * correct / total) if total else 0
        await record_items(docs, answers)
        result = {"score": score, "correct": correct, "total": total, "results": results}
        return await _commit(ctx, session_id, doc, key, "done", score, {"answers": req_c.answers}, result)

    if key == "summary":
        req_s = _parse(SummaryStep, body)
        text = req_s.text.strip()
        if len(text.split()) < MIN_SUMMARY_WORDS:
            raise unprocessable(f"Write at least {MIN_SUMMARY_WORDS} words")
        fb = await ctx.svc.tutor.score_summary(article.title, article.body, text)
        await bump_daily(docs, ctx.uid, {"writingSum": fb.score, "writingCount": 1})
        result = fb.model_dump()
        return await _commit(ctx, session_id, doc, key, "done", fb.score, {"text": text, **result}, result)

    if key == "quiz":
        req_q = _parse(QuizStep, body)
        questions = await _quiz(ctx, session_id, doc, article)
        results, correct, total = pr.grade_quiz(questions, [a.model_dump() for a in req_q.answers])
        score = round(100 * correct / total) if total else 0
        items = await srs.load(docs, ctx.uid)
        cards, item_answers = pr.quiz_srs_updates(ctx.svc.content, article, questions, results, items)
        await srs.save_cards(docs, ctx.uid, cards)
        await record_items(docs, item_answers)
        await bump_daily(docs, ctx.uid, {"quizCorrect": correct, "quizTotal": total})
        result = {"score": score, "correct": correct, "total": total, "results": results}
        return await _commit(
            ctx, session_id, doc, key, "done", score, {"correct": correct, "total": total}, result
        )

    if key == "game":
        req_g = _parse(GameStep, body)
        return await _commit(ctx, session_id, doc, key, "done", req_g.score, {}, {"score": req_g.score})

    raise not_found(f"Unknown step '{key}'")


def _parse[M: BaseModel](model: type[M], body: dict[str, Any]) -> M:
    try:
        return model.model_validate(body)
    except ValidationError as e:
        raise unprocessable(e.errors()[0]["msg"]) from e
