import json
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.content.loader import ContentLibrary, parse_content
from app.core.config import get_settings
from app.services.container import Services

FIXTURES = Path(__file__).parent / "fixtures" / "content"
REAL = Path(__file__).parent.parent / "app" / "content" / "data"


def test_fixture_content_loads_and_skips_bad_items() -> None:
    lib = ContentLibrary.load(str(FIXTURES))
    assert lib.counts() == {"articles": 2, "lessons": 2, "words": 12, "scenarios": 2}
    assert any("broken-lesson" in e for e in lib.errors)  # invalid item skipped, not fatal
    assert lib.items["upi-ubiquitous"].kind == "articleVocab"
    assert lib.items["introductions-ex2"].parent_id == "introductions"
    entry = lib.vocab_entry("upi-ubiquitous")
    assert entry is not None and entry.word == "ubiquitous" and len(entry.distractors) == 3


def test_missing_dir_is_empty(tmp_path: Path) -> None:
    pc = parse_content(str(tmp_path))
    assert not pc.words and not pc.articles and not pc.errors


def test_extra_fields_ignored_and_bad_json_reported(tmp_path: Path) -> None:
    data = json.loads((FIXTURES / "vocab.json").read_text())
    data["words"][0]["brandNew"] = {"x": 1}
    (tmp_path / "vocab.json").write_text(json.dumps(data))
    (tmp_path / "articles.json").write_text("{not json")
    pc = parse_content(str(tmp_path))
    assert len(pc.words) == 12
    assert any("articles.json" in e for e in pc.errors)


def test_overrides_apply_without_touching_source() -> None:
    lib = ContentLibrary.load(str(FIXTURES))
    lib.set_override("upi-digital-payments", 5)
    lib.set_override("upi-vendor", 4)
    a = lib.article("upi-digital-payments")
    assert a is not None and a.difficulty == 5
    assert next(v for v in a.vocab if v.id == "upi-vendor").difficulty == 4
    fresh = ContentLibrary.load(str(FIXTURES))
    assert fresh.article("upi-digital-payments").difficulty == 2  # type: ignore[union-attr]


@pytest.mark.skipif(not (REAL / "articles.json").exists(), reason="real content not written yet")
def test_real_content_is_valid() -> None:
    pc = parse_content(str(REAL))
    assert pc.errors == []
    for a in pc.articles.values():
        body = a.body.lower()
        for v in a.vocab:
            assert v.word.lower() in body, f"{a.id}: vocab '{v.word}' not in body"
        for lid in a.lessonIds:
            assert lid in pc.lessons, f"{a.id}: unknown lessonId {lid}"
    for s in pc.scenarios.values():
        for lid in s.lessonIds:
            assert lid in pc.lessons, f"{s.id}: unknown lessonId {lid}"


def test_settings_default_content_dir() -> None:
    s = get_settings().model_copy(update={"content_dir": ""})
    assert s.resolved_content_dir.endswith(os.path.join("app", "content", "data"))


def test_feed_articles_lessons_scenarios(client: TestClient, auth: dict[str, str]) -> None:
    feed = client.get("/api/feed", headers=auth).json()
    assert [c["id"] for c in feed] == ["upi-digital-payments", "remote-work-tips"]  # level defaults to 2
    assert feed[0]["recommended"] is True and feed[1]["recommended"] is False
    assert set(feed[0]) == {
        "id", "title", "topic", "difficulty", "readingMinutes", "summary", "tags", "recommended", "completed"
    }  # fmt: skip
    assert client.get("/api/feed?topic=tips", headers=auth).json()[0]["id"] == "remote-work-tips"
    assert client.get("/api/feed?limit=1", headers=auth).json().__len__() == 1

    art = client.get("/api/articles/upi-digital-payments", headers=auth).json()
    assert art["vocab"][0]["word"] == "ubiquitous" and art["comprehension"][0]["answer"] == 2
    assert client.get("/api/articles/nope", headers=auth).status_code == 404

    lessons = client.get("/api/lessons", headers=auth).json()
    assert {x["id"] for x in lessons} == {"introductions", "expressing-opinions"}
    full = client.get("/api/lessons/introductions", headers=auth).json()
    assert full["keyPhrases"][0]["register"] == "neutral"

    sc = client.get("/api/scenarios", headers=auth).json()
    assert sc[0]["locked"] is False and "openingLine" not in sc[0]
    assert client.get("/api/scenarios/interview-panel", headers=auth).json()["openingLine"].startswith("Good")
    assert client.get("/api/feed").status_code == 401


def test_lesson_exercises(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    url = "/api/lessons/introductions/exercises"
    assert client.post(f"{url}/introductions-ex1", json={"answer": 1}, headers=auth).json()["correct"] is True
    assert (
        client.post(f"{url}/introductions-ex1", json={"answer": 0}, headers=auth).json()["correct"] is False
    )
    r = client.post(f"{url}/introductions-ex2", json={"answer": " Meet. "}, headers=auth).json()
    assert r == {"correct": True, "explanation": "We say meet someone."}
    assert client.post(f"{url}/introductions-ex1", json={"answer": "x"}, headers=auth).status_code == 422
    assert client.post(f"{url}/nope", json={"answer": 1}, headers=auth).status_code == 404
    stats = services.docs.data["item_stats"]  # type: ignore[attr-defined]
    assert stats["introductions-ex1"]["attempts"] == 2 and stats["introductions-ex1"]["correct"] == 1
    assert stats["introductions-ex1"]["kind"] == "exercise"
