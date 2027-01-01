from datetime import timedelta

from fastapi.testclient import TestClient

from app.core import clock
from app.services.container import Services
from app.services.profiles import advance_streak, is_pro, streak_view
from tests.conftest import bearer


def test_profile_created_on_first_call(client: TestClient, auth: dict[str, str]) -> None:
    p = client.get("/api/me/profile", headers=auth).json()
    assert p["displayName"] == "Asha k"
    assert p["plan"] == "free" and p["isPro"] is False and p["trialAvailable"] is True
    assert p["level"] is None and p["onboarded"] is False and p["onboarding"] is None
    assert p["streak"] == {"current": 0, "longest": 0, "lastDate": None}
    assert p["showInCommunity"] is True
    assert p["limits"] == {
        "freeVoiceSecondsPerDay": 180,
        "voiceSecondsUsedToday": 0,
        "voiceSecondsLeftToday": 180,
    }
    assert p["mcp"] == {"enabled": False, "last4": None}
    assert set(p) >= {"userId", "email", "proUntil"}


def test_patch_profile(client: TestClient, auth: dict[str, str]) -> None:
    r = client.patch(
        "/api/me/profile", json={"displayName": "  Asha   K ", "showInCommunity": False}, headers=auth
    )
    assert r.status_code == 200
    assert r.json()["displayName"] == "Asha K" and r.json()["showInCommunity"] is False
    assert client.patch("/api/me/profile", json={"displayName": " a "}, headers=auth).status_code == 422
    assert client.patch("/api/me/profile", json={"displayName": "x" * 31}, headers=auth).status_code == 422


def test_trial_once(client: TestClient, auth: dict[str, str]) -> None:
    r = client.post("/api/me/trial", headers=auth)
    assert r.status_code == 200
    p = r.json()
    assert p["plan"] == "pro" and p["isPro"] is True and p["trialAvailable"] is False
    until = clock.parse_iso(p["proUntil"])
    assert until is not None and timedelta(days=6) < until - clock.now() <= timedelta(days=7)
    assert client.post("/api/me/trial", headers=auth).status_code == 409


def test_roles_are_pro(client: TestClient, services: Services) -> None:
    p = client.get("/api/me/profile", headers=bearer("dev-1", "dev@kastu.ai", role="developer")).json()
    assert p["isPro"] is True and p["plan"] == "free" and p["trialAvailable"] is False


def test_is_pro_rules() -> None:
    past = (clock.now() - timedelta(days=1)).isoformat()
    future = (clock.now() + timedelta(days=1)).isoformat()
    assert not is_pro({"plan": "pro", "proUntil": past})
    assert is_pro({"plan": "pro", "proUntil": future})
    assert is_pro({"plan": "pro", "proUntil": None})
    assert not is_pro({"plan": "free"})
    assert is_pro({"plan": "free"}, role="admin")


def test_streak_rules() -> None:
    p = {"streak": {"current": 2, "longest": 4, "lastDate": "2027-01-01"}}
    s, changed = advance_streak(p, "2027-01-02")
    assert changed and s == {"current": 3, "longest": 4, "lastDate": "2027-01-02"}
    s, changed = advance_streak({"streak": s}, "2027-01-02")
    assert not changed and s["current"] == 3
    s, _ = advance_streak({"streak": s}, "2027-01-05")
    assert s["current"] == 1 and s["longest"] == 4
    assert (
        streak_view({"streak": {"current": 5, "longest": 5, "lastDate": "2027-01-01"}}, "2027-01-03")[
            "current"
        ]
        == 0
    )
