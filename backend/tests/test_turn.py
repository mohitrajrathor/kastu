import asyncio
from typing import Any

from app.services.groq_pool import GroqAPIError, RateLimited
from app.services.llm import FALLBACK_REPLY, MockGrammarChecker, MockReplyLLM
from app.services.stt import MockSTT
from app.services.tts import MockTTS
from app.services.turn import Turn, TurnOptions


class Recorder:
    def __init__(self) -> None:
        self.events: list[dict[str, Any] | bytes] = []

    async def __call__(self, msg: dict[str, Any] | bytes) -> None:
        self.events.append(msg)

    def types(self) -> list[str]:
        return ["<wav>" if isinstance(e, bytes) else e["type"] for e in self.events]

    def of(self, kind: str) -> list[dict[str, Any]]:
        return [e for e in self.events if isinstance(e, dict) and e["type"] == kind]


REPLY = "That sounds lovely! What did you buy at the market? Tell me about it."


def make_turn(rec: Recorder, **kw: Any) -> Turn:
    return Turn(
        kw.get("stt", MockSTT()),
        kw.get("llm", MockReplyLLM(REPLY)),
        kw.get("grammar", MockGrammarChecker()),
        kw.get("tts", MockTTS()),
        rec,
        kw.get("options"),
    )


async def test_happy_path_event_order_and_metrics() -> None:
    rec = Recorder()
    result = await make_turn(rec).run(b"audio", "system", [])
    t = rec.types()
    assert result.ok and result.reply == REPLY
    assert t[0] == "transcript"
    assert t.count("<wav>") == 2  # first sentence alone, the rest packed into one call
    assert [e["text"] for e in rec.of("agent_text") if not e["isFinal"]] == [
        "That sounds lovely!",
        "What did you buy at the market?",
        "Tell me about it.",
    ]
    final = [e for e in rec.of("agent_text") if e["isFinal"]]
    assert final[0]["text"] == REPLY
    assert t.index("audio_end") > max(i for i, x in enumerate(t) if x == "<wav>")
    assert t.index("audio_end") < t.index("turn_metrics")
    assert "suggestion" in t
    assert t[-1] == "voice_state" and rec.events[-1]["state"] == "IDLE"  # type: ignore[index]
    m = rec.of("turn_metrics")[0]
    for k in ("sttMs", "llmFirstTokenMs", "firstAudioMs", "grammarMs", "totalMs", "keySwitches"):
        assert k in m
    assert m["firstAudioMs"] is not None and m["totalMs"] >= m["firstAudioMs"]
    assert result.corrections[0].corrected == "Yesterday I went"


async def test_grammar_runs_in_parallel_with_reply() -> None:
    rec = Recorder()
    llm = MockReplyLLM(REPLY, first_token_delay=0.15)
    grammar = MockGrammarChecker(delay=0.15)
    start = asyncio.get_running_loop().time()
    await make_turn(rec, llm=llm, grammar=grammar).run(b"a", "s", [])
    parallel = asyncio.get_running_loop().time() - start

    rec2 = Recorder()
    start = asyncio.get_running_loop().time()
    await make_turn(
        rec2,
        llm=MockReplyLLM(REPLY, first_token_delay=0.15),
        grammar=MockGrammarChecker(delay=0.15),
        options=TurnOptions(parallel_grammar=False),
    ).run(b"a", "s", [])
    sequential = asyncio.get_running_loop().time() - start
    assert parallel < 0.27 < sequential


async def test_system_prompt_and_history_passed_to_llm() -> None:
    rec = Recorder()
    llm = MockReplyLLM(REPLY)
    history = [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}]
    await make_turn(rec, llm=llm).run(b"a", "SYSTEM PROMPT", history)
    msgs = llm.calls[0]
    assert msgs[0] == {"role": "system", "content": "SYSTEM PROMPT"}
    assert msgs[1:3] == history
    assert msgs[-1]["role"] == "user"


async def test_tts_failure_emits_fallback_per_chunk() -> None:
    rec = Recorder()
    await make_turn(rec, tts=MockTTS(fail=True)).run(b"a", "s", [])
    assert "<wav>" not in rec.types()
    assert [e["text"] for e in rec.of("tts_fallback")] == [
        "That sounds lovely!",
        "What did you buy at the market? Tell me about it.",
    ]
    assert "audio_end" in rec.types()


class FailingLLM:
    async def stream_reply(self, messages):  # type: ignore[no-untyped-def]
        raise RateLimited("llama", 10)
        yield ""  # pragma: no cover


async def test_llm_failure_gives_canned_reply() -> None:
    rec = Recorder()
    result = await make_turn(rec, llm=FailingLLM()).run(b"a", "s", [])
    assert result.ok and result.reply == FALLBACK_REPLY
    assert rec.of("agent_text")[-1]["text"] == FALLBACK_REPLY
    assert "<wav>" in rec.types()


class FailingSTT:
    def __init__(self, exc: Exception) -> None:
        self.exc = exc

    async def transcribe(self, audio: bytes) -> str:
        raise self.exc


async def test_stt_failures_map_to_error_codes() -> None:
    rec = Recorder()
    r = await make_turn(rec, stt=FailingSTT(GroqAPIError(500, "x"))).run(b"a", "s", [])
    assert not r.ok and rec.of("error")[0]["code"] == "STT_FAILED"
    rec = Recorder()
    await make_turn(rec, stt=FailingSTT(RateLimited("whisper", 5))).run(b"a", "s", [])
    assert rec.of("error")[0]["code"] == "RATE_LIMITED"
    rec = Recorder()
    await make_turn(rec, stt=MockSTT(text="  ")).run(b"a", "s", [])
    assert rec.of("error")[0]["code"] == "STT_FAILED"


async def test_interrupt_cancels_tts() -> None:
    rec = Recorder()
    tts = MockTTS(delay=0.2)
    turn = make_turn(rec, tts=tts)
    task = asyncio.create_task(turn.run(b"a", "s", []))
    await asyncio.sleep(0.05)
    turn.interrupt()
    result = await asyncio.wait_for(task, 1.0)
    assert result.interrupted
    assert "<wav>" not in rec.types()
    assert "audio_end" in rec.types() and "turn_metrics" in rec.types()


async def test_whole_reply_tts_mode() -> None:
    rec = Recorder()
    tts = MockTTS()
    await make_turn(rec, tts=tts, options=TurnOptions(per_sentence_tts=False)).run(b"a", "s", [])
    assert tts.calls == [REPLY]
    assert rec.types().count("<wav>") == 1


async def test_tts_batching_saves_requests_but_keeps_first_sentence_alone() -> None:
    tts = MockTTS()
    await make_turn(Recorder(), tts=tts).run(b"a", "s", [])
    assert tts.calls == ["That sounds lovely!", "What did you buy at the market? Tell me about it."]

    unbatched = MockTTS()
    await make_turn(Recorder(), tts=unbatched, options=TurnOptions(batch_tts=False)).run(b"a", "s", [])
    assert len(unbatched.calls) == 3


async def test_tts_batches_respect_char_limit() -> None:
    long = "That is a really interesting first sentence. " + " ".join(
        f"Sentence number {i} is here." for i in range(12)
    )
    tts = MockTTS()
    await make_turn(Recorder(), tts=tts, llm=MockReplyLLM(long)).run(b"a", "s", [])
    assert tts.calls[0] == "That is a really interesting first sentence."
    assert all(len(c) <= 200 for c in tts.calls)
    assert len(tts.calls) < 13
