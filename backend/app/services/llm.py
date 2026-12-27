"""Reply LLM (streamed) and grammar checker (JSON mode) on Groq, plus mocks."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator
from typing import Any, Protocol

from pydantic import BaseModel

from app.services.groq_pool import GroqClient

logger = logging.getLogger(__name__)


class GrammarCorrection(BaseModel):
    original: str
    corrected: str
    error_type: str
    explanation: str


Message = dict[str, str]

FALLBACK_REPLY = "Sorry, I'm a little busy right now. Could you say that once more?"


def build_reply_system_prompt(topic_title: str, prompt_context: str) -> str:
    return (
        "You are Kastu, a warm, patient spoken-English practice partner for learners in India.\n"
        f"Conversation topic: {topic_title}. {prompt_context}\n"
        "Rules:\n"
        "- Reply in 1 to 3 short sentences (under 50 words) of natural, simple spoken English.\n"
        "- Usually end with one open question that keeps the learner talking about the topic.\n"
        "- Plain text only: no lists, markdown, emojis, brackets or stage directions.\n"
        "- Never point out grammar mistakes; corrections are shown to the learner separately.\n"
        "- If the learner goes off-topic or says something inappropriate, gently steer back to the topic."
    )


GRAMMAR_SYSTEM_PROMPT = (
    "You are an English grammar checker for transcripts of spoken English by Indian learners.\n"
    "Analyse ONLY the learner's utterance. It is a speech transcript, so ignore punctuation, "
    "capitalisation, filler words (um, uh, like) and minor disfluencies. Do not flag Indian English "
    "usages that are acceptable in conversation. Report at most 3 genuine errors in grammar, tense, "
    "articles, prepositions, agreement, word order or word choice.\n"
    'Respond with JSON only: {"corrections": [{"original": "<exact phrase from the utterance>", '
    '"corrected": "<fixed phrase>", "error_type": "<grammar|tense|article|preposition|agreement|'
    'word_order|vocabulary>", "explanation": "<one short, friendly sentence>"}]}. '
    'If there are no errors respond {"corrections": []}.'
)


class ReplyLLM(Protocol):
    def stream_reply(self, messages: list[Message]) -> AsyncIterator[str]:
        """Yield text deltas of the assistant reply."""
        ...


class GrammarChecker(Protocol):
    async def check(self, utterance: str) -> list[GrammarCorrection]: ...


def parse_corrections(raw: Any) -> list[GrammarCorrection]:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return []
    items = raw.get("corrections", []) if isinstance(raw, dict) else raw
    if not isinstance(items, list):
        return []
    out: list[GrammarCorrection] = []
    for it in items:
        if not isinstance(it, dict):
            continue
        orig = str(it.get("original", "")).strip()
        corr = str(it.get("corrected", "")).strip()
        if not orig or not corr or orig.lower().strip(".!? ") == corr.lower().strip(".!? "):
            continue
        out.append(
            GrammarCorrection(
                original=orig,
                corrected=corr,
                error_type=str(it.get("error_type", "grammar")).strip() or "grammar",
                explanation=str(it.get("explanation", "")).strip(),
            )
        )
    return _drop_overlaps(out)[:3]


def _drop_overlaps(items: list[GrammarCorrection]) -> list[GrammarCorrection]:
    """Models sometimes flag a phrase and again a sub-phrase of it ("since five years"
    inside "I am working here since five years"). Keep only the widest, first-seen one."""
    kept: list[GrammarCorrection] = []
    for c in sorted(items, key=lambda c: -len(c.original)):
        o = c.original.lower()
        if any(o in k.original.lower() for k in kept):
            continue
        kept.append(c)
    order = {id(c): i for i, c in enumerate(items)}
    return sorted(kept, key=lambda c: order[id(c)])


class GroqReplyLLM:
    def __init__(
        self,
        client: GroqClient,
        model: str,
        max_tokens: int = 200,
        temperature: float = 0.7,
        reasoning_effort: str = "",
    ):
        self.client = client
        self.model = model
        self.max_tokens = max_tokens
        self.temperature = temperature
        self.reasoning_effort = reasoning_effort

    async def stream_reply(self, messages: list[Message]) -> AsyncIterator[str]:
        payload: dict[str, Any] = {
            "messages": messages,
            "max_tokens": self.max_tokens,
            "temperature": self.temperature,
        }
        if self.reasoning_effort:
            payload["reasoning_effort"] = self.reasoning_effort
        async with self.client.stream_sse("chat/completions", self.model, payload, kind="chat") as events:
            async for event in events:
                choices = event.get("choices") or []
                if not choices:
                    continue
                delta = (choices[0].get("delta") or {}).get("content")
                if delta:
                    yield delta


class GroqGrammarChecker:
    def __init__(self, client: GroqClient, model: str, reasoning_effort: str = "") -> None:
        self.client = client
        self.model = model
        self.reasoning_effort = reasoning_effort

    async def check(self, utterance: str) -> list[GrammarCorrection]:
        if len(utterance.split()) < 2:
            return []
        payload: dict[str, Any] = {
            "messages": [
                {"role": "system", "content": GRAMMAR_SYSTEM_PROMPT},
                {"role": "user", "content": utterance},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0,
            # reasoning models spend tokens thinking before the JSON; leave headroom
            "max_tokens": 1000,
        }
        if self.reasoning_effort:
            payload["reasoning_effort"] = self.reasoning_effort
        data = await self.client.post_json("chat/completions", self.model, payload, kind="grammar")
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            logger.warning("Grammar response missing content")
            return []
        return parse_corrections(content)


class MockReplyLLM:
    def __init__(
        self,
        text: str = "That sounds lovely! What did you buy at the market?",
        token_delay: float = 0.0,
        first_token_delay: float = 0.0,
    ) -> None:
        self.text = text
        self.token_delay = token_delay
        self.first_token_delay = first_token_delay
        self.calls: list[list[Message]] = []

    async def stream_reply(self, messages: list[Message]) -> AsyncIterator[str]:
        self.calls.append(messages)
        if self.first_token_delay:
            await asyncio.sleep(self.first_token_delay)
        words = self.text.split(" ")
        for i, w in enumerate(words):
            if self.token_delay:
                await asyncio.sleep(self.token_delay)
            yield w if i == 0 else " " + w


class MockGrammarChecker:
    def __init__(self, corrections: list[dict[str, str]] | None = None, delay: float = 0.0) -> None:
        if corrections is None:
            corrections = [
                {
                    "original": "Yesterday I go",
                    "corrected": "Yesterday I went",
                    "error_type": "tense",
                    "explanation": "Use the past tense for things that already happened.",
                }
            ]
        self.corrections = [GrammarCorrection(**c) for c in corrections]
        self.delay = delay

    async def check(self, utterance: str) -> list[GrammarCorrection]:
        if self.delay:
            await asyncio.sleep(self.delay)
        return list(self.corrections)
