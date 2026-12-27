"""Usage capture in GroqClient, quota headers, pricing math, daily rollups + flush."""

import json
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

from app.core.pricing import DEFAULT_PRICING, firestore_cost, load_pricing, model_cost
from app.services.audio import make_wav
from app.services.groq_pool import GroqClient, KeyPool, parse_ratelimit_headers
from app.services.llm import GroqGrammarChecker, GroqReplyLLM
from app.services.storage import FirestoreRepository, MemoryRepository, day_usage_from_doc
from app.services.stt import GroqWhisperSTT
from app.services.tts import GroqTTS
from app.services.usage import DayUsage, UsageRecorder, model_slug

CHAT = "qwen/qwen3.8-27b"
GRAMMAR = "openai/gpt-oss-120b"
STT = "whisper-large-v3-turbo"
TTS = "canopylabs/orpheus-v1-english"
WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 32

QUOTA_HEADERS = {
    "x-ratelimit-limit-requests": "100",
    "x-ratelimit-remaining-requests": "69",
    "x-ratelimit-limit-tokens": "1200",
    "x-ratelimit-remaining-tokens": "1155",
    "x-ratelimit-reset-requests": "3h36m0s",
    "x-ratelimit-reset-tokens": "2.25s",
}


class Clock:
    def __init__(self, t: datetime) -> None:
        self.t = t

    def __call__(self) -> datetime:
        return self.t


def m(du: DayUsage, kind: str, model: str, field: str) -> float:
    return du.get(f"m.{model_slug(kind, model)}.{field}")


# ----------------------------------------------------------------- capture per kind


def groq_handler(seen: list[dict[str, Any]]):  # type: ignore[no-untyped-def]
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/audio/transcriptions"):
            seen.append({"path": path, "body": request.content})
            return httpx.Response(200, json={"text": "I goes", "duration": 3.2, "segments": []})
        body = json.loads(request.content)
        seen.append({"path": path, "body": body})
        if path.endswith("/audio/speech"):
            return httpx.Response(200, content=make_wav(0.01), headers=QUOTA_HEADERS)
        if body.get("stream"):
            sse = (
                'data: {"choices":[{"delta":{"content":"Nice."}}]}\n\n'
                'data: {"choices":[],"x_groq":{"usage":{"prompt_tokens":120,"completion_tokens":9}}}\n\n'
                "data: [DONE]\n\n"
            )
            return httpx.Response(200, content=sse.encode(), headers={"content-type": "text/event-stream"})
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": '{"corrections": []}'}}],
                "usage": {"prompt_tokens": 300, "completion_tokens": 40},
            },
        )

    return handler


async def test_usage_captured_for_every_kind() -> None:
    seen: list[dict[str, Any]] = []
    usage = UsageRecorder()
    pool = KeyPool(["k1"])
    c = GroqClient(pool, transport=httpx.MockTransport(groq_handler(seen)), usage=usage)
    try:
        assert await GroqWhisperSTT(c, STT, "p").transcribe(WEBM) == "I goes"
        out = [d async for d in GroqReplyLLM(c, CHAT).stream_reply([{"role": "user", "content": "hi"}])]
        assert out == ["Nice."]
        await GroqGrammarChecker(c, GRAMMAR).check("I goes to office")
        await GroqTTS(c, TTS, "hannah").synthesize("Hello there!")
    finally:
        await c.aclose()

    assert b"verbose_json" in seen[0]["body"]
    assert seen[1]["body"]["stream_options"] == {"include_usage": True}

    du = usage.unflushed()[next(iter(usage.unflushed()))]
    assert du.get("groqRequests") == 4
    assert m(du, "stt", STT, "audioSeconds") == pytest.approx(3.2)
    assert m(du, "stt", STT, "billedAudioSeconds") == 10  # Groq's 10 s minimum
    assert m(du, "chat", CHAT, "inputTokens") == 120 and m(du, "chat", CHAT, "outputTokens") == 9
    assert m(du, "grammar", GRAMMAR, "inputTokens") == 300 and m(du, "grammar", GRAMMAR, "outputTokens") == 40
    assert m(du, "tts", TTS, "chars") == len("Hello there!")
    assert du.get("inputTokens") == 420 and du.get("ttsChars") == 12
    for kind, model in (("stt", STT), ("chat", CHAT), ("grammar", GRAMMAR), ("tts", TTS)):
        assert m(du, kind, model, "requests") == 1
        assert m(du, kind, model, "latencyCount") == 1
        assert du.models[model_slug(kind, model)] == {"model": model, "kind": kind}

    # quota snapshot from the TTS response headers, per (key, model)
    q = pool.stats()["keys"][0]["quota"][TTS]
    assert q["limitRequests"] == 100 and q["remainingRequests"] == 69
    assert q["limitTokens"] == 1200 and q["remainingTokens"] == 1155
    reset = datetime.fromisoformat(q["resetAt"]) - datetime.now(UTC)
    assert timedelta(hours=3, minutes=35) < reset <= timedelta(hours=3, minutes=36)


async def test_stream_usage_from_top_level_usage_and_early_close() -> None:
    sse = (
        'data: {"choices":[{"delta":{"content":"A."}}]}\n\n'
        'data: {"choices":[{"delta":{"content":" B."}}]}\n\n'
        'data: {"choices":[],"usage":{"prompt_tokens":50,"completion_tokens":4}}\n\n'
        "data: [DONE]\n\n"
    )

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=sse.encode(), headers={"content-type": "text/event-stream"})

    usage = UsageRecorder()
    c = GroqClient(KeyPool(["k1"]), transport=httpx.MockTransport(handler), usage=usage)
    try:
        async with c.stream_sse("chat/completions", CHAT, {"messages": []}) as events:
            async for _ in events:
                pass
            assert events.usage == {"input_tokens": 50, "output_tokens": 4}
        # barge-in: closing before the usage chunk still records the request (no tokens)
        async with c.stream_sse("chat/completions", CHAT, {"messages": []}) as events:
            async for _ in events:
                break
    finally:
        await c.aclose()
    du = next(iter(usage.unflushed().values()))
    assert m(du, "chat", CHAT, "requests") == 2
    assert m(du, "chat", CHAT, "inputTokens") == 50


async def test_429_and_failover_are_recorded() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.headers["authorization"].endswith("A"):
            return httpx.Response(429, headers={"retry-after": "5", **QUOTA_HEADERS})
        return httpx.Response(200, json={"ok": 1})

    usage = UsageRecorder()
    pool = KeyPool(["A", "B"])
    c = GroqClient(pool, transport=httpx.MockTransport(handler), usage=usage)
    try:
        assert await c.post_json("chat/completions", GRAMMAR, {}, kind="grammar") == {"ok": 1}
    finally:
        await c.aclose()
    du = next(iter(usage.unflushed().values()))
    assert du.get("groqRequests") == 2 and du.get("rateLimited429") == 1 and du.get("failovers") == 1
    assert m(du, "grammar", GRAMMAR, "rateLimited429") == 1
    assert m(du, "grammar", GRAMMAR, "latencyCount") == 1  # only the successful attempt
    # the 429 response's headers still updated key#1's quota
    assert pool.stats()["keys"][0]["quota"][GRAMMAR]["remainingRequests"] == 69


def test_parse_ratelimit_headers() -> None:
    now = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)
    q = parse_ratelimit_headers(QUOTA_HEADERS, now)
    assert q["limitRequests"] == 100 and q["remainingTokens"] == 1155
    assert q["resetAt"] == "2026-12-27T15:36:00+00:00"
    assert q["resetTokensAt"] == "2026-12-27T12:00:02.250000+00:00"
    assert parse_ratelimit_headers({}, now) == {}
    assert parse_ratelimit_headers({"x-ratelimit-remaining-requests": "junk"}, now) == {}


# ----------------------------------------------------------------- pricing


def test_cost_math() -> None:
    p = load_pricing("")
    assert model_cost(p, CHAT, input_tokens=1e6, output_tokens=1e6) == pytest.approx(0.80 + 4.00)
    assert model_cost(p, GRAMMAR, input_tokens=2e6, output_tokens=1e6) == pytest.approx(0.66 + 0.71)
    assert model_cost(p, STT, billed_audio_seconds=3600) == pytest.approx(0.04)
    assert model_cost(p, TTS, chars=500_000) == pytest.approx(11.0)
    assert model_cost(p, "some/unknown-model", input_tokens=1e6) is None

    listed, billed = firestore_cost(p, reads=150_000, writes=20_000)
    assert listed == pytest.approx(0.045 + 0.018)
    assert billed == pytest.approx(0.03)  # 100k reads over the 50k free quota; writes within quota

    o = load_pricing('{"models": {"qwen/qwen3.8-27b": {"input_per_mtok": 1.0}}, "groqFreeTier": false}')
    assert o["models"][CHAT] == {"input_per_mtok": 1.0, "output_per_mtok": 4.0}
    assert o["groqFreeTier"] is False and o["models"][STT] == DEFAULT_PRICING["models"][STT]
    assert load_pricing("[not json") == DEFAULT_PRICING


# ----------------------------------------------------------------- rollups + flush


async def test_daily_rollup_flush_and_skip() -> None:
    clock = Clock(datetime(2026, 12, 27, 23, 59, tzinfo=UTC))
    usage = UsageRecorder(clock=clock)
    repo = MemoryRepository()
    assert await usage.flush(repo) == 0 and repo.ops.writes == 0  # nothing changed -> no write

    usage.session_started("u1", "daily-life")
    usage.turn_completed("u1", "daily-life", tts_fallbacks=1, error_types=["tense", "Tense", "article"])
    usage.record_call("chat", CHAT, "key#1", "ok", 200, input_tokens=10, output_tokens=5)
    clock.t += timedelta(minutes=2)  # past midnight -> second day doc
    usage.turn_completed("u2", "travel-adventure", reply_fallback=True)

    assert await usage.flush(repo) == 2
    assert repo.ops.writes == 2
    d1, d2 = repo.usage_daily["2026-12-27"], repo.usage_daily["2026-12-28"]
    assert d1.get("turns") == 1 and d1.get("corrections") == 3 and d1.get("errorTypes.tense") == 2
    assert d1.get("ttsFallbacks") == 1 and d1.active_users == {"u1"}
    assert d1.get("topics.daily-life.turns") == 1
    assert d2.get("replyFallbacks") == 1 and d2.active_users == {"u2"}
    assert usage.unflushed() == {}

    # only the piggybacked storage-op delta is pending -> still no write
    assert await usage.flush(repo) == 0 and repo.ops.writes == 2

    usage.turn_completed("u1", "travel-adventure")
    assert await usage.flush(repo) == 1
    d2 = repo.usage_daily["2026-12-28"]
    assert d2.get("turns") == 2 and d2.active_users == {"u1", "u2"}
    assert d2.get("fs.writes") == 2  # the first flush's two writes, reported by the next flush


async def test_failed_flush_keeps_counters() -> None:
    class Broken(MemoryRepository):
        async def apply_usage(self, date: str, usage: DayUsage) -> None:
            raise RuntimeError("firestore down")

    usage = UsageRecorder()
    usage.turn_completed("u1", "daily-life")
    assert await usage.flush_safely(Broken()) == 0
    assert next(iter(usage.unflushed().values())).get("turns") == 1
    repo = MemoryRepository()
    assert await usage.flush(repo) == 1
    assert next(iter(repo.usage_daily.values())).get("turns") == 1


async def test_firestore_apply_usage_is_one_merge_write_with_transforms() -> None:
    from google.cloud.firestore_v1.transforms import ArrayUnion, Increment

    calls: list[tuple[str, str, dict[str, Any], bool]] = []

    class Doc:
        def __init__(self, col: str, doc_id: str) -> None:
            self.col, self.doc_id = col, doc_id

        async def set(self, data: dict[str, Any], merge: bool = False) -> None:
            calls.append((self.col, self.doc_id, data, merge))

    class Col:
        def __init__(self, name: str) -> None:
            self.name = name

        def document(self, doc_id: str) -> Doc:
            return Doc(self.name, doc_id)

    class DB:
        def collection(self, name: str) -> Col:
            return Col(name)

    repo = FirestoreRepository(None, client=DB())
    du = DayUsage()
    du.inc("turns", 3)
    du.inc(f"m.{model_slug('stt', STT)}.audioSeconds", 2.5)
    du.models[model_slug("stt", STT)] = {"model": STT, "kind": "stt"}
    du.active_users = {"u2", "u1"}
    await repo.apply_usage("2026-12-27", du)

    assert len(calls) == 1 and repo.ops.writes == 1
    col, doc_id, data, merge = calls[0]
    assert (col, doc_id, merge) == ("usage_daily", "2026-12-27", True)
    assert isinstance(data["turns"], Increment) and data["turns"].value == 3
    inc = data["m"]["stt__whisper-large-v3-turbo"]["audioSeconds"]
    assert isinstance(inc, Increment) and inc.value == 2.5
    assert isinstance(data["activeUsers"], ArrayUnion) and list(data["activeUsers"].values) == ["u1", "u2"]

    # reading the doc back (as Firestore returns it) yields the same flat counters
    stored = {
        "date": "2026-12-27",
        "turns": 3,
        "m": {"stt__whisper-large-v3-turbo": {"audioSeconds": 2.5}},
        "models": data["models"],
        "activeUsers": ["u1", "u2"],
    }
    back = day_usage_from_doc(stored)
    assert back.counters == du.counters and back.active_users == du.active_users
    assert back.models == du.models
