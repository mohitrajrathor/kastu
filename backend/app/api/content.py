"""Content routes: feed, articles, lessons (+ exercise checking) and scenarios."""

from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from app.api.deps import Ctx, get_ctx, not_found, unprocessable
from app.content.models import Article
from app.services.profiles import is_pro, voice_limits
from app.services.stats import ItemAnswer, record_items

router = APIRouter(prefix="/api", tags=["content"])

DEFAULT_LEVEL = 2


def user_level(profile: dict[str, Any]) -> int:
    level = profile.get("level")
    return int(level) if isinstance(level, int) and 1 <= level <= 5 else DEFAULT_LEVEL


def article_card(a: Article, level: int, completed: set[str]) -> dict[str, Any]:
    return {
        "id": a.id,
        "title": a.title,
        "topic": a.topic,
        "difficulty": a.difficulty,
        "readingMinutes": a.readingMinutes,
        "summary": a.summary,
        "tags": a.tags,
        "recommended": abs(a.difficulty - level) <= 1,
        "completed": a.id in completed,
    }


def rank_articles(articles: list[Article], level: int, completed: set[str]) -> list[Article]:
    return sorted(articles, key=lambda a: (abs(a.difficulty - level), a.id in completed))


@router.get("/feed")
async def feed(
    topic: str | None = Query(None), limit: int = Query(50, ge=1, le=200), ctx: Ctx = Depends(get_ctx)
) -> list[dict[str, Any]]:
    profile = await ctx.profile()
    level = user_level(profile)
    completed = set(profile.get("completedArticles") or [])
    articles = [a for a in ctx.svc.content.articles() if not topic or a.topic == topic]
    return [article_card(a, level, completed) for a in rank_articles(articles, level, completed)[:limit]]


@router.get("/articles/{article_id}")
async def get_article(article_id: str, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    a = ctx.svc.content.article(article_id)
    if a is None:
        raise not_found("Article not found")
    return a.model_dump()


@router.get("/lessons")
async def list_lessons(ctx: Ctx = Depends(get_ctx)) -> list[dict[str, Any]]:
    return [
        {
            "id": x.id,
            "title": x.title,
            "function": x.function,
            "difficulty": x.difficulty,
            "summary": x.summary,
            "tags": x.tags,
        }
        for x in ctx.svc.content.lessons()
    ]


@router.get("/lessons/{lesson_id}")
async def get_lesson(lesson_id: str, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    x = ctx.svc.content.lesson(lesson_id)
    if x is None:
        raise not_found("Lesson not found")
    return x.model_dump()


class ExerciseAnswer(BaseModel):
    answer: int | str | None = None
    elapsedMs: int = 0


def normalize_text(text: str) -> str:
    return " ".join(re.sub(r"[^\w\s'-]", " ", text.lower()).split())


@router.post("/lessons/{lesson_id}/exercises/{exercise_id}")
async def check_exercise(
    lesson_id: str, exercise_id: str, body: ExerciseAnswer, ctx: Ctx = Depends(get_ctx)
) -> dict[str, Any]:
    lesson = ctx.svc.content.lesson(lesson_id)
    ex = next((e for e in lesson.exercises if e.id == exercise_id), None) if lesson else None
    if ex is None:
        raise not_found("Exercise not found")
    if ex.type == "mcq":
        if not isinstance(body.answer, int):
            raise unprocessable("answer must be an option index")
        correct = body.answer == ex.answer
    else:
        if not isinstance(body.answer, str):
            raise unprocessable("answer must be text")
        given = normalize_text(body.answer)
        correct = given in {normalize_text(a) for a in [ex.answer, *ex.accept]}
    await record_items(ctx.svc.docs, [ItemAnswer(ex.id, "exercise", correct, body.elapsedMs)])
    return {"correct": correct, "explanation": ex.explanation}


@router.get("/scenarios")
async def list_scenarios(ctx: Ctx = Depends(get_ctx)) -> list[dict[str, Any]]:
    profile = await ctx.profile()
    locked = False
    if not is_pro(profile, ctx.user.role):
        limits = await voice_limits(ctx.svc.docs, ctx.svc.settings, ctx.uid)
        locked = limits["voiceSecondsLeftToday"] <= 0
    return [
        {
            "id": s.id,
            "title": s.title,
            "context": s.context,
            "goal": s.goal,
            "difficulty": s.difficulty,
            "durationMinutes": s.durationMinutes,
            "tags": s.tags,
            "locked": locked,
        }
        for s in ctx.svc.content.scenarios()
    ]


@router.get("/scenarios/{scenario_id}")
async def get_scenario(scenario_id: str, ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    s = ctx.svc.content.scenario(scenario_id)
    if s is None:
        raise not_found("Scenario not found")
    return s.model_dump()
