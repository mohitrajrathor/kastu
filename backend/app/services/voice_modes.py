"""System prompts and per-utterance helpers for the practice / scenario / assessment voice modes."""

from __future__ import annotations

import re
from typing import Any

from app.content.models import Article, Scenario
from app.services import persona

MODES = ("free", "practice", "scenario", "assessment")
TUTOR_MODES = ("practice", "scenario")  # count against the free daily allowance
MEMORY_MODES = ("free", *TUTOR_MODES)  # sessions that leave a short note for next time

CLOSING_TIME_UP = "That's our time for today. Great work, let's pick this up tomorrow."
CLOSING_FREE_LIMIT = (
    "That's your free practice time for today. Great work! If you'd like longer sessions, "
    "Pro has them. Let's pick this up tomorrow."
)

OPENING_FREE = (
    "(The learner has just opened a free conversation. Break the ice: greet them warmly, by name if "
    "you know it. If you remember something from an earlier session, ask a short follow-up about it; "
    "otherwise ask one easy, friendly question about the topic or their day. Two sentences at most.)"
)
OPENING_PRACTICE = (
    "(The session is starting. Greet the learner by name, say in one sentence what today's article "
    "is about, and ask your first, easy question about it.)"
)
OPENING_ASSESSMENT = (
    "(The warm-up is starting. Greet the learner, say this is a short, relaxed chat, and ask the first "
    "of your three questions.)"
)

# scenarios and the warm-up: no explicit teaching, the on-screen panel does the correcting
STYLE_RULES = (
    "- Reply in 1 to 3 short sentences (under 50 words) of natural, simple spoken English.\n"
    "- Ask one question at a time.\n"
    "- Plain text only: no lists, markdown, emojis, brackets or stage directions."
)


def practice_prompt(article: Article, level: int | None, memory: list[Any], name: str = "") -> str:
    prompts = "\n".join(f"- {p}" for p in article.discussionPrompts)
    words = ", ".join(v.word for v in article.vocab)
    lesson = (
        f'Today you are leading a discussion of the article "{article.title}", which the learner has '
        f"just read.\nWhat to cover: {article.tutorBrief or article.summary}\n"
        + (f"Questions you can draw on:\n{prompts}\n" if prompts else "")
        + (f"Target words from the article: {words}.\n" if words else "")
        + "Stay on the article and the learner's own experience of its topic. Now and then, invite "
        "them to use one of the target words, and praise them when they do."
    )
    return "\n\n".join(
        [persona.IDENTITY, lesson, persona.learner_block(name, level, memory), persona.teacher_rules()]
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
        + persona.level_line(level)
        + "\n"
        + (persona.memory_block(memory) + "\n" if memory else "")
        + "Rules:\n"
        + STYLE_RULES
        + "\n- Never break character or mention that this is practice.\n"
        "- Don't explain grammar. If the learner makes a clear mistake, use the correct form naturally "
        "in your own reply, the way a patient person would, so they hear it said right.\n"
        "- If they are stuck, help them in character: rephrase your question more simply."
    )


def assessment_prompt() -> str:
    return (
        "You are a friendly English examiner running a short spoken warm-up with a new learner.\n"
        "Ask exactly three short, easy questions about the learner, one at a time (for example where "
        "they are from, what they do, what they enjoy). React to each answer in a few words, then ask "
        "the next. After the third answer, thank them warmly.\n"
        "Rules:\n" + STYLE_RULES + "\n- Never correct or comment on their English: this warm-up only "
        "measures how they speak."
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
