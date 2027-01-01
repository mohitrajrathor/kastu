"""Games, leaderboards and community routes."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.api.content import user_level
from app.api.deps import Ctx, get_ctx, not_found
from app.services import community, games
from app.services.profiles import update_profile
from app.services.stats import ItemAnswer, bump_daily, record_items

router = APIRouter(prefix="/api", tags=["games"])

Game = Literal["word-sprint", "phrase-match"]


class SprintAnswer(BaseModel):
    id: str
    choice: int | None = None
    ms: int = Field(0, ge=0)


class SprintSubmit(BaseModel):
    answers: list[SprintAnswer] = []


class MatchSubmit(BaseModel):
    matches: dict[str, str] = {}
    ms: int = Field(0, ge=0)


@router.get("/games/word-sprint/round")
async def word_sprint_round(ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    profile = await ctx.profile()
    return await games.new_word_sprint(ctx.svc.docs, ctx.svc.content, ctx.uid, user_level(profile))


@router.get("/games/phrase-match/round")
async def phrase_match_round(ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    return await games.new_phrase_match(ctx.svc.docs, ctx.svc.content, ctx.uid)


async def _claim(ctx: Ctx, round_id: str, game: str) -> dict[str, Any]:
    try:
        doc = await games.claim_round(ctx.svc.docs, round_id, ctx.uid, game)
    except games.RoundGone as e:
        raise HTTPException(
            status_code=status.HTTP_410_GONE, detail="This round was already submitted or has expired"
        ) from e
    if doc is None:
        raise not_found("Round not found")
    return doc


async def _finish(ctx: Ctx, game: str, score: int, correct: int, total: int) -> dict[str, Any]:
    profile = await ctx.profile()
    bests = dict(profile.get("gameBests") or {})
    prev = bests.get(game)
    is_pb = prev is None or score > int(prev)
    best = score if is_pb or prev is None else int(prev)
    boards = await games.post_score(
        ctx.svc.docs, game, ctx.uid, profile["displayName"], bool(profile.get("showInCommunity", True)), score
    )
    if is_pb:
        await update_profile(ctx.svc.docs, ctx.uid, {"gameBests": {game: score}})
        await community.maybe_post_best(ctx.svc.docs, ctx.uid, profile, game, score)
    await bump_daily(ctx.svc.docs, ctx.uid, {"gamesPlayed": 1})
    return {
        "score": score,
        "correct": correct,
        "total": total,
        "personalBest": best,
        "rank": games.rank_of(boards["day"], ctx.uid),
        "isPersonalBest": is_pb,
    }


@router.post("/games/word-sprint/{round_id}")
async def submit_word_sprint(
    round_id: str, body: SprintSubmit, ctx: Ctx = Depends(get_ctx)
) -> dict[str, Any]:
    doc = await _claim(ctx, round_id, "word-sprint")
    score, correct, total, results = games.score_word_sprint(
        doc.get("questions", []), [a.model_dump() for a in body.answers]
    )
    await record_items(ctx.svc.docs, [ItemAnswer(wid, "word", ok, ms) for wid, ok, ms in results])
    return await _finish(ctx, "word-sprint", score, correct, total)


@router.post("/games/phrase-match/{round_id}")
async def submit_phrase_match(
    round_id: str, body: MatchSubmit, ctx: Ctx = Depends(get_ctx)
) -> dict[str, Any]:
    doc = await _claim(ctx, round_id, "phrase-match")
    pairs: dict[str, str] = doc.get("pairs") or {}
    score, correct, total, right = games.score_phrase_match(pairs, body.matches, body.ms)
    items: dict[str, str] = doc.get("items") or {}
    await record_items(
        ctx.svc.docs, [ItemAnswer(items[s], "keyPhrase", s in right) for s in pairs if s in items]
    )
    return await _finish(ctx, "phrase-match", score, correct, total)


@router.get("/leaderboard")
async def leaderboard(
    game: Game = Query("word-sprint"),
    period: Literal["day", "week", "all"] = Query("week"),
    ctx: Ctx = Depends(get_ctx),
) -> dict[str, Any]:
    entries = await games.get_board(ctx.svc.docs, game, period)
    return games.board_view(entries, period, ctx.uid)


@router.get("/community/challenge")
async def challenge(ctx: Ctx = Depends(get_ctx)) -> dict[str, Any]:
    return await community.challenge_view(ctx.svc.docs, ctx.uid)


@router.get("/community/feed")
async def feed(ctx: Ctx = Depends(get_ctx)) -> list[dict[str, Any]]:
    return await community.read_feed(ctx.svc.docs)
