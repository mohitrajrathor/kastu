"""System prompts and per-utterance helpers for the practice / scenario / assessment voice modes."""

from __future__ import annotations

import re
from typing import Any

from app.content.models import DIFFICULTY_LABELS, Article, Scenario

MODES = ("free", "practice", "scenario", "assessment")
TUTOR_MODES = ("practice", "scenario")  # count against the free daily allowance

CLOSING_TIME_UP = "That's our time for today. Great work, let's pick this up tomorrow."
CLOSING_FREE_LIMIT = (
    "That's your free practice time for today. Great work! If you'd like longer sessions, "
    "Pro has them. Let's pick this up tomorrow."
)

OPENING_PRACTICE = (
    "(The session is starting. Greet the learner by name, say in one sentence what today's article "
    "is about, and ask your first question about it.)"
)
OPENING_ASSESSMENT = (
    "(The warm-up is starting. Greet the learner, say this is a short, relaxed chat, and ask the first "
    "of your three questions.)"
)

STYLE_RULES = (
    "- Reply in 1 to 3 short sentences (under 50 words) of natural, simple spoken English.\n"
    "- Ask one question at a time.\n"
    "- Plain text only: no lists, markdown, emojis, brackets or stage directions.\n"
    "- Never point out grammar mistakes; corrections are shown to the learner separately."
)


def _level_line(level: int | None) -> str:
    if not level:
        return "Learner level: not assessed yet; assume an intermediate learner."
    return (
        f"Learner level: {level} of 5 ({DIFFICULTY_LABELS.get(level, '')}). Match your words and pace to it."
    )


def _memory_block(memory: list[Any]) -> str:
    notes = []
    for m in memory[-5:]:
        text = m.get("text") if isinstance(m, dict) else str(m)
        if text:
            notes.append(f"- {text}")
    if not notes:
        return ""
    return (
        "What you remember from earlier sessions (use it naturally, don't recite it):\n"
        + "\n".join(notes)
        + "\n"
    )


def practice_prompt(article: Article, level: int | None, memory: list[Any], name: str = "") -> str:
    prompts = "\n".join(f"- {p}" for p in article.discussionPrompts)
    words = ", ".join(v.word for v in article.vocab)
    return (
        "You are Kastu, a warm, patient spoken-English tutor for learners in India. Today you are "
        f'leading a discussion of the article "{article.title}" that the learner has just read.\n'
        f"What to cover: {article.tutorBrief or article.summary}\n"
        + (f"Questions you can draw on:\n{prompts}\n" if prompts else "")
        + (f"Target words from the article: {words}.\n" if words else "")
        + (f"The learner's name: {name}.\n" if name else "")
        + _level_line(level)
        + "\n"
        + _memory_block(memory)
        + "Rules:\n"
        + STYLE_RULES
        + "\n- Stay on the article and the learner's own experience of its topic.\n"
        "- Now and then, invite the learner to use one of the target words in their answer."
    )


def scenario_prompt(scenario: Scenario, level: int | None, memory: list[Any]) -> str:
    criteria = "\n".join(f"- {c}" for c in scenario.successCriteria)
    return (
        "You are role-playing a scene for spoken-English practice. Stay in character the whole time.\n"
        f"Your character: {scenario.persona}\n"
        + (f"Scene: {scenario.setup}\n" if scenario.setup else "")
        + f"The learner's goal: {scenario.goal}\n"
        + (f"How to play it: {scenario.tutorInstructions}\n" if scenario.tutorInstructions else "")
        + (f"The learner does well if they:\n{criteria}\n" if criteria else "")
        + _level_line(level)
        + "\n"
        + _memory_block(memory)
        + "Rules:\n"
        + STYLE_RULES
        + "\n- Never break character or mention that this is practice."
    )


def assessment_prompt() -> str:
    return (
        "You are a friendly English examiner running a short spoken warm-up with a new learner.\n"
        "Ask exactly three short, easy questions about the learner, one at a time (for example where "
        "they are from, what they do, what they enjoy). React to each answer in a few words, then ask "
        "the next. After the third answer, thank them warmly.\n"
        "Rules:\n" + STYLE_RULES
    )


# ----------------------------------------------------------------------------- utterances


def word_pattern(word: str) -> re.Pattern[str]:
    """Case-insensitive, word-bounded, with simple inflections (-s/-es/-ed/-d/-ing)."""
    w = word.strip().lower()
    stems = {re.escape(w)}
    if w.endswith("e") and len(w) > 2:
        stems.add(re.escape(w[:-1]))  # use -> using
    alt = "|".join(sorted(stems, key=len, reverse=True))
    return re.compile(rf"\b(?:{alt})(?:s|es|ed|d|ing)?\b", re.IGNORECASE)


def normalize(text: str) -> str:
    return " ".join(re.sub(r"[^\w\s']", " ", text.lower()).split())


def contains_phrase(utterance: str, phrase: str) -> bool:
    p = normalize(phrase)
    return bool(p) and f" {p} " in f" {normalize(utterance)} "
