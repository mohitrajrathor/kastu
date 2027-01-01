"""Loads and validates the content files once at startup.

Directory: ``CONTENT_DIR`` (default ``app/content/data``). Each file is optional; a missing file just
means no items of that kind. Items are validated one by one, so a single bad item is logged and
skipped instead of taking the whole file down (``ContentLibrary.errors`` lists them).

Admin difficulty overrides (``content_overrides``) are applied over the JSON at read time; nothing
rewrites the files.
"""

from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

from pydantic import BaseModel, ValidationError

from app.content.models import (
    Article,
    ArticleVocab,
    Lesson,
    Root,
    Scenario,
    Word,
)

logger = logging.getLogger(__name__)

FILES = {
    "vocab": "vocab.json",
    "lessons": "lessons.json",
    "scenarios": "scenarios.json",
    "articles": "articles.json",
}


@dataclass(frozen=True)
class ItemInfo:
    """One scorable / recalibratable content item."""

    item_id: str
    kind: str  # word | articleVocab | phrase | keyPhrase | exercise | comprehension | article | lesson | scenario
    title: str
    difficulty: int  # author-set ("tag"); for questions, the parent's difficulty
    parent_id: str = ""


@dataclass
class ParsedContent:
    source_dir: str
    words: dict[str, Word] = field(default_factory=dict)
    roots: dict[str, Root] = field(default_factory=dict)
    lessons: dict[str, Lesson] = field(default_factory=dict)
    scenarios: dict[str, Scenario] = field(default_factory=dict)
    articles: dict[str, Article] = field(default_factory=dict)
    items: dict[str, ItemInfo] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)


def _read(path: str, errors: list[str]) -> dict[str, Any]:
    if not os.path.isfile(path):
        logger.warning("Content file missing: %s", path)
        return {}
    try:
        with open(path, encoding="utf-8") as fh:
            raw = json.load(fh)
    except (OSError, json.JSONDecodeError) as e:
        errors.append(f"{os.path.basename(path)}: {e}")
        return {}
    if not isinstance(raw, dict):
        errors.append(f"{os.path.basename(path)}: top level must be an object")
        return {}
    return raw


def _items[M: BaseModel](
    raw: dict[str, Any], key: str, model: type[M], fname: str, errors: list[str]
) -> dict[str, M]:
    out: dict[str, M] = {}
    values = raw.get(key, [])
    if not isinstance(values, list):
        errors.append(f"{fname}: '{key}' must be a list")
        return out
    for i, value in enumerate(values):
        try:
            item = model.model_validate(value)
        except ValidationError as e:
            ident = value.get("id", f"#{i}") if isinstance(value, dict) else f"#{i}"
            first = e.errors()[0]
            loc = ".".join(str(p) for p in first["loc"])
            errors.append(f"{fname}: {key}[{ident}] {loc}: {first['msg']}")
            continue
        item_id = str(getattr(item, "id"))  # noqa: B009 - every content model has an id
        if item_id in out:
            errors.append(f"{fname}: duplicate {key} id '{item_id}'")
            continue
        out[item_id] = item
    return out


def _index(pc: ParsedContent) -> None:
    def add(info: ItemInfo) -> None:
        if info.item_id in pc.items:
            pc.errors.append(
                f"item id '{info.item_id}' ({info.kind}) collides with a {pc.items[info.item_id].kind}"
            )
            return
        pc.items[info.item_id] = info

    for w in pc.words.values():
        add(ItemInfo(w.id, "word", w.word, w.difficulty))
    for a in pc.articles.values():
        add(ItemInfo(a.id, "article", a.title, a.difficulty))
        for v in a.vocab:
            add(ItemInfo(v.id, "articleVocab", v.word, v.difficulty, a.id))
        for p in a.phrases:
            add(ItemInfo(p.id, "phrase", p.phrase, a.difficulty, a.id))
        for q in a.comprehension:
            add(ItemInfo(q.id, "comprehension", q.question, a.difficulty, a.id))
    for lesson in pc.lessons.values():
        add(ItemInfo(lesson.id, "lesson", lesson.title, lesson.difficulty))
        for kp in lesson.keyPhrases:
            add(ItemInfo(kp.id, "keyPhrase", kp.phrase, lesson.difficulty, lesson.id))
        for ex in lesson.exercises:
            title = ex.question if ex.type == "mcq" else ex.sentence
            add(ItemInfo(ex.id, "exercise", title, lesson.difficulty, lesson.id))
    for s in pc.scenarios.values():
        add(ItemInfo(s.id, "scenario", s.title, s.difficulty))


def parse_content(source_dir: str) -> ParsedContent:
    pc = ParsedContent(source_dir=source_dir)
    errs = pc.errors
    vocab = _read(os.path.join(source_dir, FILES["vocab"]), errs)
    pc.words = _items(vocab, "words", Word, FILES["vocab"], errs)
    pc.roots = _items(vocab, "roots", Root, FILES["vocab"], errs)
    pc.lessons = _items(
        _read(os.path.join(source_dir, FILES["lessons"]), errs), "lessons", Lesson, FILES["lessons"], errs
    )
    pc.scenarios = _items(
        _read(os.path.join(source_dir, FILES["scenarios"]), errs),
        "scenarios",
        Scenario,
        FILES["scenarios"],
        errs,
    )
    pc.articles = _items(
        _read(os.path.join(source_dir, FILES["articles"]), errs), "articles", Article, FILES["articles"], errs
    )
    _index(pc)
    for e in errs:
        logger.warning("Content: %s", e)
    logger.info(
        "Content loaded from %s: %d words, %d lessons, %d scenarios, %d articles",
        source_dir,
        len(pc.words),
        len(pc.lessons),
        len(pc.scenarios),
        len(pc.articles),
    )
    return pc


@lru_cache(maxsize=8)
def _parse_cached(source_dir: str) -> ParsedContent:
    return parse_content(source_dir)


@dataclass
class VocabEntry:
    """A word from vocab.json or an article's vocab list, in one shape."""

    id: str
    word: str
    definition: str
    example: str
    distractors: list[str]
    difficulty: int


class ContentLibrary:
    """Read-only view of the parsed content plus this process's difficulty overrides."""

    def __init__(self, parsed: ParsedContent | None = None) -> None:
        self._pc = parsed or ParsedContent(source_dir="")
        self.overrides: dict[str, int] = {}

    @classmethod
    def load(cls, source_dir: str) -> ContentLibrary:
        return cls(_parse_cached(os.path.abspath(source_dir)))

    @property
    def loaded(self) -> bool:
        return bool(self._pc.source_dir)

    @property
    def errors(self) -> list[str]:
        return list(self._pc.errors)

    @property
    def items(self) -> dict[str, ItemInfo]:
        return self._pc.items

    # ---------------------------------------------------------------- difficulty
    def difficulty(self, item_id: str, default: int = 2) -> int:
        if item_id in self.overrides:
            return self.overrides[item_id]
        info = self._pc.items.get(item_id)
        return info.difficulty if info else default

    def set_override(self, item_id: str, difficulty: int | None) -> None:
        if difficulty is None:
            self.overrides.pop(item_id, None)
        else:
            self.overrides[item_id] = difficulty

    def _od(self, item_id: str, authored: int) -> int:
        return self.overrides.get(item_id, authored)

    # ---------------------------------------------------------------- collections
    def words(self) -> list[Word]:
        return [
            w.model_copy(update={"difficulty": self._od(w.id, w.difficulty)}) for w in self._pc.words.values()
        ]

    def word(self, word_id: str) -> Word | None:
        w = self._pc.words.get(word_id)
        return w.model_copy(update={"difficulty": self._od(w.id, w.difficulty)}) if w else None

    def roots(self) -> dict[str, Root]:
        return self._pc.roots

    def articles(self) -> list[Article]:
        return [self._article(a) for a in self._pc.articles.values()]

    def article(self, article_id: str) -> Article | None:
        a = self._pc.articles.get(article_id)
        return self._article(a) if a else None

    def _article(self, a: Article) -> Article:
        if not self.overrides:
            return a
        vocab = [v.model_copy(update={"difficulty": self._od(v.id, v.difficulty)}) for v in a.vocab]
        return a.model_copy(update={"difficulty": self._od(a.id, a.difficulty), "vocab": vocab})

    def lessons(self) -> list[Lesson]:
        return [self._lesson(x) for x in self._pc.lessons.values()]

    def lesson(self, lesson_id: str) -> Lesson | None:
        x = self._pc.lessons.get(lesson_id)
        return self._lesson(x) if x else None

    def _lesson(self, x: Lesson) -> Lesson:
        return (
            x.model_copy(update={"difficulty": self._od(x.id, x.difficulty)}) if x.id in self.overrides else x
        )

    def scenarios(self) -> list[Scenario]:
        return [self._scenario(s) for s in self._pc.scenarios.values()]

    def scenario(self, scenario_id: str) -> Scenario | None:
        s = self._pc.scenarios.get(scenario_id)
        return self._scenario(s) if s else None

    def _scenario(self, s: Scenario) -> Scenario:
        return (
            s.model_copy(update={"difficulty": self._od(s.id, s.difficulty)}) if s.id in self.overrides else s
        )

    def vocab_entry(self, item_id: str) -> VocabEntry | None:
        """A vocab.json word or an article vocab item by id."""
        w = self._pc.words.get(item_id)
        if w is not None:
            return VocabEntry(
                w.id, w.word, w.definition, w.example, list(w.distractors[:3]), self._od(w.id, w.difficulty)
            )
        info = self._pc.items.get(item_id)
        if info is None or info.kind != "articleVocab":
            return None
        article = self._pc.articles.get(info.parent_id)
        v: ArticleVocab | None = (
            next((x for x in article.vocab if x.id == item_id), None) if article else None
        )
        if v is None:
            return None
        return VocabEntry(
            v.id, v.word, v.definition, v.example, list(v.distractors[:3]), self._od(v.id, v.difficulty)
        )

    def counts(self) -> dict[str, int]:
        return {
            "articles": len(self._pc.articles),
            "lessons": len(self._pc.lessons),
            "words": len(self._pc.words),
            "scenarios": len(self._pc.scenarios),
        }


async def load_overrides(content: ContentLibrary, docs: Any) -> int:
    """Apply persisted ``content_overrides`` (single-field equality on ``active``)."""
    rows = await docs.where_eq("content_overrides", "active", True, limit=5000)
    for item_id, data in rows:
        d = data.get("difficulty")
        if isinstance(d, int) and 1 <= d <= 5:
            content.set_override(item_id, d)
    return len(rows)
