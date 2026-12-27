import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings
from app.services.metrics import TurnMetricsStore, percentile


def test_health(client: TestClient) -> None:
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["groqKeys"] == 0
    assert body["storage"] == "memory"
    assert body["ai"] == "mock"


def test_metrics_empty(client: TestClient) -> None:
    body = client.get("/api/metrics").json()
    assert body["turns"]["count"] == 0
    assert body["turns"]["sttMs"]["p50"] is None
    assert body["keyPool"] is None


def test_cors_allows_configured_origin_only(client: TestClient) -> None:
    ok = client.options(
        "/api/topics",
        headers={"Origin": "https://kastu.vercel.app", "Access-Control-Request-Method": "GET"},
    )
    assert ok.headers.get("access-control-allow-origin") == "https://kastu.vercel.app"
    bad = client.options(
        "/api/topics", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"}
    )
    assert bad.headers.get("access-control-allow-origin") is None


def test_percentiles_and_rolling_window() -> None:
    assert percentile([], 50) is None
    assert percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50) == 5
    assert percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95) == 10
    store = TurnMetricsStore(maxlen=3)
    for i in range(5):
        store.record({"totalMs": i * 100, "sttMs": None})
    s = store.summary()
    assert s["count"] == 3 and s["totalTurns"] == 5
    assert s["totalMs"]["p50"] == 300
    assert s["sttMs"]["n"] == 0


def test_production_requires_strong_jwt_secret() -> None:
    with pytest.raises(ValidationError):
        Settings(environment="production", _env_file=None)  # type: ignore[call-arg]
    s = Settings(environment="production", jwt_secret="x" * 40, _env_file=None)  # type: ignore[call-arg]
    assert s.environment == "production"


def test_key_parsing_and_storage_resolution() -> None:
    s = Settings(groq_api_keys=" a, b ,a,", environment="development", _env_file=None)  # type: ignore[call-arg]
    assert s.groq_key_list == ["a", "b"] and not s.use_mocks
    s = Settings(groq_api_keys="", groq_api_key="solo", environment="development", _env_file=None)  # type: ignore[call-arg]
    assert s.groq_key_list == ["solo"]
    s = Settings(environment="development", google_cloud_project="proj", storage_backend="", _env_file=None)  # type: ignore[call-arg]
    assert s.resolved_storage_backend == "firestore"
    s = Settings(environment="development", google_cloud_project="", storage_backend="", _env_file=None)  # type: ignore[call-arg]
    assert s.resolved_storage_backend == "memory"
