from typing import Any

from fastapi.testclient import TestClient

from app.content.loader import load_overrides
from app.services.container import Services
from app.services.learning_admin import suggest_difficulty
from app.services.stats import ItemAnswer, record_items
from tests.test_admin import ADMIN_EMAIL, ADMIN_PASSWORD, admin_client, admin_services, bearer, login  # noqa: F401


def test_suggestion_bands() -> None:
    assert suggest_difficulty(3, 0.95) == 2
    assert suggest_difficulty(3, 0.8) == 3
    assert suggest_difficulty(3, 0.6) == 4
    assert suggest_difficulty(3, 0.3) == 5
    assert suggest_difficulty(1, 0.99) == 1 and suggest_difficulty(5, 0.1) == 5


def admin_headers(client: TestClient) -> dict[str, str]:
    return bearer(login(client, ADMIN_EMAIL, ADMIN_PASSWORD)["token"])


async def test_admin_learning_routes(admin_client: TestClient, admin_services: Services) -> None:  # noqa: F811
    learner = admin_client.post(
        "/api/auth/register", json={"email": "meera@example.com", "password": "secret123"}
    ).json()
    lh = bearer(learner["token"])
    for url in ("/api/admin/learning", "/api/admin/difficulty", "/api/admin/users"):
        assert admin_client.get(url, headers=lh).status_code == 403
    ah = admin_headers(admin_client)

    admin_client.get("/api/me/profile", headers=lh)
    sid = admin_client.post("/api/practice", json={"articleId": "upi-digital-payments"}, headers=lh).json()[
        "id"
    ]
    admin_client.post(f"/api/practice/{sid}/steps/vocab", json={"learning": []}, headers=lh)
    admin_client.get("/api/games/word-sprint/round", headers=lh)

    ov: dict[str, Any] = admin_client.get("/api/admin/learning", headers=ah).json()
    assert ov["users"]["total"] >= 2 and ov["users"]["byPlan"]["free"] >= 1 and ov["users"]["onboarded"] == 0
    assert ov["practice"] == {"started7d": 1, "completed7d": 0, "stepDone": {
        "vocab": 1, "phrases": 0, "read": 0, "comprehension": 0, "summary": 0, "voice": 0, "quiz": 0, "game": 0}}  # fmt: skip
    assert ov["games"] == {"rounds7d": 1}
    assert ov["content"] == {"articles": 2, "lessons": 2, "words": 12, "scenarios": 2}

    # difficulty recalibration
    await record_items(admin_services.docs, [ItemAnswer("candid", "word", True, 1000)] * 19)
    assert admin_client.get("/api/admin/difficulty", headers=ah).json() == []
    await record_items(admin_services.docs, [ItemAnswer("candid", "word", True, 3000)])
    rows = admin_client.get("/api/admin/difficulty?minAttempts=20", headers=ah).json()
    assert rows == [{"itemId": "candid", "kind": "word", "title": "candid", "tag": 3, "attempts": 20, "accuracy": 1.0,
                     "avgMs": 1100, "suggested": 2, "override": None}]  # fmt: skip
    r = admin_client.put("/api/admin/difficulty/candid", json={"difficulty": 2}, headers=ah)
    assert r.status_code == 200 and r.json()["updatedBy"] == ADMIN_EMAIL
    assert admin_client.get("/api/admin/difficulty", headers=ah).json()[0]["override"] == 2
    assert admin_services.content.word("candid").difficulty == 2  # type: ignore[union-attr]
    assert (
        admin_client.put("/api/admin/difficulty/nope", json={"difficulty": 2}, headers=ah).status_code == 404
    )
    assert (
        admin_client.put("/api/admin/difficulty/candid", json={"difficulty": 9}, headers=ah).status_code
        == 422
    )
    # overrides survive a restart (reloaded from content_overrides)
    admin_services.content.set_override("candid", None)
    await load_overrides(admin_services.content, admin_services.docs)
    assert admin_services.content.difficulty("candid") == 2
    admin_client.put("/api/admin/difficulty/candid", json={"difficulty": None}, headers=ah)
    assert admin_services.content.difficulty("candid") == 3

    # users + plans
    found = admin_client.get("/api/admin/users?query=meera", headers=ah).json()
    assert len(found) == 1 and found[0]["email"] == "meera@example.com" and found[0]["role"] == "user"
    assert set(found[0]) == {
        "userId",
        "email",
        "displayName",
        "plan",
        "proUntil",
        "level",
        "role",
        "lastLoginAt",
    }
    uid = learner["userId"]
    r = admin_client.patch(
        f"/api/admin/users/{uid}/plan",
        json={"plan": "pro", "proUntil": "2099-01-01T00:00:00+00:00"},
        headers=ah,
    )
    assert r.status_code == 200
    assert admin_client.get("/api/me/profile", headers=lh).json()["isPro"] is True
    assert (
        admin_client.patch("/api/admin/users/nobody/plan", json={"plan": "pro"}, headers=ah).status_code
        == 404
    )
    assert (
        admin_client.patch(f"/api/admin/users/{uid}/plan", json={"plan": "gold"}, headers=ah).status_code
        == 422
    )
    admin_client.patch(f"/api/admin/users/{uid}/plan", json={"plan": "free"}, headers=ah)
    assert admin_client.get("/api/me/profile", headers=lh).json()["isPro"] is False
