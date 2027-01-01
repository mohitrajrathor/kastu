"""JSON-mode LLM helpers for scoring and summaries, on top of the Groq client.

Used for summary / writing scoring, the end-of-session memory summary and the speaking assessment.
Every helper has a deterministic mock (``MockTutor``) used when no Groq keys are configured; the Groq
implementation also falls back to the mock result when a call fails, so callers never see an error.
"""

from __future__ import annotations

import json
import logging
from typing import Any, Protocol

from pydantic import BaseModel

from app.services.groq_pool import GroqClient

logger = logging.getLogger(__name__)

MEMORY_MAX_WORDS = 80


class WritingFeedback(BaseModel):
    score: int  # 0-100
    feedback: str
    strengths: list[str] = []
    improvements: list[str] = []
    betterVersion: str = ""


class SpeakingResult(BaseModel):
    speakingScore: int  # 0-100
    summary: str


class TutorLLM(Protocol):
    async def score_summary(self, title: str, body: str, summary: str) -> WritingFeedback: ...

    async def memory_summary(
        self, context: str, transcript: list[str], mistakes: list[str], words_used: list[str]
    ) -> str: ...

    async def assess_speaking(
        self, transcript: list[str], wpm: float, errors_per100: float
    ) -> SpeakingResult: ...


def clamp(value: float, lo: int = 0, hi: int = 100) -> int:
    return int(max(lo, min(hi, round(value))))


def truncate_words(text: str, limit: int = MEMORY_MAX_WORDS) -> str:
    words = text.split()
    return text.strip() if len(words) <= limit else " ".join(words[:limit]).rstrip(",;:") + "..."


def _str_list(value: Any, limit: int = 3) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(v).strip() for v in value if str(v).strip()][:limit]


# ----------------------------------------------------------------------------- mock


class MockTutor:
    """Deterministic stand-in: scores from length, summaries from the inputs."""

    async def score_summary(self, title: str, body: str, summary: str) -> WritingFeedback:
        n = len(summary.split())
        score = clamp(40 + 2 * min(n, 25) - max(0, n - 80) // 2, 0, 90)
        strengths = ["You wrote in full sentences."]
        improvements = ["Mention the main point of the article in your first sentence."]
        if n > 80:
            improvements.append("Try to keep it under 80 words.")
        else:
            strengths.append("It is a good length for a summary.")
        return WritingFeedback(
            score=score,
            feedback=f'A clear attempt at summarising "{title}".',
            strengths=strengths,
            improvements=improvements,
            betterVersion=truncate_words(summary, 60),
        )

    async def memory_summary(
        self, context: str, transcript: list[str], mistakes: list[str], words_used: list[str]
    ) -> str:
        parts = [f"Discussed {context} over {len(transcript)} turns."]
        if mistakes:
            parts.append("Mistakes to watch: " + "; ".join(mistakes[:3]) + ".")
        if words_used:
            parts.append("Used: " + ", ".join(words_used[:6]) + ".")
        return truncate_words(" ".join(parts))

    async def assess_speaking(
        self, transcript: list[str], wpm: float, errors_per100: float
    ) -> SpeakingResult:
        words = sum(len(t.split()) for t in transcript)
        if words == 0:
            return SpeakingResult(speakingScore=0, summary="We didn't hear enough speech to judge this part.")
        score = clamp(45 + min(words, 120) / 4 + min(wpm, 140) / 14 - errors_per100 * 2)
        return SpeakingResult(
            speakingScore=score,
            summary=f"You spoke {words} words at about {round(wpm)} words a minute.",
        )


# ----------------------------------------------------------------------------- groq

SUMMARY_PROMPT = (
    "You are a kind, exact English writing coach for adult learners in India. The learner read an "
    "article and wrote a short summary. Judge: does it cover the main points, is it concise, is the "
    "English correct and clear. Respond with JSON only: "
    '{"score": <0-100>, "feedback": "<one or two sentences>", "strengths": ["..."], '
    '"improvements": ["..."], "betterVersion": "<a better summary in under 70 words>"}. '
    "Give at most 3 strengths and 3 improvements, each under 20 words."
)

MEMORY_PROMPT = (
    "Write a memory note for a spoken-English tutor about the session below, in under 80 words. "
    "Cover what was discussed, the learner's recurring mistakes and the target words they used. "
    'Plain sentences. Respond with JSON only: {"summary": "..."}'
)

SPEAKING_PROMPT = (
    "You are an English speaking examiner. Below is a transcript of a learner's answers in a short "
    "warm-up chat, plus their speaking rate and error rate. Rate fluency, range and accuracy together "
    'as one score. Respond with JSON only: {"speakingScore": <0-100>, "summary": "<two short sentences>"}'
)


class GroqTutor:
    def __init__(self, client: GroqClient, model: str, reasoning_effort: str = "") -> None:
        self.client = client
        self.model = model
        self.reasoning_effort = reasoning_effort
        self._mock = MockTutor()

    async def _json(self, system: str, user: str, max_tokens: int = 1000) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "response_format": {"type": "json_object"},
            "temperature": 0,
            "max_tokens": max_tokens,
        }
        if self.reasoning_effort:
            payload["reasoning_effort"] = self.reasoning_effort
        data = await self.client.post_json("chat/completions", self.model, payload, kind="grammar")
        content = data["choices"][0]["message"]["content"]
        parsed = json.loads(content)
        if not isinstance(parsed, dict):
            raise ValueError("not a JSON object")
        return parsed

    async def score_summary(self, title: str, body: str, summary: str) -> WritingFeedback:
        user = f"Article title: {title}\n\nArticle:\n{body[:6000]}\n\nLearner's summary:\n{summary[:2000]}"
        try:
            d = await self._json(SUMMARY_PROMPT, user)
            return WritingFeedback(
                score=clamp(float(d.get("score", 0))),
                feedback=str(d.get("feedback", "")).strip(),
                strengths=_str_list(d.get("strengths")),
                improvements=_str_list(d.get("improvements")),
                betterVersion=str(d.get("betterVersion", "")).strip(),
            )
        except Exception as e:
            logger.warning("Summary scoring failed (%s); using the offline score", type(e).__name__)
            return await self._mock.score_summary(title, body, summary)

    async def memory_summary(
        self, context: str, transcript: list[str], mistakes: list[str], words_used: list[str]
    ) -> str:
        user = (
            f"Session: {context}\nLearner said:\n"
            + "\n".join(f"- {t}" for t in transcript[-12:])
            + f"\nCorrections: {'; '.join(mistakes[:6]) or 'none'}\nTarget words used: {', '.join(words_used) or 'none'}"
        )
        try:
            d = await self._json(MEMORY_PROMPT, user, max_tokens=600)
            text = str(d.get("summary", "")).strip()
            if text:
                return truncate_words(text)
        except Exception as e:
            logger.warning("Memory summary failed (%s); using the offline summary", type(e).__name__)
        return await self._mock.memory_summary(context, transcript, mistakes, words_used)

    async def assess_speaking(
        self, transcript: list[str], wpm: float, errors_per100: float
    ) -> SpeakingResult:
        if not any(t.strip() for t in transcript):
            return await self._mock.assess_speaking(transcript, wpm, errors_per100)
        user = (
            "Transcript:\n"
            + "\n".join(f"- {t}" for t in transcript[-10:])
            + f"\nWords per minute: {round(wpm)}\nErrors per 100 words: {errors_per100:.1f}"
        )
        try:
            d = await self._json(SPEAKING_PROMPT, user, max_tokens=600)
            return SpeakingResult(
                speakingScore=clamp(float(d.get("speakingScore", 0))),
                summary=str(d.get("summary", "")).strip(),
            )
        except Exception as e:
            logger.warning("Speaking assessment failed (%s); using the offline score", type(e).__name__)
            return await self._mock.assess_speaking(transcript, wpm, errors_per100)
