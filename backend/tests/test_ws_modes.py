"""WebSocket practice / scenario / assessment modes (LEARNING_CONTRACT 3.5) with mock services."""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core import clock
from app.main import create_app
from app.services import onboarding as ob
from app.services import practice as pr
from app.services import voice_modes as vm
from app.services.container import Services
from app.services.llm import MockGrammarChecker
from app.services.storage import MemoryRepository
from tests.conftest import bearer

WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 64
UID = "user-123"
Event = dict[str, Any] | bytes


def recv(ws: Any) -> Event:
    msg = ws.receive()
    if msg.get("bytes") is not None:
        return bytes(msg["bytes"])
    if msg.get("text") is not None:
        out: dict[str, Any] = json.loads(msg["text"])
        return out
    return {"type": "<closed>"}


def until(ws: Any, pred: Any, limit: int = 200) -> list[Event]:
    events: list[Event] = []
    for _ in range(limit):
        ev = recv(ws)
        events.append(ev)
        if pred(ev):
            return events
    raise AssertionError(f"condition not reached: {types(events)}")


def is_type(t: str, **kw: Any) -> Any:
    return lambda ev: (
        isinstance(ev, dict) and ev.get("type") == t and all(ev.get(k) == v for k, v in kw.items())
    )


def types(events: list[Event]) -> list[str]:
    return ["<wav>" if isinstance(e, bytes) else str(e["type"]) for e in events]


def of(events: list[Event], t: str) -> list[dict[str, Any]]:
    return [e for e in events if isinstance(e, dict) and e["type"] == t]


def ws_url() -> str:
    from app.core.security import create_access_token

    return f"/ws/{UID}?token={create_access_token({'sub': UID, 'email': 'asha.k@example.com'})}"


def say(ws: Any) -> list[Event]:
    ws.send_bytes(WEBM)
    assert recv(ws) == {"type": "voice_state", "state": "LISTENING"}
    ws.send_json({"type": "utterance_end"})
    assert recv(ws) == {"type": "voice_state", "state": "PROCESSING"}
    return until(ws, is_type("turn_metrics")) + [recv(ws)]  # ... turn_metrics, voice_state IDLE


def start_practice(client: TestClient) -> str:
    sid: str = client.post(
        "/api/practice", json={"articleId": "upi-digital-payments"}, headers=bearer()
    ).json()["id"]
    return sid


def opening(ws: Any) -> list[Event]:
    """Events from session_start up to the end of the tutor's first turn."""
    return until(ws, is_type("audio_end")) + [recv(ws)]


def test_practice_mode_full_flow(services: Services) -> None:
    services.grammar = MockGrammarChecker(
        suggestions=[
            {"type": "vocabulary", "original": "very big", "suggestion": "huge", "explanation": "Shorter."}
        ]
    )
    with TestClient(create_app(services)) as client:
        psid = start_practice(client)
        doc = services.docs.data[pr.PRACTICE][psid]  # type: ignore[attr-defined]
        for key in ("vocab", "phrases", "read", "comprehension", "summary"):
            doc["steps"][key]["status"] = "done"
        with client.websocket_connect(ws_url()) as ws:
            ws.send_json(
                {"type": "session_start", "mode": "practice", "practiceId": psid, "sessionId": "v-1"}
            )
            evs = opening(ws)
            t = types(evs)
            assert t[:4] == ["session_started", "voice_state", "session_timer", "voice_state"]
            assert evs[0] == {
                "type": "session_started",
                "sessionId": "v-1",
                "mode": "practice",
                "limitSec": 180,
            }
            assert evs[2] == {"type": "session_timer", "elapsedSec": 0, "limitSec": 180}  # free cap < 480
            assert "agent_text" in t and "<wav>" in t and t[-2:] == ["audio_end", "voice_state"]
            assert "transcript" not in t  # the tutor spoke first, no learner input
            first_call = services.llm.calls[0]  # type: ignore[attr-defined]
            assert "How UPI changed the way India pays" in first_call[0]["content"]
            assert (
                "ubiquitous" in first_call[0]["content"]
                and "Correcting while you talk" in first_call[0]["content"]
            )
            assert first_call[-1]["role"] == "user" and first_call[-1]["content"] == vm.OPENING_PRACTICE

            # turn 1: a target word (inflected) + a correction becomes pending
            services.stt.text = "Yesterday I go to a vendor, UPI is UBIQUITOUS and vendors love it"  # type: ignore[attr-defined]
            evs = say(ws)
            used = [e["word"] for e in of(evs, "vocab_used")]
            assert used == ["ubiquitous", "vendor"]  # once per word, in target order
            t = types(evs)
            assert t.index("transcript") < t.index("vocab_used")
            sugg = of(evs, "suggestion")[0]
            assert sugg["suggestions"] == [
                {
                    "type": "vocabulary",
                    "original": "very big",
                    "suggestion": "huge",
                    "explanation": "Shorter.",
                }
            ]
            assert not of(evs, "self_corrected")
            # the reply prompt carried the opening as history
            assert services.llm.calls[1][1] == {"role": "assistant", "content": services.llm.text}  # type: ignore[attr-defined]

            # turn 2: the learner says the corrected form -> self_corrected, words not re-emitted
            services.stt.text = "Sorry, yesterday I went to a vendor who surged ahead"  # type: ignore[attr-defined]
            evs = say(ws)
            assert of(evs, "self_corrected") == [
                {"type": "self_corrected", "original": "Yesterday I go", "corrected": "Yesterday I went"}
            ]
            assert [e["word"] for e in of(evs, "vocab_used")] == ["surge"]

            ws.send_json({"type": "session_end"})
            summary = until(ws, is_type("session_summary"))[-1]
            assert isinstance(summary, dict)
            assert (
                summary["sessionId"] == "v-1" and summary["turnCount"] == 2 and summary["mode"] == "practice"
            )
            assert summary["vocabUsed"] == ["ubiquitous", "vendor", "surge"] and summary["selfCorrected"] == 1
            assert summary["wordsSpoken"] > 10

            # persisted before session_summary: the voice step is done and the POST is idempotent
            r = client.post(
                f"/api/practice/{psid}/steps/voice", json={"voiceSessionId": "v-1"}, headers=bearer()
            )
            assert r.status_code == 200
            assert r.json()["result"] == {
                "turns": 2,
                "wordsSpoken": summary["wordsSpoken"],
                "vocabUsed": summary["vocabUsed"],
            }
            assert r.json()["session"]["current"] == "quiz"
            quiz = client.get(f"/api/practice/{psid}/quiz", headers=bearer()).json()["questions"]
            assert any(q["kind"] == "fix" for q in quiz)  # built from this session's mistakes

    repo = services.repo
    assert isinstance(repo, MemoryRepository)
    rec = repo.sessions[f"{UID}_v-1"]
    assert rec["mode"] == "practice" and rec["practiceId"] == psid and rec["scenarioId"] is None
    data = services.docs.data  # type: ignore[attr-defined]
    daily = data["daily_stats"][f"{UID}_{clock.today_ist()}"]
    assert daily["tutorSeconds"] >= 1 and daily["voiceSessions"] == 1 and daily["errors"] == 2
    assert daily["errorsByType"] == {"tense": 2}
    cards = data["review"][UID]["items"]
    assert len([k for k in cards if k.startswith("grammar:")]) == 1  # same correction twice -> one card
    profile = data["profiles"][UID]
    assert len(profile["memory"]) == 1 and len(profile["memory"][0]["text"].split()) <= 80
    assert profile["recentMistakes"][0]["corrected"] == "Yesterday I went"


def test_time_up_closes_the_session(services: Services) -> None:
    services.settings = services.settings.model_copy(
        update={"practice_voice_seconds": 1, "session_timer_interval_s": 0.3}
    )
    with TestClient(create_app(services)) as client:
        psid = start_practice(client)
        with client.websocket_connect(ws_url()) as ws:
            ws.send_json(
                {"type": "session_start", "mode": "practice", "practiceId": psid, "sessionId": "v-2"}
            )
            evs = until(ws, is_type("<closed>"))
            t = types(evs)
            assert t[0] == "session_started" and evs[0]["limitSec"] == 1  # type: ignore[index]
            assert t.count("session_timer") >= 2  # start + at least one tick
            ending = t.index("session_ending")
            assert of(evs, "session_ending") == [{"type": "session_ending", "reason": "time_up"}]
            closing = [e for e in of(evs, "agent_text") if e["isFinal"]][-1]
            assert closing["text"] == vm.CLOSING_TIME_UP
            assert ending < t.index("session_summary") < t.index("<closed>")
    assert f"{UID}_v-2" in services.repo.sessions  # type: ignore[attr-defined]


def test_time_up_waits_for_the_current_turn(services: Services) -> None:
    services.settings = services.settings.model_copy(
        update={"practice_voice_seconds": 1, "session_timer_interval_s": 5}
    )
    services.stt.delay = 1.2  # type: ignore[attr-defined]  # the learner's turn spans the limit
    with TestClient(create_app(services)) as client:
        psid = start_practice(client)
        with client.websocket_connect(ws_url()) as ws:
            ws.send_json({"type": "session_start", "mode": "practice", "practiceId": psid})
            opening(ws)
            ws.send_bytes(WEBM)
            ws.send_json({"type": "utterance_end"})
            evs = until(ws, is_type("<closed>"))
            t = types(evs)
            assert t.index("turn_metrics") < t.index("session_ending") < t.index("session_summary")


def test_free_limit_and_pro_required(services: Services) -> None:
    services.settings = services.settings.model_copy(
        update={"free_voice_seconds_per_day": 181, "session_timer_interval_s": 5}
    )
    with TestClient(create_app(services)) as client:
        psid = start_practice(client)
        services.docs.data.setdefault("daily_stats", {})[f"{UID}_{clock.today_ist()}"] = {"tutorSeconds": 180}  # type: ignore[attr-defined]
        assert client.get("/api/me/profile", headers=bearer()).json()["limits"]["voiceSecondsLeftToday"] == 1
        with client.websocket_connect(ws_url()) as ws:
            ws.send_json({"type": "session_start", "mode": "scenario", "scenarioId": "interview-panel"})
            evs = until(ws, is_type("<closed>"))
            assert of(evs, "session_started")[0]["limitSec"] == 1
            assert of(evs, "session_ending") == [{"type": "session_ending", "reason": "free_limit"}]
            closing = [e for e in of(evs, "agent_text") if e["isFinal"]][-1]["text"]
            assert closing == vm.CLOSING_FREE_LIMIT and closing.count("Pro") == 1
        # allowance used up: PRO_REQUIRED for the tutor, scenarios locked, assessment and free talk still fine
        assert client.get("/api/scenarios", headers=bearer()).json()[0]["locked"] is True
        with client.websocket_connect(ws_url()) as ws:
            ws.send_json({"type": "session_start", "mode": "practice", "practiceId": psid})
            ev = recv(ws)
            assert isinstance(ev, dict) and ev["type"] == "error" and ev["code"] == "PRO_REQUIRED"
            ws.send_json({"type": "session_start", "topic": "daily-life"})
            assert recv(ws) == {"type": "voice_state", "state": "IDLE"}
    # a Pro user is not capped
    with TestClient(create_app(services)) as client:
        client.post("/api/me/trial", headers=bearer())
        with client.websocket_connect(ws_url()) as ws:
            ws.send_json({"type": "session_start", "mode": "practice", "practiceId": psid})
            assert recv(ws)["limitSec"] == 480  # type: ignore[index]


def test_scenario_opening_line_and_errors(client: TestClient, services: Services) -> None:
    with client.websocket_connect(ws_url()) as ws:
        for msg, code in [
            ({"mode": "karaoke"}, "BAD_REQUEST"),
            ({"mode": "practice"}, "BAD_REQUEST"),
            ({"mode": "practice", "practiceId": "nope"}, "NOT_FOUND"),
            ({"mode": "scenario", "scenarioId": "nope"}, "NOT_FOUND"),
            ({"mode": "assessment", "attemptId": "nope"}, "NOT_FOUND"),
        ]:
            ws.send_json({"type": "session_start", **msg})
            ev = recv(ws)
            assert isinstance(ev, dict) and ev["type"] == "error" and ev["code"] == code, msg
        ws.send_json({"type": "session_start", "mode": "scenario", "scenarioId": "interview-panel"})
        evs = opening(ws)
        final = [e for e in of(evs, "agent_text") if e["isFinal"]]
        assert final[0]["text"] == services.content.scenario("interview-panel").openingLine  # type: ignore[union-attr]
        assert services.llm.calls == []  # type: ignore[attr-defined]  # spoken as written, no LLM
        ws.send_bytes(WEBM)
        recv(ws)
        ws.send_json({"type": "utterance_end"})
        recv(ws)
        until(ws, is_type("turn_metrics"))
        system = services.llm.calls[0][0]["content"]  # type: ignore[attr-defined]
        assert "Ms. Rao" in system and "Never break character" in system


def test_assessment_mode_stores_speaking_result(services: Services) -> None:
    with TestClient(create_app(services)) as client:
        start = client.post("/api/onboarding/start", headers=bearer()).json()
        aid = start["attemptId"]
        with client.websocket_connect(ws_url()) as ws:
            ws.send_json({"type": "session_start", "mode": "assessment", "attemptId": aid})
            evs = opening(ws)
            assert of(evs, "session_started")[0]["limitSec"] == 90
            say(ws)
            ws.send_json({"type": "session_end"})
            until(ws, is_type("session_summary"))
        speaking = services.docs.data[ob.ATTEMPTS][aid]["speaking"]  # type: ignore[attr-defined]
        assert 0 <= speaking["speakingScore"] <= 100 and speaking["wpm"] > 0 and speaking["summary"]
        assert speaking["errorsPer100"] > 0
        # finish the vocab part, then the speaking score is part of the level
        attempt = services.docs.data[ob.ATTEMPTS][aid]  # type: ignore[attr-defined]
        attempt["vocab"]["done"] = True
        res = client.post(f"/api/onboarding/{aid}/finish", json={}, headers=bearer()).json()
        assert res["speakingScore"] == speaking["speakingScore"]
        skipped = client.post(
            f"/api/onboarding/{aid}/finish", json={"skipSpeaking": True}, headers=bearer()
        ).json()
        assert skipped["speakingScore"] is None


def test_free_mode_is_unchanged(client: TestClient, services: Services) -> None:
    with client.websocket_connect(ws_url()) as ws:
        ws.send_json({"type": "session_start", "topic": "daily-life", "sessionId": "f-1", "greet": False})
        assert recv(ws) == {"type": "voice_state", "state": "IDLE"}
        services.stt.text = "I go to office daily"  # type: ignore[attr-defined]
        evs = say(ws)
        t = types(evs)
        assert not {"vocab_used", "self_corrected", "session_timer", "session_started"} & set(t)
        assert t[0] == "transcript"
        ws.send_json({"type": "session_end"})
        summary = recv(ws)
        assert isinstance(summary, dict) and set(summary) == {
            "type",
            "sessionId",
            "durationSeconds",
            "turnCount",
        }
    assert services.repo.sessions[f"{UID}_f-1"]["mode"] == "conversation"  # type: ignore[attr-defined]


@pytest.mark.parametrize("word,text,hit", [
    ("surge", "prices surged", True), ("use", "I was using it", True), ("habit", "habits die hard", True),
    ("habit", "inhabitants", False), ("at the click of a button", "At the click of a button!", True),
])  # fmt: skip
def test_word_pattern(word: str, text: str, hit: bool) -> None:
    assert bool(vm.word_pattern(word).search(text)) is hit


def test_contains_phrase() -> None:
    assert vm.contains_phrase("Sorry, yesterday I WENT there.", "Yesterday I went")
    assert not vm.contains_phrase("I wentworth", "I went")


def test_free_talk_greets_first_and_remembers(services: Services) -> None:
    from app.services.profiles import get_profile, update_profile

    with TestClient(create_app(services)) as client:
        client.portal.call(get_profile, services.docs, UID, "asha.k@example.com")  # type: ignore[attr-defined]
        note = {"text": "Asha is preparing for a bank interview."}
        client.portal.call(  # type: ignore[attr-defined]
            update_profile, services.docs, UID, {"displayName": "Asha", "level": 2, "memory": [note]}
        )
        with client.websocket_connect(ws_url()) as ws:
            ws.send_json({"type": "session_start", "topic": "daily-life", "sessionId": "f-2"})
            evs = opening(ws)
            t = types(evs)
            assert t[:2] == ["voice_state", "voice_state"] and "transcript" not in t  # IDLE, PROCESSING
            assert "agent_text" in t and t[-1] == "voice_state"
            system, *_, first = services.llm.calls[0]  # type: ignore[attr-defined]
            assert first == {"role": "user", "content": vm.OPENING_FREE}
            prompt = system["content"]
            assert "Asha" in prompt and "Elementary" in prompt and "bank interview" in prompt
            assert "Correcting while you talk" in prompt and "Breaking the ice" in prompt
            services.stt.text = "I go to office daily"  # type: ignore[attr-defined]
            say(ws)
            assert services.llm.calls[1][0]["content"] == prompt  # type: ignore[attr-defined]
            ws.send_json({"type": "session_end"})
            until(ws, is_type("session_summary"))
        for _ in range(50):  # memory is written in the background
            if len(services.docs.data["profiles"][UID].get("memory", [])) == 2:  # type: ignore[attr-defined]
                break
            client.portal.call(__import__("anyio").sleep, 0.02)  # type: ignore[attr-defined]
        assert len(services.docs.data["profiles"][UID]["memory"]) == 2  # type: ignore[attr-defined]


def test_demo_account_gets_no_memory(services: Services) -> None:
    from app.core.security import create_access_token
    from app.services.profiles import get_profile, update_profile
    from app.services.storage import DEV_USER_ID

    with TestClient(create_app(services)) as client:
        client.portal.call(get_profile, services.docs, DEV_USER_ID, "dev@kastu.ai")  # type: ignore[attr-defined]
        secret = {"text": "A previous visitor talked about their divorce."}
        client.portal.call(update_profile, services.docs, DEV_USER_ID, {"memory": [secret]})  # type: ignore[attr-defined]
        tok = create_access_token({"sub": DEV_USER_ID, "email": "dev@kastu.ai"})
        with client.websocket_connect(f"/ws/{DEV_USER_ID}?token={tok}") as ws:
            ws.send_json({"type": "session_start", "topic": "daily-life", "sessionId": "d-1"})
            opening(ws)
            prompt = services.llm.calls[0][0]["content"]  # type: ignore[attr-defined]
            assert "divorce" not in prompt and "Breaking the ice" in prompt
            say(ws)
            ws.send_json({"type": "session_end"})
            until(ws, is_type("session_summary"))
        client.portal.call(__import__("anyio").sleep, 0.2)  # type: ignore[attr-defined]
        assert services.docs.data["profiles"][DEV_USER_ID]["memory"] == [secret]  # type: ignore[attr-defined]


def test_free_talk_opening_can_be_turned_off(services: Services) -> None:
    services.settings.free_talk_opening = False
    with TestClient(create_app(services)) as client, client.websocket_connect(ws_url()) as ws:
        ws.send_json({"type": "session_start", "topic": "daily-life", "sessionId": "f-3"})
        assert recv(ws) == {"type": "voice_state", "state": "IDLE"}
        ws.send_json({"type": "ping"})
        assert recv(ws) == {"type": "pong"}  # nothing else was queued
