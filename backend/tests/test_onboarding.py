from typing import Any

from fastapi.testclient import TestClient

from app.services import onboarding as ob
from app.services.container import Services


def test_staircase_rules() -> None:
    assert ob.next_difficulty(2, True) == 3 and ob.next_difficulty(5, True) == 5
    assert ob.next_difficulty(2, False) == 1 and ob.next_difficulty(1, False) == 1
    assert ob.vocab_level([]) == 1
    answers = [
        {"difficulty": d, "correct": c}
        for d, c in [(2, True), (3, True), (4, False), (3, True), (4, True), (5, True)]
    ]
    assert ob.vocab_level(answers) == 4  # last four correct: 3, 3, 4, 5 -> 3.75
    assert ob.final_level(3, None, None) == 3
    assert ob.final_level(3, 100, None) == 4  # (0.4*3 + 0.3*5) / 0.7 = 3.86
    assert ob.final_level(2, 20, 20) == 1  # writing/speaking clamp to level 1
    assert ob.wpm(200, 60000) == 200


def answer_all(
    client: TestClient, auth: dict[str, str], services: Services, right: bool
) -> tuple[str, dict[str, Any]]:
    r = client.post("/api/onboarding/start", headers=auth).json()
    attempt_id, q = r["attemptId"], r["question"]
    assert q["difficulty"] == 2 and q["index"] == 0 and q["total"] == 10 and q["timeLimitSec"] == 20
    assert len(q["options"]) == 4 and "answer" not in q
    difficulties = [q["difficulty"]]
    last: dict[str, Any] = {}
    for _ in range(10):
        pending = dict(services.docs.data[ob.ATTEMPTS][attempt_id]["vocab"]["pending"])  # type: ignore[attr-defined]
        choice = pending["answer"] if right else (pending["answer"] + 1) % 4
        last = client.post(
            f"/api/onboarding/{attempt_id}/vocab",
            json={"questionId": q["id"], "choice": choice, "elapsedMs": 1500},
            headers=auth,
        ).json()
        assert last["correct"] is right and last["correctIndex"] == pending["answer"]
        if last["next"] is None:
            break
        q = last["next"]
        difficulties.append(q["difficulty"])
    assert last["next"] is None
    return attempt_id, {"last": last, "difficulties": difficulties}


def test_onboarding_flow_all_correct(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    attempt_id, info = answer_all(client, auth, services, right=True)
    assert info["difficulties"][:4] == [2, 3, 4, 5]
    last = info["last"]
    answers = services.docs.data[ob.ATTEMPTS][attempt_id]["vocab"]["answers"]  # type: ignore[attr-defined]
    level = ob.vocab_level(answers)
    assert last["vocabLevel"] == level >= 3  # the fixture runs out of level-5 words
    assert last["reading"]["articleId"] == "remote-work-tips"  # closest to level >= 3
    assert last["reading"]["wordCount"] > 0 and last["reading"]["body"]

    url = f"/api/onboarding/{attempt_id}"
    assert client.post(f"{url}/vocab", json={"questionId": "x", "choice": 0}, headers=auth).status_code == 409
    assert (
        client.post(
            f"{url}/reading", json={"readingMs": 30000, "summary": "too short"}, headers=auth
        ).status_code
        == 422
    )
    summary = "Working from home needs discipline, a dedicated corner, deliberate breaks and a steady routine every day."
    rd = client.post(f"{url}/reading", json={"readingMs": 15000, "summary": summary}, headers=auth).json()
    assert rd["wpm"] > 0 and 0 <= rd["writing"]["score"] <= 100 and rd["writing"]["strengths"]

    res = client.post(f"{url}/finish", json={"skipSpeaking": True}, headers=auth).json()
    assert (
        res["vocabLevel"] == level
        and res["speakingScore"] is None
        and res["writingScore"] == rd["writing"]["score"]
    )
    assert res["level"] == ob.final_level(level, rd["writing"]["score"], None)
    assert res["readingWpm"] == rd["wpm"] and res["summary"]
    prof = client.get("/api/me/profile", headers=auth).json()
    assert prof["onboarded"] is True and prof["level"] == res["level"]
    assert prof["onboarding"]["attemptId"] == attempt_id


def test_onboarding_all_wrong_and_timeouts(
    client: TestClient, services: Services, auth: dict[str, str]
) -> None:
    attempt_id, info = answer_all(client, auth, services, right=False)
    assert info["difficulties"][:3] == [2, 1, 1]
    assert info["last"]["vocabLevel"] == 1
    res = client.post(f"/api/onboarding/{attempt_id}/finish", headers=auth).json()
    assert res["level"] == 1


def test_timeout_counts_as_wrong(client: TestClient, auth: dict[str, str]) -> None:
    r = client.post("/api/onboarding/start", headers=auth).json()
    out = client.post(
        f"/api/onboarding/{r['attemptId']}/vocab",
        json={"questionId": r["question"]["id"], "choice": None, "elapsedMs": 20000},
        headers=auth,
    ).json()
    assert out["correct"] is False and out["next"]["difficulty"] == 1


def test_attempt_is_private(client: TestClient, auth: dict[str, str]) -> None:
    from tests.conftest import bearer

    r = client.post("/api/onboarding/start", headers=auth).json()
    other = bearer("someone-else", "x@example.com")
    assert client.post(f"/api/onboarding/{r['attemptId']}/finish", headers=other).status_code == 404
    assert client.post(f"/api/onboarding/{r['attemptId']}/finish", headers=auth).status_code == 409
