"""Groq service adapters against an httpx MockTransport (request shapes + response parsing)."""

import json

import httpx
import pytest

from app.services.audio import make_wav
from app.services.groq_pool import GroqAPIError, GroqClient, KeyPool
from app.services.llm import GroqGrammarChecker, GroqReplyLLM, parse_corrections
from app.services.stt import GroqWhisperSTT
from app.services.tts import GroqTTS


def client_for(handler) -> GroqClient:  # type: ignore[no-untyped-def]
    return GroqClient(KeyPool(["k1"]), transport=httpx.MockTransport(handler))


async def test_whisper_multipart_request() -> None:
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["path"] = request.url.path
        captured["body"] = request.content
        return httpx.Response(200, json={"text": " I goes to office. "})

    c = client_for(handler)
    stt = GroqWhisperSTT(c, "whisper-large-v3-turbo", "Indian English")
    webm = b"\x1a\x45\xdf\xa3" + b"\x00" * 32
    assert await stt.transcribe(webm) == "I goes to office."
    await c.aclose()
    body = captured["body"]
    assert captured["path"].endswith("/audio/transcriptions")
    assert b'name="model"' in body and b"whisper-large-v3-turbo" in body
    assert b'name="language"' in body and b"\r\n\r\nen\r\n" in body
    assert b'filename="utterance.webm"' in body
    assert b"Indian English" in body


async def test_reply_llm_streams_deltas() -> None:
    sse = (
        "".join(
            f"data: {json.dumps({'choices': [{'delta': {'content': t}}]})}\n\n" for t in ["Hi", " there", "!"]
        )
        + "data: [DONE]\n\n"
    )

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert body["model"] == "qwen/qwen3.8-27b" and body["stream"] is True
        return httpx.Response(200, content=sse.encode(), headers={"content-type": "text/event-stream"})

    c = client_for(handler)
    llm = GroqReplyLLM(c, "qwen/qwen3.8-27b")
    out = [d async for d in llm.stream_reply([{"role": "user", "content": "hi"}])]
    await c.aclose()
    assert "".join(out) == "Hi there!"


async def test_grammar_json_mode() -> None:
    content = json.dumps(
        {
            "corrections": [
                {"original": "I goes", "corrected": "I go", "error_type": "agreement", "explanation": "x"},
                {"original": "same", "corrected": "same", "error_type": "grammar", "explanation": "noop"},
            ]
        }
    )

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert body["response_format"] == {"type": "json_object"}
        assert body["model"] == "openai/gpt-oss-120b"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    c = client_for(handler)
    res = await GroqGrammarChecker(c, "openai/gpt-oss-120b").check("I goes to office daily")
    await c.aclose()
    assert [r.corrected for r in res] == ["I go"]


def test_parse_corrections_is_defensive() -> None:
    assert parse_corrections("not json") == []
    assert parse_corrections({"corrections": "nope"}) == []
    assert parse_corrections([{"original": "a b", "corrected": "a c"}])[0].error_type == "grammar"


async def test_tts_returns_wav_and_rejects_non_wav() -> None:
    wav = make_wav(0.01)

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert body["response_format"] == "wav" and body["voice"] == "hannah"
        return httpx.Response(200, content=wav if body["input"] == "ok" else b"garbage")

    c = client_for(handler)
    tts = GroqTTS(c, "canopylabs/orpheus-v1-english", "hannah")
    assert await tts.synthesize("ok") == wav
    with pytest.raises(GroqAPIError):
        await tts.synthesize("bad")
    await c.aclose()


async def test_reasoning_effort_is_sent_only_when_configured() -> None:
    seen: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"corrections": []}'}}]})

    c = client_for(handler)
    await GroqGrammarChecker(c, "openai/gpt-oss-120b", reasoning_effort="low").check("I goes to office")
    await GroqGrammarChecker(c, "openai/gpt-oss-120b").check("I goes to office")
    await c.aclose()
    assert seen[0]["reasoning_effort"] == "low"
    assert "reasoning_effort" not in seen[1]


def test_overlapping_corrections_keep_the_widest() -> None:
    raw = {
        "corrections": [
            {
                "original": "I am working here since five years",
                "corrected": "I have been working here for five years",
            },
            {"original": "since five years", "corrected": "for five years"},
            {"original": "many vegetable", "corrected": "many vegetables"},
        ]
    }
    out = parse_corrections(raw)
    assert [c.original for c in out] == ["I am working here since five years", "many vegetable"]
