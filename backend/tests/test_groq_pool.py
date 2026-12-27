import json
import logging

import httpx
import pytest

from app.services.groq_pool import (
    GroqAPIError,
    GroqClient,
    KeyPool,
    NoUsableKeys,
    RateLimited,
    begin_call_stats,
    cooldown_from_headers,
    parse_duration,
)

KEY_A = "gsk_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
KEY_B = "gsk_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"
MODEL = "qwen/qwen3.8-27b"


class FakeClock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


def auth_key(request: httpx.Request) -> str:
    return request.headers["authorization"].removeprefix("Bearer ")


def ok_json(payload: dict) -> httpx.Response:
    return httpx.Response(200, json=payload)


# ----------------------------------------------------------------- parsing


@pytest.mark.parametrize(
    "raw,expected",
    [("30", 30.0), ("1.5", 1.5), ("7.66s", 7.66), ("2m59.56s", 179.56), ("120ms", 0.12), ("1h2m", 3720.0)],
)
def test_parse_duration(raw: str, expected: float) -> None:
    assert parse_duration(raw) == pytest.approx(expected)


def test_parse_duration_garbage() -> None:
    assert parse_duration("soon") is None
    assert parse_duration("") is None


def test_cooldown_prefers_retry_after_then_reset_headers() -> None:
    assert cooldown_from_headers({"retry-after": "12"}, 30) == 12
    assert (
        cooldown_from_headers({"x-ratelimit-reset-requests": "2m", "x-ratelimit-reset-tokens": "5s"}, 30)
        == 120
    )
    assert cooldown_from_headers({}, 30) == 30


# ----------------------------------------------------------------- pool


def test_round_robin() -> None:
    pool = KeyPool([KEY_A, KEY_B])
    ids = [pool.acquire(MODEL).key_id for _ in range(4)]
    assert ids == ["key#1", "key#2", "key#1", "key#2"]


def test_cooldown_is_per_key_and_model_and_expires() -> None:
    clock = FakeClock()
    pool = KeyPool([KEY_A, KEY_B], clock=clock)
    a = pool.acquire(MODEL)
    pool.mark_rate_limited(a, MODEL, 10)
    # key A skipped for this model ...
    assert [pool.acquire(MODEL).key_id for _ in range(3)] == ["key#2"] * 3
    # ... but still usable for a different model
    assert "key#1" in {pool.acquire("whisper-large-v3-turbo").key_id for _ in range(2)}
    clock.t += 11
    assert "key#1" in {pool.acquire(MODEL).key_id for _ in range(2)}


def test_all_cooling_raises_rate_limited_with_soonest_retry() -> None:
    clock = FakeClock()
    pool = KeyPool([KEY_A, KEY_B], clock=clock)
    pool.mark_rate_limited(pool.acquire(MODEL), MODEL, 5)
    pool.mark_rate_limited(pool.acquire(MODEL), MODEL, 20)
    with pytest.raises(RateLimited) as ei:
        pool.acquire(MODEL)
    assert ei.value.retry_after == pytest.approx(5)
    assert pool.stats()["rateLimitedErrors"] == 1


def test_disabled_and_empty_pools() -> None:
    with pytest.raises(NoUsableKeys):
        KeyPool([]).acquire(MODEL)
    pool = KeyPool([KEY_A])
    pool.mark_unauthorized(pool.acquire(MODEL))
    with pytest.raises(NoUsableKeys):
        pool.acquire(MODEL)


def test_stats_use_masked_ids_only() -> None:
    pool = KeyPool([KEY_A, KEY_B])
    blob = json.dumps(pool.stats())
    assert KEY_A not in blob and KEY_B not in blob
    assert [k["id"] for k in pool.stats()["keys"]] == ["key#1", "key#2"]


# ----------------------------------------------------------------- client


async def test_429_fails_over_immediately_and_cools_key(caplog: pytest.LogCaptureFixture) -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        key = auth_key(request)
        seen.append(key)
        if key == KEY_A:
            return httpx.Response(429, headers={"retry-after": "30"}, json={"error": {"message": "rate"}})
        return ok_json({"ok": True})

    clock = FakeClock()
    pool = KeyPool([KEY_A, KEY_B], clock=clock)
    client = GroqClient(pool, transport=httpx.MockTransport(handler))
    stats = begin_call_stats()
    caplog.set_level(logging.DEBUG)
    try:
        assert await client.post_json("chat/completions", MODEL, {}) == {"ok": True}
        assert seen == [KEY_A, KEY_B]
        assert stats.key_switches == 1
        # cooled key is not retried on the next requests
        seen.clear()
        await client.post_json("chat/completions", MODEL, {})
        await client.post_json("chat/completions", MODEL, {})
        assert seen == [KEY_B, KEY_B]
        # after cooldown, key A is back in rotation
        clock.t += 31
        seen.clear()
        await client.post_json("chat/completions", MODEL, {})
        await client.post_json("chat/completions", MODEL, {})
        assert KEY_A in seen
    finally:
        await client.aclose()
    s = pool.stats()
    assert s["keys"][0]["rateLimited"] >= 1
    assert s["keys"][0]["failovers"] >= 1
    assert s["rateLimitedAbsorbed"] >= 1
    assert KEY_A not in caplog.text and KEY_B not in caplog.text


async def test_401_disables_key_and_fails_over() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if auth_key(request) == KEY_A:
            return httpx.Response(401, json={"error": {"message": "invalid key"}})
        return ok_json({"ok": 1})

    pool = KeyPool([KEY_A, KEY_B])
    client = GroqClient(pool, transport=httpx.MockTransport(handler))
    try:
        assert await client.post_json("x", MODEL, {}) == {"ok": 1}
        assert pool.stats()["keys"][0]["disabled"] is True
        assert pool.active_count == 1
    finally:
        await client.aclose()


async def test_all_keys_exhausted_raises_rate_limited() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(429, headers={"retry-after": "7"})

    pool = KeyPool([KEY_A, KEY_B])
    client = GroqClient(pool, transport=httpx.MockTransport(handler))
    try:
        with pytest.raises(RateLimited) as ei:
            await client.post_json("x", MODEL, {})
        assert calls == 2
        assert 0 < ei.value.retry_after <= 7
        # subsequent call fails fast without hitting the network
        with pytest.raises(RateLimited):
            await client.post_json("x", MODEL, {})
        assert calls == 2
    finally:
        await client.aclose()


async def test_non_retryable_error_raises_api_error() -> None:
    pool = KeyPool([KEY_A, KEY_B])
    client = GroqClient(
        pool, transport=httpx.MockTransport(lambda r: httpx.Response(400, json={"error": {"message": "bad"}}))
    )
    try:
        with pytest.raises(GroqAPIError) as ei:
            await client.post_json("x", MODEL, {})
        assert ei.value.status == 400
    finally:
        await client.aclose()


async def test_5xx_retried_once_on_next_key() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(auth_key(request))
        return httpx.Response(503) if len(seen) == 1 else ok_json({"ok": 1})

    client = GroqClient(KeyPool([KEY_A, KEY_B]), transport=httpx.MockTransport(handler))
    try:
        assert await client.post_json("x", MODEL, {}) == {"ok": 1}
        assert seen == [KEY_A, KEY_B]
    finally:
        await client.aclose()


async def test_stream_sse_fails_over_and_parses() -> None:
    sse = (
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'
        ": keep-alive\n\n"
        'data: {"choices":[{"delta":{"content":" there."}}]}\n\n'
        "data: [DONE]\n\n"
    )

    def handler(request: httpx.Request) -> httpx.Response:
        if auth_key(request) == KEY_A:
            return httpx.Response(429, headers={"retry-after": "3"})
        assert json.loads(request.content)["stream"] is True
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=sse.encode())

    client = GroqClient(KeyPool([KEY_A, KEY_B]), transport=httpx.MockTransport(handler))
    try:
        out = []
        async with client.stream_sse("chat/completions", MODEL, {"messages": []}) as events:
            async for ev in events:
                out.append(ev["choices"][0]["delta"]["content"])
        assert "".join(out) == "Hello there."
    finally:
        await client.aclose()


async def test_model_terms_error_parks_key_for_that_model_only() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        model = json.loads(request.content)["model"]
        if auth_key(request) == KEY_A and model == "tts-model":
            return httpx.Response(
                400, json={"error": {"message": "accept terms", "code": "model_terms_required"}}
            )
        return ok_json({"ok": model})

    pool = KeyPool([KEY_A, KEY_B])
    client = GroqClient(pool, transport=httpx.MockTransport(handler))
    try:
        for _ in range(3):
            assert await client.post_json("x", "tts-model", {}) == {"ok": "tts-model"}
        key_a = pool.stats()["keys"][0]
        assert key_a["disabled"] is False and "tts-model" in key_a["coolingModels"]
        assert key_a["errors"] == 1  # parked after the first failure, not retried every call
        # the same key still serves other models
        pool._next = 0
        assert await client.post_json("x", MODEL, {}) == {"ok": MODEL}
    finally:
        await client.aclose()
