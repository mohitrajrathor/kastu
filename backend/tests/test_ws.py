from typing import Any

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.core.config import get_settings
from app.main import create_app
from app.services.container import Services
from app.services.storage import MemoryRepository

WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 64


def recv(ws: Any) -> dict[str, Any] | bytes:
    msg = ws.receive()
    if msg.get("bytes") is not None:
        return msg["bytes"]
    import json

    return json.loads(msg["text"])


def collect_turn(ws: Any) -> list[dict[str, Any] | bytes]:
    events: list[dict[str, Any] | bytes] = []
    seen_metrics = False
    for _ in range(100):
        ev = recv(ws)
        events.append(ev)
        if isinstance(ev, dict):
            if ev["type"] == "turn_metrics":
                seen_metrics = True
            if ev["type"] == "error":
                return events
            if seen_metrics and ev["type"] == "voice_state" and ev["state"] == "IDLE":
                return events
    raise AssertionError("turn did not complete")


def types(events: list[dict[str, Any] | bytes]) -> list[str]:
    return ["<wav>" if isinstance(e, bytes) else e["type"] for e in events]


def test_rejects_missing_or_wrong_token(client: TestClient, user_token: tuple[str, str]) -> None:
    uid, token = user_token
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/{uid}"):
            pass
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/someone-else?token={token}"):
            pass


def test_full_turn_protocol(client: TestClient, services: Services, user_token: tuple[str, str]) -> None:
    uid, token = user_token
    with client.websocket_connect(f"/ws/{uid}?token={token}") as ws:
        ws.send_json(
            {"type": "session_start", "topic": "travel-adventure", "sessionId": "s-1", "greet": False}
        )
        assert recv(ws) == {"type": "voice_state", "state": "IDLE"}

        ws.send_json({"type": "ping"})
        assert recv(ws) == {"type": "pong"}

        ws.send_bytes(WEBM[:20])
        assert recv(ws) == {"type": "voice_state", "state": "LISTENING"}
        ws.send_bytes(WEBM[20:])
        ws.send_json({"type": "utterance_end"})
        assert recv(ws) == {"type": "voice_state", "state": "PROCESSING"}

        events = collect_turn(ws)
        t = types(events)
        assert t[0] == "transcript"
        assert events[0] == {"type": "transcript", "text": services.stt.text, "isPartial": False}  # type: ignore[attr-defined]
        assert "agent_text" in t and "<wav>" in t and "suggestion" in t
        assert t.index("audio_end") < t.index("turn_metrics")
        wavs = [e for e in events if isinstance(e, bytes)]
        assert all(w[:4] == b"RIFF" for w in wavs)
        final = [e for e in events if isinstance(e, dict) and e["type"] == "agent_text" and e["isFinal"]]
        assert len(final) == 1
        sugg = next(e for e in events if isinstance(e, dict) and e["type"] == "suggestion")
        assert sugg["corrections"][0]["error_type"] == "tense"

        # STT received exactly the buffered utterance once; topic context reached the LLM
        assert services.stt.calls == 1  # type: ignore[attr-defined]
        system = services.llm.calls[0][0]["content"]  # type: ignore[attr-defined]
        assert "Travel & Culture" in system and "cultural differences" in system

        ws.send_json({"type": "session_end"})
        summary = recv(ws)
        assert isinstance(summary, dict) and summary["type"] == "session_summary"
        assert summary["turnCount"] == 1 and summary["sessionId"] == "s-1"

    repo = services.repo
    assert isinstance(repo, MemoryRepository)
    assert f"{uid}_s-1" in repo.sessions
    assert repo.sessions[f"{uid}_s-1"]["topic"] == "travel-adventure"
    assert repo.grammar_errors and repo.grammar_errors[0]["userId"] == uid

    m = client.get("/api/metrics").json()
    assert m["turns"]["count"] == 1
    assert m["turns"]["totalMs"]["p50"] is not None


def test_utterance_end_without_audio(client: TestClient, user_token: tuple[str, str]) -> None:
    uid, token = user_token
    with client.websocket_connect(f"/ws/{uid}?token={token}") as ws:
        ws.send_json({"type": "utterance_end"})
        ev = recv(ws)
        assert isinstance(ev, dict) and ev["type"] == "error" and ev["code"] == "STT_FAILED"


def test_invalid_json(client: TestClient, user_token: tuple[str, str]) -> None:
    uid, token = user_token
    with client.websocket_connect(f"/ws/{uid}?token={token}") as ws:
        ws.send_text("{nope")
        ev = recv(ws)
        assert isinstance(ev, dict) and ev["code"] == "WS_ERROR"


def test_audio_too_large(services: Services, user_token: tuple[str, str]) -> None:
    services.settings = get_settings().model_copy(update={"max_utterance_bytes": 100})
    uid, token = user_token
    with TestClient(create_app(services)) as client:
        with client.websocket_connect(f"/ws/{uid}?token={token}") as ws:
            ws.send_bytes(WEBM)
            assert recv(ws) == {"type": "voice_state", "state": "LISTENING"}
            ws.send_bytes(WEBM)
            ev = recv(ws)
            assert isinstance(ev, dict) and ev["code"] == "AUDIO_TOO_LARGE"
            ws.send_bytes(WEBM)  # ignored until utterance_end
            ws.send_json({"type": "utterance_end"})
            assert recv(ws) == {"type": "voice_state", "state": "IDLE"}
            # next utterance works normally
            ws.send_bytes(WEBM[:50])
            assert recv(ws) == {"type": "voice_state", "state": "LISTENING"}
            ws.send_json({"type": "utterance_end"})
            assert recv(ws) == {"type": "voice_state", "state": "PROCESSING"}
            assert "turn_metrics" in types(collect_turn(ws))
