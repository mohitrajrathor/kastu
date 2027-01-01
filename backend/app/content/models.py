"""Pydantic schemas for the content files (LEARNING_CONTRACT.md section 2).

Field names are the JSON (camelCase) names. Unknown extra fields are ignored.
"""

from __future__ import annotations

import warnings
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Difficulty = Annotated[int, Field(ge=1, le=5)]

DIFFICULTY_LABELS = {1: "Starter", 2: "Elementary", 3: "Intermediate", 4: "Upper-intermediate", 5: "Advanced"}
CEFR = {1: "A2", 2: "B1", 3: "B2", 4: "C1", 5: "C2"}


class ContentModel(BaseModel):
    model_config = ConfigDict(extra="ignore")


class SourceInfo(ContentModel):
    book: str = ""
    chapters: list[str] = []
    note: str = ""


# ---------------------------------------------------------------- vocab.json


class Root(ContentModel):
    id: str
    root: str
    meaning: str
    origin: str = ""
    examples: list[str] = []


class Word(ContentModel):
    id: str
    word: str
    pos: str = ""
    pronunciation: str = ""
    definition: str
    example: str = ""
    rootId: str | None = None
    family: list[str] = []
    synonyms: list[str] = []
    antonyms: list[str] = []
    theme: str = ""
    chapter: str | None = None
    source: str = "kastu"
    difficulty: Difficulty
    tags: list[str] = []
    distractors: list[str] = Field(min_length=3)


class VocabFile(ContentModel):
    source: SourceInfo | None = None
    roots: list[Root] = []
    words: list[Word] = []


# ---------------------------------------------------------------- lessons.json


with warnings.catch_warnings():
    # "register" is the contract's JSON field name; it only shadows ABCMeta.register on the class.
    warnings.simplefilter("ignore", UserWarning)

    class KeyPhrase(ContentModel):
        id: str
        phrase: str
        use: str
        register: Literal["casual", "neutral", "formal"] = "neutral"
        example: str = ""


class Structure(ContentModel):
    pattern: str
    explanation: str = ""
    examples: list[str] = []


class DialogueLine(ContentModel):
    speaker: str
    line: str


class CommonMistake(ContentModel):
    wrong: str
    right: str
    why: str = ""


class McqExercise(ContentModel):
    id: str
    type: Literal["mcq"]
    question: str
    options: list[str] = Field(min_length=2)
    answer: int
    explanation: str = ""


class FillExercise(ContentModel):
    id: str
    type: Literal["fill"]
    sentence: str
    answer: str
    accept: list[str] = []
    explanation: str = ""


Exercise = Annotated[McqExercise | FillExercise, Field(discriminator="type")]


class Lesson(ContentModel):
    id: str
    title: str
    function: str = ""
    chapter: str | None = None
    difficulty: Difficulty
    summary: str = ""
    keyPhrases: list[KeyPhrase] = []
    structures: list[Structure] = []
    dialogue: list[DialogueLine] = []
    commonMistakes: list[CommonMistake] = []
    speakingPrompts: list[str] = []
    exercises: list[Exercise] = []
    tags: list[str] = []


class LessonsFile(ContentModel):
    source: SourceInfo | None = None
    lessons: list[Lesson] = []


# ---------------------------------------------------------------- scenarios.json


class Scenario(ContentModel):
    id: str
    title: str
    context: Literal["professional", "casual", "party", "meeting", "exam"]
    persona: str
    goal: str
    setup: str = ""
    openingLine: str
    tutorInstructions: str = ""
    successCriteria: list[str] = []
    lessonIds: list[str] = []
    difficulty: Difficulty
    durationMinutes: int = 5
    tags: list[str] = []


class ScenariosFile(ContentModel):
    scenarios: list[Scenario] = []


# ---------------------------------------------------------------- articles.json


class ArticleVocab(ContentModel):
    id: str
    word: str
    definition: str
    example: str = ""
    difficulty: Difficulty
    distractors: list[str] = Field(min_length=3)


class ArticlePhrase(ContentModel):
    id: str
    phrase: str
    meaning: str
    example: str = ""


class ComprehensionQuestion(ContentModel):
    id: str
    type: Literal["mcq"] = "mcq"
    question: str
    options: list[str] = Field(min_length=2)
    answer: int
    explanation: str = ""


class Article(ContentModel):
    id: str
    title: str
    topic: Literal["current-affairs", "management", "tips", "case-study"]
    difficulty: Difficulty
    readingMinutes: int = 3
    summary: str = ""
    body: str
    vocab: list[ArticleVocab] = []
    phrases: list[ArticlePhrase] = []
    comprehension: list[ComprehensionQuestion] = []
    discussionPrompts: list[str] = []
    tutorBrief: str = ""
    lessonIds: list[str] = []
    tags: list[str] = []

    @property
    def word_count(self) -> int:
        return len(self.body.split())


class ArticlesFile(ContentModel):
    articles: list[Article] = []
