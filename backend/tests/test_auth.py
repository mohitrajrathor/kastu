from fastapi.testclient import TestClient

from app.core.security import decode_access_token
from app.services.container import Services
from app.services.storage import DEV_USER_ID, MemoryRepository


def test_register_login_me(client: TestClient, services: Services) -> None:
    r = client.post("/api/auth/register", json={"email": "Asha@Example.com", "password": "secret123"})
    assert r.status_code == 201
    body = r.json()
    assert set(body) == {"userId", "token", "expiresIn", "role"}
    assert body["role"] == "user"
    assert decode_access_token(body["token"])["sub"] == body["userId"]  # type: ignore[index]

    repo = services.repo
    assert isinstance(repo, MemoryRepository)
    stored = repo.users[body["userId"]]
    assert stored.email == "asha@example.com"
    assert stored.passwordHash.startswith("$2") and "secret123" not in stored.passwordHash

    r = client.post("/api/auth/login", json={"email": "asha@example.com", "password": "secret123"})
    assert r.status_code == 200
    token = r.json()["token"]
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200 and me.json()["userId"] == body["userId"]
    assert client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"}).status_code == 200


def test_duplicate_and_bad_credentials(client: TestClient) -> None:
    payload = {"email": "dup@example.com", "password": "secret123"}
    assert client.post("/api/auth/register", json=payload).status_code == 201
    assert client.post("/api/auth/register", json=payload).status_code == 400
    assert client.post("/api/auth/login", json={**payload, "password": "wrongpass"}).status_code == 401
    assert (
        client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "x"}).status_code
        == 401
    )
    assert (
        client.post("/api/auth/register", json={"email": "s@example.com", "password": "short"}).status_code
        == 422
    )


def test_me_requires_valid_token(client: TestClient) -> None:
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer junk"}).status_code == 401


def test_demo_user_seeded_and_can_log_in(client: TestClient) -> None:
    r = client.post("/api/auth/login", json={"email": "dev@kastu.ai", "password": "Password123!"})
    assert r.status_code == 200
    assert r.json()["userId"] == DEV_USER_ID


def test_topics(client: TestClient) -> None:
    topics = client.get("/api/topics").json()
    assert {t["id"] for t in topics} >= {"daily-life", "travel-adventure"}
    assert all(t["promptContext"] for t in topics)
