from fastapi.testclient import TestClient

from app.services import srs
from app.services.container import Services


def test_sm2_progression() -> None:
    c = srs.new_card("vocab:x", "vocab", "x", "y", "", "x", today="2027-01-01")
    assert c["ease"] == 2.5 and c["interval"] == 0 and c["due"] == "2027-01-01"
    c = srs.apply_grade(c, "good", today="2027-01-01")
    assert (c["reps"], c["interval"], c["due"]) == (1, 1, "2027-01-02")
    c = srs.apply_grade(c, "good", today="2027-01-02")
    assert (c["reps"], c["interval"]) == (2, 6)
    c = srs.apply_grade(c, "easy", today="2027-01-08")
    assert c["reps"] == 3 and c["interval"] == round(6 * c["ease"]) and c["ease"] == 2.6
    c = srs.apply_grade(c, "again", today="2027-01-20")
    assert (c["reps"], c["interval"], c["due"], c["lapses"]) == (0, 0, "2027-01-20", 1)
    assert c["ease"] == round(2.6 - 0.54, 3)
    hard = srs.apply_grade(srs.new_card("k", "vocab", "", "", "", ""), "hard", today="2027-01-01")
    assert hard["ease"] == 2.36 and hard["interval"] == 1
    low = dict(c, ease=1.3)
    assert srs.apply_grade(low, "again")["ease"] == 1.3


def test_stats_and_due() -> None:
    items = {
        "a": dict(srs.new_card("a", "vocab", "", "", "", "", today="2027-01-01")),
        "b": dict(srs.new_card("b", "vocab", "", "", "", ""), interval=30, due="2027-03-01"),
        "c": dict(srs.new_card("c", "phrase", "", "", "", ""), interval=3, due="2027-01-03"),
    }
    assert srs.stats(items, "2027-01-02") == {"due": 1, "learning": 2, "mastered": 1, "total": 3}
    assert [c["key"] for c in srs.due_cards(items, 10, "2027-01-05")] == ["a", "c"]
    assert [c["key"] for c in srs.due_cards(items, 10, "2027-01-05", kind="phrase")] == ["c"]
    assert srs.grammar_key("I go", "I went").startswith("grammar:") and len(srs.grammar_key("a", "b")) == 20


async def test_add_cards_keeps_progress(services: Services) -> None:
    card = srs.new_card("vocab:a", "vocab", "a", "b", "", "a")
    assert await srs.add_cards(services.docs, "u", [card]) == 1
    await srs.save_cards(services.docs, "u", [srs.apply_grade(card, "easy")])
    assert (
        await srs.add_cards(services.docs, "u", [card, srs.new_card("vocab:b", "vocab", "", "", "", "")]) == 1
    )
    items = await srs.load(services.docs, "u")
    assert items["vocab:a"]["reps"] == 1 and "vocab:b" in items


async def test_review_routes(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    await srs.add_cards(services.docs, "user-123", [srs.new_card("vocab:a", "vocab", "a", "b", "", "a")])
    due = client.get("/api/review/due", headers=auth).json()
    assert [c["key"] for c in due["cards"]] == ["vocab:a"] and due["stats"]["due"] == 1
    r = client.post("/api/review/vocab:a", json={"grade": "good", "elapsedMs": 900}, headers=auth).json()
    assert r["card"]["interval"] == 1 and r["stats"] == {"due": 0, "learning": 1, "mastered": 0, "total": 1}
    assert client.get("/api/review/stats", headers=auth).json()["total"] == 1
    assert client.post("/api/review/vocab:zzz", json={"grade": "good"}, headers=auth).status_code == 404
    assert client.post("/api/review/vocab:a", json={"grade": "meh"}, headers=auth).status_code == 422
