"""WebSocket voice protocol - see .scratch/CONTRACT.md ("WebSocket protocol") and
LEARNING_CONTRACT.md 3.5 (practice / scenario / assessment modes).

``free`` mode (the default, and every client that sends the original ``session_start``) behaves
exactly as before. The other modes add: the tutor speaks first, a session timer with a spoken
closing at the limit, ``vocab_used`` / ``self_corrected`` events, and learning persistence at the end.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState

from app.api.topics import get_topic
from app.core.security import decode_access_token
from app.core.tasks import spawn
from app.services import onboarding as ob
from app.services import practice as pr
from app.services import srs
from app.services import voice_modes as vm
from app.services.container import Services
from app.services.llm import GrammarCorrection, Message, build_reply_system_prompt
from app.services.profiles import (
    MEMORY_KEEP,
    MISTAKES_KEEP,
    append_capped,
    get_profile,
    is_pro,
    update_profile,
)
from app.services.stats import bump_daily, tutor_seconds_today
from app.services.storage import DEV_USER_ID
from app.services.turn import Turn, TurnOptions
from app.services.usage import field_part

logger = logging.getLogger(__name__)
router = APIRouter(tags=["websocket"])

SESSION_END_GRACE_S = 10.0
MAX_HISTORY = 12
SELF_CORRECTION_TURNS = 2
GRAMMAR_CARDS_PER_SESSION = 3
PRACTICE_CORRECTIONS_KEPT = 5


class SetupError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class ModeSetup:
    mode: str
    system_prompt: str
    limit_sec: int
    limit_reason: str = "time_up"  # or "free_limit"
    opening_text: str | None = None  # spoken as is (scenario openingLine)
    opening_instruction: str | None = None  # LLM stage direction for the greeting
    practice_id: str | None = None
    scenario_id: str | None = None
    attempt_id: str | None = None
    title: str = ""
    targets: list[str] = field(default_factory=list)


@dataclass
class SessionSnapshot:
    """Everything persistence needs, frozen at session end (the connection may start a new one)."""

    user_id: str
    email: str
    session_id: str
    mode: str
    title: str
    practice_id: str | None
    scenario_id: str | None
    attempt_id: str | None
    duration: int
    turn_count: int
    transcripts: list[str]
    corrections: list[GrammarCorrection]
    words_spoken: int
    speaking_seconds: float
    vocab_used: list[str]


class VoiceConnection:
    def __init__(
        self, ws: WebSocket, user_id: str, services: Services, claims: dict[str, Any] | None = None
    ) -> None:
        self.ws = ws
        self.user_id = user_id
        self.services = services
        self.settings = services.settings
        self.email = str((claims or {}).get("email", ""))
        self.role = str((claims or {}).get("role", "user"))
        # the shared public demo account: no cross-session memory (visitors would hear each other's)
        self.is_demo = (
            user_id == DEV_USER_ID or self.email.lower() == services.settings.dev_user_email.lower()
        )
        self.free_prompt: str | None = None
        self._send_lock = asyncio.Lock()

        self.session_id = str(uuid.uuid4())
        self.topic = get_topic(None)
        self.history: list[Message] = []
        self.turn_count = 0
        self.session_started = False
        self.session_saved = False
        self.started_mono = time.monotonic()
        self.started_iso = datetime.now(UTC).isoformat()

        self.buffer = bytearray()
        self.buffer_started: float | None = None
        self.overflow = False

        self.current_turn: Turn | None = None
        self.turn_task: asyncio.Task[None] | None = None

        self._reset_mode(None)
        self.timer_task: asyncio.Task[None] | None = None
        self.ending_task: asyncio.Task[None] | None = None

    def _reset_mode(self, setup: ModeSetup | None) -> None:
        self.setup = setup
        self.mode = setup.mode if setup else "free"
        self.targets: dict[str, re.Pattern[str]] = {
            w: vm.word_pattern(w) for w in (setup.targets if setup else [])
        }
        self.vocab_used: list[str] = []
        self.pending_corrections: list[tuple[int, GrammarCorrection]] = []
        self.transcripts: list[str] = []
        self.corrections: list[GrammarCorrection] = []
        self.words_spoken = 0
        self.speaking_seconds = 0.0
        self.self_corrected = 0
        self.time_up: str | None = None
        self.ending = False

    # ------------------------------------------------------------------ io
    async def emit(self, msg: dict[str, Any] | bytes) -> None:
        async with self._send_lock:
            if (
                self.ws.client_state != WebSocketState.CONNECTED
                or self.ws.application_state != WebSocketState.CONNECTED
            ):
                raise WebSocketDisconnect(code=1006)
            if isinstance(msg, bytes):
                await self.ws.send_bytes(msg)
            else:
                await self.ws.send_text(json.dumps(msg))

    async def error(self, code: str, message: str) -> None:
        await self.emit({"type": "error", "code": code, "message": message})

    # ------------------------------------------------------------------ loop
    async def run(self) -> None:
        try:
            while True:
                message = await self.ws.receive()
                if message["type"] == "websocket.disconnect":
                    break
                if message.get("bytes") is not None:
                    await self.on_audio(message["bytes"])
                elif message.get("text") is not None:
                    if not await self.on_text(message["text"]):
                        break
        except WebSocketDisconnect:
            pass
        except Exception:
            logger.exception("WebSocket handler error (user=%s)", self.user_id)
            with contextlib.suppress(Exception):
                await self.error("WS_ERROR", "Internal server error")
        finally:
            await self._cleanup()

    async def _cleanup(self) -> None:
        self._stop_timer()
        for task in (self.ending_task, self.turn_task):
            if task is not None and not task.done():
                task.cancel()
                with contextlib.suppress(BaseException):
                    await task
        if self.session_started and not self.session_saved:
            self._persist_session()
            self._spawn_learning(self._snapshot())
        if (
            self.ws.application_state == WebSocketState.CONNECTED
            and self.ws.client_state == WebSocketState.CONNECTED
        ):
            with contextlib.suppress(Exception):
                await self.ws.close()

    # ------------------------------------------------------------------ audio
    async def on_audio(self, data: bytes) -> None:
        if not data or self.overflow or self.ending:
            return
        now = time.monotonic()
        if not self.buffer:
            self.buffer_started = now
            await self.emit({"type": "voice_state", "state": "LISTENING"})
        self.buffer += data
        too_big = len(self.buffer) > self.settings.max_utterance_bytes
        too_long = self.buffer_started is not None and (
            now - self.buffer_started > self.settings.max_utterance_seconds
        )
        if too_big or too_long:
            self.overflow = True
            self.buffer = bytearray()
            limit_mb = self.settings.max_utterance_bytes // (1024 * 1024)
            await self.error(
                "AUDIO_TOO_LARGE",
                f"Utterance exceeds {limit_mb} MB / {self.settings.max_utterance_seconds:.0f}s limit",
            )

    # ------------------------------------------------------------------ control
    async def on_text(self, text: str) -> bool:
        """Handle a control message. Returns False when the connection should close."""
        try:
            data = json.loads(text)
            if not isinstance(data, dict):
                raise ValueError("not an object")
        except ValueError:
            await self.error("WS_ERROR", "Invalid JSON message")
            return True

        kind = data.get("type")
        if kind == "ping":
            await self.emit({"type": "pong"})
        elif kind in ("session_start", "start"):
            if not self.ending:
                await self._session_start(data)
        elif kind == "utterance_end":
            await self._utterance_end()
        elif kind == "interrupt":
            if self.current_turn is not None:
                self.current_turn.interrupt()
        elif kind == "session_end":
            await self._session_end()
            return False
        else:
            logger.debug("Ignoring unknown ws message type %r", kind)
        return True

    async def _session_start(self, data: dict[str, Any]) -> None:
        mode = data.get("mode") or "free"
        if mode not in vm.MODES:
            await self.error("BAD_REQUEST", f"Unknown mode '{mode}'")
            return
        setup: ModeSetup | None = None
        if mode != "free":
            try:
                setup = await self._prepare(mode, data)
            except SetupError as e:
                await self.error(e.code, e.message)
                return
        if self.session_started and not self.session_saved:
            self._persist_session()
            self._spawn_learning(self._snapshot())
        self._stop_timer()
        sid = data.get("sessionId")
        self.session_id = sid if isinstance(sid, str) and sid else str(uuid.uuid4())
        self.topic = get_topic(data.get("topic"))
        self.history = []
        self.turn_count = 0
        self.session_started = True
        self.session_saved = False
        self.started_mono = time.monotonic()
        self.started_iso = datetime.now(UTC).isoformat()
        self.buffer = bytearray()
        self.overflow = False
        self._reset_mode(setup)
        self.services.usage.session_started(self.user_id, self.topic.id if setup is None else mode)
        if setup is None:
            opening = await self._prepare_free()
            await self.emit({"type": "voice_state", "state": "IDLE"})
            if opening is not None and data.get("greet", True) is not False:
                self.turn_task = asyncio.create_task(self._run_opening(opening))
            return
        await self.emit(
            {
                "type": "session_started",
                "sessionId": self.session_id,
                "mode": mode,
                "limitSec": setup.limit_sec,
            }
        )
        await self.emit({"type": "voice_state", "state": "IDLE"})
        await self.emit({"type": "session_timer", "elapsedSec": 0, "limitSec": setup.limit_sec})
        self.timer_task = asyncio.create_task(self._timer(setup.limit_sec))
        self.turn_task = asyncio.create_task(self._run_opening(setup))

    async def _prepare_free(self) -> ModeSetup | None:
        """Free talk: a prompt that knows the learner, and (if enabled) an ice-breaking greeting."""
        name, level, memory = "", None, []
        try:
            profile = await get_profile(self.services.docs, self.user_id, self.email)
            name = "" if self.is_demo else str(profile.get("displayName") or "")
            level = profile.get("level")
            memory = [] if self.is_demo else list(profile.get("memory") or [])
        except Exception:
            logger.exception("Profile lookup failed for free talk (user=%s)", self.user_id)
        self.free_prompt = build_reply_system_prompt(
            self.topic.title, self.topic.promptContext, name=name, level=level, memory=memory
        )
        if not self.settings.free_talk_opening:
            return None
        return ModeSetup(
            mode="free",
            system_prompt=self.free_prompt,
            limit_sec=0,
            opening_instruction=vm.OPENING_FREE,
            title=self.topic.title,
        )

    async def _prepare(self, mode: str, data: dict[str, Any]) -> ModeSetup:
        s = self.services
        profile = await get_profile(s.docs, self.user_id, self.email)
        level = profile.get("level")
        memory = profile.get("memory") or []
        if mode == "practice":
            pid = data.get("practiceId")
            if not isinstance(pid, str) or not pid:
                raise SetupError("BAD_REQUEST", "practiceId is required in practice mode")
            doc = await pr.get_session(s.docs, pid, self.user_id)
            article = s.content.article(str(doc.get("articleId"))) if doc else None
            if article is None:
                raise SetupError("NOT_FOUND", "Practice session not found")
            setup = ModeSetup(
                mode=mode,
                system_prompt=vm.practice_prompt(article, level, memory, profile.get("displayName", "")),
                limit_sec=self.settings.practice_voice_seconds,
                opening_instruction=vm.OPENING_PRACTICE,
                practice_id=pid,
                title=article.title,
                targets=[v.word for v in article.vocab],
            )
        elif mode == "scenario":
            scid = data.get("scenarioId")
            if not isinstance(scid, str) or not scid:
                raise SetupError("BAD_REQUEST", "scenarioId is required in scenario mode")
            scenario = s.content.scenario(scid)
            if scenario is None:
                raise SetupError("NOT_FOUND", "Scenario not found")
            setup = ModeSetup(
                mode=mode,
                system_prompt=vm.scenario_prompt(scenario, level, memory),
                limit_sec=self.settings.scenario_voice_seconds,
                opening_text=scenario.openingLine,
                scenario_id=scid,
                title=scenario.title,
            )
        else:  # assessment: always free
            aid = data.get("attemptId")
            if not isinstance(aid, str) or not aid:
                raise SetupError("BAD_REQUEST", "attemptId is required in assessment mode")
            attempt = await s.docs.get(ob.ATTEMPTS, aid)
            if attempt is None or attempt.get("userId") != self.user_id:
                raise SetupError("NOT_FOUND", "Onboarding attempt not found")
            return ModeSetup(
                mode=mode,
                system_prompt=vm.assessment_prompt(),
                limit_sec=self.settings.assessment_voice_seconds,
                opening_instruction=vm.OPENING_ASSESSMENT,
                attempt_id=aid,
                title="Speaking warm-up",
            )
        if not is_pro(profile, self.role):
            left = self.settings.free_voice_seconds_per_day - await tutor_seconds_today(s.docs, self.user_id)
            if left <= 0:
                raise SetupError(
                    "PRO_REQUIRED", "You've used today's free tutor time. Pro has longer sessions."
                )
            if left < setup.limit_sec:
                setup.limit_sec = left
                setup.limit_reason = "free_limit"
        return setup

    # ------------------------------------------------------------------ timer / ending
    def _elapsed(self) -> float:
        return time.monotonic() - self.started_mono

    def _stop_timer(self) -> None:
        if self.timer_task is not None and not self.timer_task.done():
            self.timer_task.cancel()
        self.timer_task = None

    async def _timer(self, limit: int) -> None:
        interval = max(0.01, self.settings.session_timer_interval_s)
        next_tick = interval
        try:
            while True:
                wait = min(next_tick, limit) - self._elapsed()
                if wait > 0:
                    await asyncio.sleep(wait)
                elapsed = self._elapsed()
                if elapsed >= limit - 1e-3:
                    self.time_up = self.setup.limit_reason if self.setup else "time_up"
                    self._maybe_end()
                    return
                await self.emit({"type": "session_timer", "elapsedSec": int(elapsed), "limitSec": limit})
                next_tick += interval
        except (WebSocketDisconnect, RuntimeError):
            return

    def _turn_running(self) -> bool:
        t = self.turn_task
        return t is not None and not t.done() and t is not asyncio.current_task()

    def _maybe_end(self) -> None:
        """Start the spoken closing once time is up and no turn is in flight."""
        if self.time_up and not self.ending and not self._turn_running():
            self.ending = True
            self.ending_task = asyncio.create_task(self._end_for(self.time_up))

    async def _end_for(self, reason: str) -> None:
        try:
            t = self.turn_task
            if t is not None and not t.done() and t is not asyncio.current_task():
                await asyncio.wait([t])
            self.buffer = bytearray()
            await self.emit({"type": "session_ending", "reason": reason})
            closing = vm.CLOSING_FREE_LIMIT if reason == "free_limit" else vm.CLOSING_TIME_UP
            s = self.services
            turn = Turn(s.stt, s.llm, s.grammar, s.tts, self.emit, TurnOptions())
            self.current_turn = turn
            await turn.speak("", [], text=closing)
            self.current_turn = None
            await self._finish_session()
            async with self._send_lock:
                with contextlib.suppress(Exception):
                    await self.ws.close()
        except WebSocketDisconnect:
            return

    # ------------------------------------------------------------------ turns
    async def _turn_emit(self, msg: dict[str, Any] | bytes) -> None:
        await self.emit(msg)
        if self.mode != "free" and isinstance(msg, dict) and msg.get("type") == "transcript":
            await self._on_transcript(str(msg.get("text", "")))

    async def _on_transcript(self, text: str) -> None:
        for word, pattern in self.targets.items():
            if word not in self.vocab_used and pattern.search(text):
                self.vocab_used.append(word)
                await self.emit({"type": "vocab_used", "word": word})
        if self.mode not in vm.TUTOR_MODES:
            return
        this_turn = self.turn_count + 1
        keep: list[tuple[int, GrammarCorrection]] = []
        for n, c in self.pending_corrections:
            if n < this_turn - SELF_CORRECTION_TURNS:
                continue
            if vm.contains_phrase(text, c.corrected):
                self.self_corrected += 1
                await self.emit({"type": "self_corrected", "original": c.original, "corrected": c.corrected})
                continue
            keep.append((n, c))
        self.pending_corrections = keep

    async def _run_opening(self, setup: ModeSetup) -> None:
        s = self.services
        turn = Turn(s.stt, s.llm, s.grammar, s.tts, self.emit, TurnOptions())
        self.current_turn = turn
        try:
            await self.emit({"type": "voice_state", "state": "PROCESSING"})
            result = await turn.speak(
                setup.system_prompt, [], instruction=setup.opening_instruction, text=setup.opening_text
            )
            if result.reply:
                self.history = [{"role": "assistant", "content": result.reply}]
        except WebSocketDisconnect:
            return
        except Exception:
            logger.exception("Opening turn failed (user=%s)", self.user_id)
            with contextlib.suppress(Exception):
                await self.emit({"type": "voice_state", "state": "IDLE"})
        finally:
            if self.current_turn is turn:
                self.current_turn = None
        self._maybe_end()

    async def _utterance_end(self) -> None:
        t0 = time.perf_counter()
        audio = bytes(self.buffer)
        self.buffer = bytearray()
        if self.buffer_started is not None and audio:
            self.speaking_seconds += max(0.0, time.monotonic() - self.buffer_started)
        self.buffer_started = None
        if self.ending or self.time_up:
            self.overflow = False
            return  # time is up: the closing follows the current turn
        if self.overflow:
            self.overflow = False
            await self.emit({"type": "voice_state", "state": "IDLE"})
            return
        if not audio:
            await self.error("STT_FAILED", "No audio received for this utterance")
            await self.emit({"type": "voice_state", "state": "IDLE"})
            return
        await self.emit({"type": "voice_state", "state": "PROCESSING"})
        prev = self.turn_task
        if prev is not None and not prev.done() and self.current_turn is not None:
            self.current_turn.interrupt()  # the user is speaking again: stop the old reply
        s = self.services
        turn = Turn(s.stt, s.llm, s.grammar, s.tts, self._turn_emit, TurnOptions())
        self.turn_task = asyncio.create_task(self._run_turn(turn, audio, t0, prev))

    def _system_prompt(self) -> str:
        if self.setup is not None:
            return self.setup.system_prompt
        return self.free_prompt or build_reply_system_prompt(self.topic.title, self.topic.promptContext)

    async def _run_turn(self, turn: Turn, audio: bytes, t0: float, prev: asyncio.Task[None] | None) -> None:
        if prev is not None and not prev.done():
            await asyncio.wait([prev])
        self.current_turn = turn
        system_prompt = self._system_prompt()
        try:
            result = await turn.run(audio, system_prompt, list(self.history), t0=t0)
        except WebSocketDisconnect:
            return
        except Exception:
            logger.exception("Turn failed (user=%s)", self.user_id)
            with contextlib.suppress(Exception):
                await self.error("WS_ERROR", "Something went wrong processing your turn")
                await self.emit({"type": "voice_state", "state": "IDLE"})
            return
        finally:
            if self.current_turn is turn:
                self.current_turn = None
        if not result.ok:
            self.services.usage.turn_failed(self.user_id)
            self._maybe_end()
            return
        self.turn_count += 1
        self.services.usage.turn_completed(
            self.user_id,
            self.topic.id if self.mode == "free" else self.mode,
            tts_fallbacks=result.tts_fallbacks,
            reply_fallback=result.reply_fallback,
            error_types=[c.error_type for c in result.corrections],
        )
        self.history += [
            {"role": "user", "content": result.transcript},
            {"role": "assistant", "content": result.reply},
        ]
        self.history = self.history[-MAX_HISTORY:]
        self.services.metrics.record(result.metrics)
        self.transcripts.append(result.transcript)
        self.words_spoken += len(result.transcript.split())
        self.corrections.extend(result.corrections)
        self.pending_corrections += [(self.turn_count, c) for c in result.corrections]
        if result.corrections:
            spawn(
                self.services.repo.add_grammar_errors(self.user_id, self.session_id, result.corrections),
                name="persist-grammar-errors",
            )
        self._maybe_end()

    # ------------------------------------------------------------------ end / persistence
    async def _session_end(self) -> None:
        if self.ending_task is not None:
            with contextlib.suppress(BaseException):
                await asyncio.wait([self.ending_task], timeout=SESSION_END_GRACE_S + 5)
            return
        task = self.turn_task
        if task is not None and not task.done():
            if self.current_turn is not None:
                self.current_turn.interrupt()
            _, pending = await asyncio.wait([task], timeout=SESSION_END_GRACE_S)
            for t in pending:
                t.cancel()
        await self._finish_session()

    async def _finish_session(self) -> None:
        self._stop_timer()
        duration = max(1, int(time.monotonic() - self.started_mono))
        if not self.session_started or self.session_saved:
            snap = None
        else:
            self._persist_session()
            snap = self._snapshot(duration)
        summary: dict[str, Any] = {
            "type": "session_summary",
            "sessionId": self.session_id,
            "durationSeconds": duration,
            "turnCount": self.turn_count,
        }
        if self.mode != "free":
            summary.update(
                mode=self.mode,
                wordsSpoken=self.words_spoken,
                vocabUsed=list(self.vocab_used),
                selfCorrected=self.self_corrected,
            )
        if snap is not None:
            if snap.mode == "free":
                self._spawn_learning(snap)
            else:  # the client may act on session_summary right away (POST voice step, finish)
                try:
                    await self._persist_learning(snap)
                except Exception:
                    logger.exception("Learning persistence failed (user=%s)", self.user_id)
                if self._wants_memory(snap):
                    spawn(self._persist_memory(snap), name="persist-memory")
        await self.emit(summary)

    def _persist_session(self) -> None:
        self.session_saved = True
        duration = max(1, int(time.monotonic() - self.started_mono))
        topic_key = self.topic.id if self.mode == "free" else self.mode
        self.services.usage.session_ended(self.user_id, topic_key, duration, self.turn_count)
        record = {
            "userId": self.user_id,
            "sessionId": self.session_id,
            "mode": "conversation" if self.mode == "free" else self.mode,
            "topic": self.topic.id,
            "practiceId": self.setup.practice_id if self.setup else None,
            "scenarioId": self.setup.scenario_id if self.setup else None,
            "startedAt": self.started_iso,
            "endedAt": datetime.now(UTC).isoformat(),
            "durationSeconds": duration,
            "turnCount": self.turn_count,
        }
        spawn(self.services.repo.save_session(record), name="persist-session")

    def _snapshot(self, duration: int | None = None) -> SessionSnapshot:
        setup = self.setup
        return SessionSnapshot(
            user_id=self.user_id,
            email=self.email,
            session_id=self.session_id,
            mode=self.mode,
            title=setup.title if setup else self.topic.title,
            practice_id=setup.practice_id if setup else None,
            scenario_id=setup.scenario_id if setup else None,
            attempt_id=setup.attempt_id if setup else None,
            duration=duration if duration is not None else max(1, int(time.monotonic() - self.started_mono)),
            turn_count=self.turn_count,
            transcripts=list(self.transcripts),
            corrections=list(self.corrections),
            words_spoken=self.words_spoken,
            speaking_seconds=self.speaking_seconds,
            vocab_used=list(self.vocab_used),
        )

    def _spawn_learning(self, snap: SessionSnapshot) -> None:
        async def run() -> None:
            await self._persist_learning(snap)
            if self._wants_memory(snap):
                await self._persist_memory(snap)

        spawn(run(), name="persist-learning")

    async def _persist_learning(self, snap: SessionSnapshot) -> None:
        docs = self.services.docs
        fields: dict[str, int | float] = {
            "secondsSpoken": snap.duration,
            "wordsSpoken": snap.words_spoken,
            "errors": len(snap.corrections),
            "voiceSessions": 1,
        }
        if snap.mode in vm.TUTOR_MODES:
            fields["tutorSeconds"] = snap.duration
        for c in snap.corrections:
            key = f"errorsByType.{field_part(c.error_type) or 'grammar'}"
            fields[key] = fields.get(key, 0) + 1
        await bump_daily(docs, snap.user_id, fields)

        if snap.mode == "assessment":
            await self._store_assessment(snap)
            return
        if snap.corrections:
            cards = [
                srs.grammar_card(c.original, c.corrected, c.explanation, c.error_type)
                for c in snap.corrections
            ]
            await srs.add_cards(docs, snap.user_id, cards[:GRAMMAR_CARDS_PER_SESSION])
            profile = await get_profile(docs, snap.user_id, snap.email)
            now = datetime.now(UTC).isoformat()
            new = [
                {
                    "original": c.original,
                    "corrected": c.corrected,
                    "errorType": c.error_type,
                    "explanation": c.explanation,
                    "at": now,
                    "mode": snap.mode,
                }
                for c in snap.corrections
            ]
            await update_profile(
                docs,
                snap.user_id,
                {"recentMistakes": append_capped(profile.get("recentMistakes"), new, MISTAKES_KEEP)},
            )
        if snap.mode == "practice" and snap.practice_id:
            data = {
                "turns": snap.turn_count,
                "wordsSpoken": snap.words_spoken,
                "vocabUsed": snap.vocab_used,
                "corrections": [c.model_dump() for c in snap.corrections[:PRACTICE_CORRECTIONS_KEPT]],
            }
            marked = await pr.record_voice(docs, snap.practice_id, snap.user_id, snap.session_id, data)
            if marked:
                doc = await pr.get_session(docs, snap.practice_id, snap.user_id)
                if doc is not None:
                    await pr.finish_if_complete(docs, snap.practice_id, doc, snap.user_id, snap.email)

    async def _store_assessment(self, snap: SessionSnapshot) -> None:
        if not snap.attempt_id:
            return
        minutes = (snap.speaking_seconds or snap.duration) / 60
        wpm = round(snap.words_spoken / minutes) if minutes > 0 else 0
        per100 = round(len(snap.corrections) / snap.words_spoken * 100, 1) if snap.words_spoken else 0.0
        res = await self.services.tutor.assess_speaking(snap.transcripts, wpm, per100)
        await self.services.docs.set(
            ob.ATTEMPTS,
            snap.attempt_id,
            {
                "speaking": {
                    "speakingScore": res.speakingScore,
                    "wpm": wpm,
                    "errorsPer100": per100,
                    "summary": res.summary,
                    "sessionId": snap.session_id,
                }
            },
            merge=True,
        )

    def _wants_memory(self, snap: SessionSnapshot) -> bool:
        return snap.mode in vm.MEMORY_MODES and snap.turn_count > 0 and not self.is_demo

    async def _persist_memory(self, snap: SessionSnapshot) -> None:
        mistakes = [f"{c.original} -> {c.corrected}" for c in snap.corrections]
        text = await self.services.tutor.memory_summary(
            snap.title, snap.transcripts, mistakes, snap.vocab_used
        )
        docs = self.services.docs
        profile = await get_profile(docs, snap.user_id, snap.email)
        note = {"at": datetime.now(UTC).isoformat(), "mode": snap.mode, "title": snap.title, "text": text}
        await update_profile(
            docs, snap.user_id, {"memory": append_capped(profile.get("memory"), [note], MEMORY_KEEP)}
        )


@router.websocket("/ws/{user_id}")
async def websocket_endpoint(websocket: WebSocket, user_id: str, token: str | None = Query(None)) -> None:
    payload = decode_access_token(token) if token else None
    if not payload or payload.get("sub") != user_id:
        await websocket.close(code=4001, reason="Invalid or missing authentication token")
        return
    await websocket.accept()
    services: Services = websocket.app.state.services
    services.usage.ws_connected()
    await VoiceConnection(websocket, user_id, services, payload).run()
