"""One conversational turn: STT -> (reply stream || grammar) -> per-sentence TTS.

Timings are measured from ``t0`` (the moment the server received ``utterance_end``).
The pipeline only talks to the outside world through ``emit`` (JSON dicts or WAV bytes),
so it is shared by the WebSocket handler, tests and ``scripts/bench.py``.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from app.services.chunker import SentenceChunker, clean_for_speech, split_long
from app.services.groq_pool import RateLimited, begin_call_stats
from app.services.llm import FALLBACK_REPLY, GrammarChecker, GrammarCorrection, Message, ReplyLLM
from app.services.stt import STTService
from app.services.tts import TTSService

logger = logging.getLogger(__name__)

Emit = Callable[[dict[str, Any] | bytes], Awaitable[None]]


@dataclass
class TurnOptions:
    parallel_grammar: bool = True  # False: grammar must finish before the reply starts
    per_sentence_tts: bool = True  # False: wait for the whole reply, then synthesize
    tts_concurrency: int = 2  # sentences synthesized ahead of playback
    history_messages: int = 6
    max_tts_chars: int = 200
    # Groq TTS free tier is ~100 requests/day/key. Speak the first sentence alone
    # (fast first audio), then pack the rest into as few <=max_tts_chars calls as possible.
    batch_tts: bool = True


@dataclass
class TurnResult:
    ok: bool
    transcript: str = ""
    reply: str = ""
    corrections: list[GrammarCorrection] = field(default_factory=list)
    metrics: dict[str, Any] = field(default_factory=dict)
    interrupted: bool = False
    tts_fallbacks: int = 0  # sentences sent as text because TTS failed
    reply_fallback: bool = False  # the canned FALLBACK_REPLY was used


class Turn:
    def __init__(
        self,
        stt: STTService,
        llm: ReplyLLM,
        grammar: GrammarChecker,
        tts: TTSService,
        emit: Emit,
        options: TurnOptions | None = None,
    ) -> None:
        self.stt = stt
        self.llm = llm
        self.grammar = grammar
        self.tts = tts
        self.emit = emit
        self.opts = options or TurnOptions()
        self._interrupted = False
        self._tts_tasks: list[asyncio.Task[bytes]] = []
        self._worker: asyncio.Task[None] | None = None
        self._t0 = time.perf_counter()
        self._first_audio_ms: int | None = None
        self._tts_fallbacks = 0
        self._sem = asyncio.Semaphore(max(1, self.opts.tts_concurrency))

    # ------------------------------------------------------------------ helpers
    def _ms(self) -> int:
        return round((time.perf_counter() - self._t0) * 1000)

    @property
    def interrupted(self) -> bool:
        return self._interrupted

    def interrupt(self) -> None:
        """Barge-in: stop all pending/in-flight TTS for this turn."""
        if self._interrupted:
            return
        self._interrupted = True
        for t in self._tts_tasks:
            t.cancel()
        if self._worker is not None:
            self._worker.cancel()

    async def _synth(self, text: str) -> bytes:
        async with self._sem:
            return await self.tts.synthesize(text)

    def _enqueue_tts(self, queue: asyncio.Queue[tuple[str, asyncio.Task[bytes]] | None], text: str) -> None:
        if self._interrupted:
            return
        task = asyncio.create_task(self._synth(text))
        self._tts_tasks.append(task)
        queue.put_nowait((text, task))

    async def _mark_first_audio(self) -> None:
        if self._first_audio_ms is None:
            self._first_audio_ms = self._ms()
            await self.emit({"type": "voice_state", "state": "SPEAKING"})

    async def _tts_worker(self, queue: asyncio.Queue[tuple[str, asyncio.Task[bytes]] | None]) -> None:
        while True:
            item = await queue.get()
            if item is None:
                return
            text, task = item
            try:
                wav = await task
            except asyncio.CancelledError:
                raise
            except Exception as e:
                logger.warning("TTS failed (%s); sending tts_fallback", type(e).__name__)
                self._tts_fallbacks += 1
                await self._mark_first_audio()
                await self.emit({"type": "tts_fallback", "text": text})
                continue
            if self._interrupted:
                return
            await self._mark_first_audio()
            await self.emit(wav)

    async def _run_grammar(self, transcript: str, metrics: dict[str, Any]) -> list[GrammarCorrection]:
        try:
            corrections = await self.grammar.check(transcript)
        except Exception as e:
            logger.warning("Grammar check failed: %s", type(e).__name__)
            corrections = []
        metrics["grammarMs"] = self._ms()
        await self.emit({"type": "suggestion", "corrections": [c.model_dump() for c in corrections]})
        return corrections

    # ------------------------------------------------------------------ main
    async def run(
        self,
        audio: bytes,
        system_prompt: str,
        history: list[Message],
        t0: float | None = None,
    ) -> TurnResult:
        if t0 is not None:
            self._t0 = t0
        stats = begin_call_stats()
        metrics: dict[str, Any] = {
            "sttMs": None,
            "llmFirstTokenMs": None,
            "firstAudioMs": None,
            "grammarMs": None,
            "totalMs": None,
            "keySwitches": 0,
        }
        grammar_task: asyncio.Task[list[GrammarCorrection]] | None = None
        try:
            # ---- STT
            try:
                transcript = await self.stt.transcribe(audio)
            except RateLimited as e:
                await self.emit(
                    {
                        "type": "error",
                        "code": "RATE_LIMITED",
                        "message": f"Speech service busy; retry in {e.retry_after:.0f}s",
                    }
                )
                await self.emit({"type": "voice_state", "state": "IDLE"})
                return TurnResult(ok=False, metrics=metrics)
            except Exception as e:
                logger.warning("STT failed: %s", type(e).__name__)
                await self.emit(
                    {"type": "error", "code": "STT_FAILED", "message": "Could not transcribe audio"}
                )
                await self.emit({"type": "voice_state", "state": "IDLE"})
                return TurnResult(ok=False, metrics=metrics)
            metrics["sttMs"] = self._ms()
            transcript = transcript.strip()
            if not transcript:
                await self.emit({"type": "error", "code": "STT_FAILED", "message": "No speech detected"})
                await self.emit({"type": "voice_state", "state": "IDLE"})
                return TurnResult(ok=False, metrics=metrics)

            await self.emit({"type": "transcript", "text": transcript, "isPartial": False})

            # ---- grammar (parallel by default)
            grammar_task = asyncio.create_task(self._run_grammar(transcript, metrics))
            if not self.opts.parallel_grammar:
                await asyncio.wait([grammar_task])

            # ---- reply stream -> sentences -> TTS
            queue: asyncio.Queue[tuple[str, asyncio.Task[bytes]] | None] = asyncio.Queue()
            self._worker = asyncio.create_task(self._tts_worker(queue))
            chunker = SentenceChunker(max_chars=self.opts.max_tts_chars)
            sentences: list[str] = []

            pending: list[str] = []  # sentences waiting to be packed into one TTS call

            def flush_pending() -> None:
                if pending:
                    self._enqueue_tts(queue, " ".join(pending))
                    pending.clear()

            async def on_sentence(s: str) -> None:
                sentences.append(s)
                await self.emit({"type": "agent_text", "text": s, "isFinal": False})
                if not self.opts.per_sentence_tts:
                    return
                if not self.opts.batch_tts or len(sentences) == 1:
                    self._enqueue_tts(queue, s)
                    return
                if pending and len(" ".join([*pending, s])) > self.opts.max_tts_chars:
                    flush_pending()
                pending.append(s)

            messages: list[Message] = [{"role": "system", "content": system_prompt}]
            messages += history[-self.opts.history_messages :]
            messages.append({"role": "user", "content": transcript})
            got_token = False
            reply_fallback = False
            try:
                async for delta in self.llm.stream_reply(messages):
                    if not got_token:
                        got_token = True
                        metrics["llmFirstTokenMs"] = self._ms()
                    for s in chunker.feed(delta):
                        await on_sentence(s)
                for s in chunker.flush():
                    await on_sentence(s)
            except Exception as e:
                logger.warning("Reply LLM failed: %s", type(e).__name__)
                for s in chunker.flush():
                    await on_sentence(s)
                if not sentences:
                    reply_fallback = True
                    await on_sentence(FALLBACK_REPLY)

            if not sentences:  # model returned nothing
                reply_fallback = True
                await on_sentence(FALLBACK_REPLY)
            flush_pending()
            reply = " ".join(sentences)
            if not self.opts.per_sentence_tts:
                for part in split_long(clean_for_speech(reply), self.opts.max_tts_chars):
                    self._enqueue_tts(queue, part)
            await self.emit({"type": "agent_text", "text": reply, "isFinal": True})

            queue.put_nowait(None)
            await asyncio.wait([self._worker])
            if not self._worker.cancelled() and (exc := self._worker.exception()) is not None:
                raise exc
            await self.emit({"type": "audio_end"})

            corrections: list[GrammarCorrection] = []
            done, _ = await asyncio.wait([grammar_task])
            if grammar_task in done and not grammar_task.cancelled():
                corrections = grammar_task.result()

            metrics["firstAudioMs"] = self._first_audio_ms
            metrics["totalMs"] = self._ms()
            metrics["keySwitches"] = stats.key_switches
            await self.emit({"type": "turn_metrics", **metrics})
            await self.emit({"type": "voice_state", "state": "IDLE"})
            return TurnResult(
                ok=True,
                transcript=transcript,
                reply=reply,
                corrections=corrections,
                metrics=metrics,
                interrupted=self._interrupted,
                tts_fallbacks=self._tts_fallbacks,
                reply_fallback=reply_fallback,
            )
        finally:
            for t in self._tts_tasks:
                t.cancel()
            if self._worker is not None and not self._worker.done():
                self._worker.cancel()
            if grammar_task is not None and not grammar_task.done():
                grammar_task.cancel()
