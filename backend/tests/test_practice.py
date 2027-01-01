from typing import Any

from fastapi.testclient import TestClient

from app.content.loader import ContentLibrary
from app.services import practice as pr
from app.services import srs
from app.services.container import Services

ART = "upi-digital-payments"
SUMMARY = "UPI lets people in India pay by phone, vendors like it, but some still keep cash for safety."


def step(
    client: TestClient, auth: dict[str, str], sid: str, key: str, body: dict[str, Any] | None = None
) -> Any:
    return client.post(f"/api/practice/{sid}/steps/{key}", json=body or {}, headers=auth)


def test_practice_state_machine(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    assert client.get("/api/practice/today", headers=auth).json() is None
    assert client.post("/api/practice", json={"articleId": "nope"}, headers=auth).status_code == 404
    s = client.post("/api/practice", json={"articleId": ART}, headers=auth).json()
    sid = s["id"]
    assert s["current"] == "vocab" and s["articleTitle"].startswith("How UPI")
    assert [x["key"] for x in s["steps"]] == list(pr.STEP_KEYS)
    assert s["steps"][0]["status"] == "active" and s["steps"][1]["status"] == "pending"
    # same article again today -> same session
    assert client.post("/api/practice", json={"articleId": ART}, headers=auth).json()["id"] == sid
    assert client.get("/api/practice/today", headers=auth).json()["id"] == sid

    # out of order
    assert step(client, auth, sid, "read", {"readingMs": 1000}).status_code == 409
    assert client.post(f"/api/practice/{sid}/steps/read/skip", headers=auth).status_code == 409

    r = step(
        client,
        auth,
        sid,
        "vocab",
        {"learning": ["upi-ubiquitous", "upi-surge", "not-here"], "known": ["upi-habit"]},
    ).json()
    assert r["result"] == {"added": 2} and r["session"]["current"] == "phrases"
    assert step(client, auth, sid, "phrases").json()["result"] == {}
    r = step(client, auth, sid, "read", {"readingMs": 30000}).json()
    words = len(services.content.article(ART).body.split())  # type: ignore[union-attr]
    assert r["result"]["wpm"] == round(words / 0.5)
    r = step(client, auth, sid, "comprehension", {"answers": [2, 0, 0, 0]}).json()["result"]
    assert (r["correct"], r["total"], r["score"]) == (3, 4, 75)
    assert r["results"][2] == {
        "id": "upi-q3",
        "correct": False,
        "correctIndex": 1,
        "explanation": "See the article.",
    }
    assert step(client, auth, sid, "summary", {"text": "too short"}).status_code == 422
    r = step(client, auth, sid, "summary", {"text": SUMMARY}).json()
    assert set(r["result"]) == {"score", "feedback", "strengths", "improvements", "betterVersion"}
    assert r["session"]["steps"][4]["score"] == r["result"]["score"]
    # voice: unknown session id -> 404, skip works
    assert step(client, auth, sid, "voice", {"voiceSessionId": "nope"}).status_code == 404
    r = client.post(f"/api/practice/{sid}/steps/voice/skip", headers=auth).json()
    assert r["session"]["steps"][5]["status"] == "skipped" and r["session"]["current"] == "quiz"

    quiz = client.get(f"/api/practice/{sid}/quiz", headers=auth).json()["questions"]
    assert 6 <= len(quiz) <= 8 and all("answer" not in q for q in quiz)
    assert {q["kind"] for q in quiz} >= {"vocab", "phrase"}
    assert client.get(f"/api/practice/{sid}/quiz", headers=auth).json()["questions"] == quiz  # stable
    stored = services.docs.data[pr.PRACTICE][sid]["quiz"]  # type: ignore[attr-defined]
    answers = [{"id": q["id"], "answer": q["answer"]} for q in stored]
    answers[0]["answer"] = (answers[0]["answer"] + 1) % len(stored[0]["options"])  # one wrong
    r = step(client, auth, sid, "quiz", {"answers": answers}).json()["result"]
    assert r["correct"] == len(stored) - 1 and r["total"] == len(stored)
    items = services.docs.data["review"]["user-123"]["items"]  # type: ignore[attr-defined]
    assert f"vocab:{stored[0]['itemId']}" in items  # the missed word is in review

    r = step(client, auth, sid, "game", {"score": 120}).json()
    assert r["session"]["completedAt"] and r["session"]["current"] is None
    prof = client.get("/api/me/profile", headers=auth).json()
    assert prof["streak"]["current"] == 1
    feed = client.get("/api/feed", headers=auth).json()
    assert next(c for c in feed if c["id"] == ART)["completed"] is True
    daily = next(iter(services.docs.data["daily_stats"].values()))  # type: ignore[attr-defined]
    assert daily["practiceDone"] == 1 and daily["articlesRead"] == 1 and daily["quizTotal"] == len(stored)
    # a finished session: a new one starts for the same article
    assert client.post("/api/practice", json={"articleId": ART}, headers=auth).json()["id"] != sid


def test_practice_is_private(client: TestClient, auth: dict[str, str]) -> None:
    from tests.conftest import bearer

    sid = client.post("/api/practice", json={"articleId": ART}, headers=auth).json()["id"]
    assert client.get(f"/api/practice/{sid}", headers=bearer("other", "o@example.com")).status_code == 404
    assert client.post(f"/api/practice/{sid}/steps/nope", json={}, headers=auth).status_code == 404


async def test_voice_step_recorded_by_ws_is_idempotent(
    client: TestClient, services: Services, auth: dict[str, str]
) -> None:
    sid = client.post("/api/practice", json={"articleId": ART}, headers=auth).json()["id"]
    # recorded early (not the current step): kept but not marked
    assert not await pr.record_voice(
        services.docs, sid, "user-123", "v-1", {"turns": 2, "wordsSpoken": 20, "vocabUsed": []}
    )
    doc = services.docs.data[pr.PRACTICE][sid]  # type: ignore[attr-defined]
    for key in ("vocab", "phrases", "read", "comprehension", "summary"):
        doc["steps"][key]["status"] = "done"
    r = step(client, auth, sid, "voice", {"voiceSessionId": "v-1"}).json()
    assert (
        r["result"] == {"turns": 2, "wordsSpoken": 20, "vocabUsed": []} and r["session"]["current"] == "quiz"
    )
    again = step(client, auth, sid, "voice", {"voiceSessionId": "v-1"})
    assert again.status_code == 200 and again.json()["result"]["turns"] == 2


def test_quiz_builder_mix() -> None:
    from tests.test_content import FIXTURES

    content = ContentLibrary.load(str(FIXTURES))
    article = content.article(ART)
    assert article is not None
    due = {
        "vocab:egoist": srs.new_card("vocab:egoist", "vocab", "egoist", "", "", "egoist", today="2000-01-01")
    }
    corrections = [
        {
            "original": "I am knowing him",
            "corrected": "I know him",
            "explanation": "Know is not used in -ing.",
        },
        {"original": "he go", "corrected": "he goes", "explanation": ""},
        {"original": "x y", "corrected": "x z", "explanation": ""},
    ]
    qs = pr.build_quiz(content, article, "seed", due, corrections)
    kinds = [q["kind"] for q in qs]
    assert (
        len(qs) == 8 and kinds.count("fix") == 2 and kinds.count("review") == 1 and kinds.count("phrase") == 2
    )
    fix = next(q for q in qs if q["kind"] == "fix")
    assert fix["options"][fix["answer"]] == "I know him" and "I am knowing him" in fix["options"]
    assert len(set(fix["options"])) == len(fix["options"]) == 3
    assert qs == pr.build_quiz(content, article, "seed", due, corrections)  # deterministic
    results, correct, total = pr.grade_quiz(qs, [{"id": q["id"], "answer": q["answer"]} for q in qs])
    assert correct == total == 8 and all(r["correct"] for r in results)
