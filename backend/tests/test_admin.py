"""Admin role, guard and the /api/admin/overview contract shape."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.security import create_access_token, decode_access_token
from app.main import create_app
from app.services.container import Services
from app.services.llm import MockGrammarChecker, MockReplyLLM
from app.services.storage import DEV_USER_ID, MemoryRepository, seed_admin_user
from app.services.stt import MockSTT
from app.services.tts import MockTTS

ADMIN_EMAIL = "admin@kastu.ai"
ADMIN_PASSWORD = "admin-password-123"
WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 64

KPI_KEYS = {
    "totalUsers", "newUsers", "activeUsersToday", "activeUsersRange", "sessions", "turns",
    "avgSessionSeconds", "avgTurnsPerSession", "corrections", "correctionsPerTurn", "costUsd",
    "billedUsd", "costPerTurnUsd", "inputTokens", "outputTokens", "sttAudioSeconds", "ttsChars",
    "groqRequests", "rateLimited429", "failovers", "ttsFallbacks", "replyFallbacks",
}  # fmt: skip
DAILY_KEYS = {
    "date", "activeUsers", "newUsers", "sessions", "turns", "inputTokens", "outputTokens", "ttsChars",
    "sttAudioSeconds", "groqRequests", "rateLimited429", "costUsd",
}  # fmt: skip
MODEL_KEYS = {
    "model", "kind", "requests", "errors", "rateLimited429", "inputTokens", "outputTokens",
    "audioSeconds", "chars", "costUsd", "avgLatencyMs",
}  # fmt: skip


@pytest.fixture
def admin_services() -> Services:
    settings = get_settings().model_copy(
        update={"admin_password": ADMIN_PASSWORD, "admin_email": ADMIN_EMAIL}
    )
    return Services(
        settings=settings,
        repo=MemoryRepository(),
        stt=MockSTT(),
        llm=MockReplyLLM(),
        grammar=MockGrammarChecker(),
        tts=MockTTS(),
    )


@pytest.fixture
def admin_client(admin_services: Services) -> Iterator[TestClient]:
    with TestClient(create_app(admin_services)) as c:
        yield c


def login(client: TestClient, email: str, password: str) -> dict[str, Any]:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_admin_seeded_role_in_login_jwt_and_me(admin_client: TestClient) -> None:
    body = login(admin_client, ADMIN_EMAIL, ADMIN_PASSWORD)
    assert body["role"] == "admin"
    assert decode_access_token(body["token"])["role"] == "admin"  # type: ignore[index]
    me = admin_client.get("/api/auth/me", headers=bearer(body["token"])).json()
    assert me == {"userId": body["userId"], "email": ADMIN_EMAIL, "role": "admin"}

    demo = login(admin_client, "dev@kastu.ai", "Password123!")
    assert demo["role"] == "developer"


def test_admin_guard(admin_client: TestClient, admin_services: Services) -> None:
    url = "/api/admin/overview"
    assert admin_client.get(url).status_code == 401
    assert admin_client.get(url, headers=bearer("junk")).status_code == 401

    r = admin_client.post(
        "/api/auth/register", json={"email": "learner@example.com", "password": "secret123"}
    )
    user = r.json()
    assert user["role"] == "user"
    assert admin_client.get(url, headers=bearer(user["token"])).status_code == 403

    # a forged/stale "admin" claim is not enough: storage says "user"
    forged = create_access_token({"sub": user["userId"], "email": "learner@example.com", "role": "admin"})
    assert admin_client.get(url, headers=bearer(forged)).status_code == 403

    # the public demo account is never admin, even if its stored role were changed
    demo = login(admin_client, "dev@kastu.ai", "Password123!")
    assert admin_client.get(url, headers=bearer(demo["token"])).status_code == 403
    repo = admin_services.repo
    assert isinstance(repo, MemoryRepository)
    repo.users[DEV_USER_ID] = repo.users[DEV_USER_ID].model_copy(update={"role": "admin"})
    assert admin_client.get(url, headers=bearer(demo["token"])).status_code == 403

    admin = login(admin_client, ADMIN_EMAIL, ADMIN_PASSWORD)
    assert admin_client.get(url, headers=bearer(admin["token"])).status_code == 200
    assert admin_client.get(url + "?days=0", headers=bearer(admin["token"])).status_code == 422
    assert admin_client.get(url + "?days=91", headers=bearer(admin["token"])).status_code == 422


async def test_seed_admin_does_not_promote_someone_elses_account() -> None:
    from app.core.security import hash_password
    from app.services.storage import User, now_iso

    repo = MemoryRepository()
    ts = now_iso()
    squatter = User(
        userId="u-1", email=ADMIN_EMAIL, passwordHash=await hash_password("other-pass-1234"),
        createdAt=ts, lastLoginAt=ts,
    )  # fmt: skip
    await repo.create_user(squatter)
    assert await seed_admin_user(repo, ADMIN_EMAIL, ADMIN_PASSWORD) is False
    assert repo.users["u-1"].role == "user"
    assert await seed_admin_user(repo, "dev@kastu.ai", ADMIN_PASSWORD, demo_email="dev@kastu.ai") is False
    assert await seed_admin_user(repo, "x@kastu.ai", "short") is False
    assert await seed_admin_user(repo, "boss@kastu.ai", ADMIN_PASSWORD) is True
    boss = await repo.get_user_by_email("boss@kastu.ai")
    assert boss is not None and boss.role == "admin"


def test_overview_shape_and_live_merge(admin_client: TestClient, admin_services: Services) -> None:
    # one voice session with one turn, plus a registration -> visible before any flush
    reg = admin_client.post("/api/auth/register", json={"email": "a@example.com", "password": "secret123"})
    uid, token = reg.json()["userId"], reg.json()["token"]
    with admin_client.websocket_connect(f"/ws/{uid}?token={token}") as ws:
        ws.send_json({"type": "session_start", "topic": "travel-adventure", "sessionId": "s-1"})
        ws.receive_json()
        ws.send_bytes(WEBM)
        ws.receive_json()
        ws.send_json({"type": "utterance_end"})
        while True:
            msg = ws.receive()
            if msg.get("text") and '"session_summary"' in msg["text"]:
                break
            if msg.get("text") and '"turn_metrics"' in msg["text"]:
                ws.send_json({"type": "session_end"})
    admin_services.usage.record_call(
        "chat", "qwen/qwen3.8-27b", "key#1", "ok", 250, input_tokens=1000, output_tokens=100
    )
    admin_services.usage.record_call("tts", "canopylabs/orpheus-v1-english", "key#1", "429", 30)

    admin = login(admin_client, ADMIN_EMAIL, ADMIN_PASSWORD)
    body = admin_client.get("/api/admin/overview?days=7", headers=bearer(admin["token"])).json()

    assert set(body) >= {
        "generatedAt", "liveSince", "range", "kpis", "daily", "byModel", "costBreakdown", "latency",
        "keys", "topics", "errorTypes", "storage", "pricing",
    }  # fmt: skip
    assert body["range"]["days"] == 7 and len(body["daily"]) == 7
    assert body["daily"][-1]["date"] == body["range"]["to"]
    assert set(body["kpis"]) == KPI_KEYS
    assert all(set(d) == DAILY_KEYS for d in body["daily"])
    assert body["byModel"] and all(set(r) == MODEL_KEYS for r in body["byModel"])
    assert all({"item", "category", "costUsd", "billedUsd", "note"} <= set(c) for c in body["costBreakdown"])
    assert {c["category"] for c in body["costBreakdown"]} >= {"llm", "tts", "database", "compute"}
    lat = body["latency"]
    assert lat["count"] == 1
    assert set(lat) == {"count", "sttMs", "llmFirstTokenMs", "firstAudioMs", "grammarMs", "totalMs"}
    assert set(lat["totalMs"]) == {"p50", "p95"}
    assert body["keys"] == []  # mock mode: no key pool
    assert {"topic", "title", "sessions", "turns"} <= set(body["topics"][0])
    assert body["storage"]["backend"] == "memory"
    assert {"source", "checkedAt", "freeTier"} <= set(body["pricing"])

    k = body["kpis"]
    assert k["totalUsers"] == 3  # demo + admin + a@example.com
    assert k["newUsers"] == 1 and k["sessions"] == 1 and k["turns"] == 1
    assert k["activeUsersToday"] == 1 and k["activeUsersRange"] == 1
    assert k["corrections"] == 1 and k["correctionsPerTurn"] == 1
    assert k["groqRequests"] == 2 and k["rateLimited429"] == 1
    chat_cost = 1000 / 1e6 * 0.80 + 100 / 1e6 * 4.00
    assert k["costUsd"] == pytest.approx(chat_cost, abs=1e-6)
    assert k["billedUsd"] == 0  # free tier; storage ops are far below the free quota
    assert body["topics"][0]["topic"] == "travel-adventure" and body["topics"][0]["sessions"] == 1
    assert body["errorTypes"] == [{"errorType": "tense", "count": 1}]
    chat = next(r for r in body["byModel"] if r["kind"] == "chat")
    assert chat["avgLatencyMs"] == 250 and chat["inputTokens"] == 1000

    # flush, then the same numbers come from the persisted day doc (+ nothing unflushed)
    import asyncio

    asyncio.run(admin_services.usage.flush(admin_services.repo))
    again = admin_client.get("/api/admin/overview?days=7", headers=bearer(admin["token"])).json()
    assert again["kpis"]["turns"] == 1 and again["kpis"]["groqRequests"] == 2
    assert again["kpis"]["costUsd"] == k["costUsd"]  # memory backend: storage ops cost nothing
    assert again["storage"]["writes"] >= 1


def test_usage_flushed_on_shutdown(admin_services: Services) -> None:
    with TestClient(create_app(admin_services)) as c:
        c.post("/api/auth/register", json={"email": "b@example.com", "password": "secret123"})
    repo = admin_services.repo
    assert isinstance(repo, MemoryRepository)
    assert sum(d.get("newUsers") for d in repo.usage_daily.values()) == 1
    assert sum(d.get("httpRequests") for d in repo.usage_daily.values()) >= 1
