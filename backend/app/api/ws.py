"""WebSocket voice protocol — see .scratch/CONTRACT.md ("WebSocket protocol")."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import time
import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState

from app.api.topics import get_topic
from app.core.security import decode_access_token
from app.core.tasks import spawn
from app.services.container import Services
from app.services.llm import Message, build_reply_system_prompt
from app.services.turn import Turn, TurnOptions

logger = logging.getLogger(__name__)
router = APIRouter(tags=["websocket"])

SESSION_END_GRACE_S = 10.0
MAX_HISTORY = 12


class VoiceConnection:
    def __init__(self, ws: WebSocket, user_id: str, services: Services) -> None:
        self.ws = ws
        self.user_id = user_id
        self.services = services
        self.settings = services.settings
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

    # ------------------------------------------------------------------ io
    async def emit(self, msg: dict[str, Any] | bytes) -> None:
        async with self._send_lock:
            if self.ws.client_state != WebSocketState.CONNECTED:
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
        if self.turn_task is not None and not self.turn_task.done():
            self.turn_task.cancel()
            with contextlib.suppress(BaseException):
                await self.turn_task
        if self.session_started and not self.session_saved:
            self._persist_session()
        if self.ws.client_state == WebSocketState.CONNECTED:
            with contextlib.suppress(Exception):
                await self.ws.close()

    # ------------------------------------------------------------------ audio
    async def on_audio(self, data: bytes) -> None:
        if not data or self.overflow:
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
        elif kind == "session_start":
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
        if self.session_started and not self.session_saved:
            self._persist_session()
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
        self.services.usage.session_started(self.user_id, self.topic.id)
        await self.emit({"type": "voice_state", "state": "IDLE"})

    async def _utterance_end(self) -> None:
        t0 = time.perf_counter()
        audio = bytes(self.buffer)
        self.buffer = bytearray()
        self.buffer_started = None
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
        turn = Turn(s.stt, s.llm, s.grammar, s.tts, self.emit, TurnOptions())
        self.turn_task = asyncio.create_task(self._run_turn(turn, audio, t0, prev))

    async def _run_turn(self, turn: Turn, audio: bytes, t0: float, prev: asyncio.Task[None] | None) -> None:
        if prev is not None and not prev.done():
            await asyncio.wait([prev])
        self.current_turn = turn
        system_prompt = build_reply_system_prompt(self.topic.title, self.topic.promptContext)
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
            return
        self.turn_count += 1
        self.services.usage.turn_completed(
            self.user_id,
            self.topic.id,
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
        if result.corrections:
            spawn(
                self.services.repo.add_grammar_errors(self.user_id, self.session_id, result.corrections),
                name="persist-grammar-errors",
            )

    async def _session_end(self) -> None:
        task = self.turn_task
        if task is not None and not task.done():
            if self.current_turn is not None:
                self.current_turn.interrupt()
            _, pending = await asyncio.wait([task], timeout=SESSION_END_GRACE_S)
            for t in pending:
                t.cancel()
        duration = max(1, int(time.monotonic() - self.started_mono))
        self._persist_session()
        await self.emit(
            {
                "type": "session_summary",
                "sessionId": self.session_id,
                "durationSeconds": duration,
                "turnCount": self.turn_count,
            }
        )

    def _persist_session(self) -> None:
        self.session_saved = True
        duration = max(1, int(time.monotonic() - self.started_mono))
        self.services.usage.session_ended(self.user_id, self.topic.id, duration, self.turn_count)
        record = {
            "userId": self.user_id,
            "sessionId": self.session_id,
            "mode": "conversation",
            "topic": self.topic.id,
            "startedAt": self.started_iso,
            "endedAt": datetime.now(UTC).isoformat(),
            "durationSeconds": duration,
            "turnCount": self.turn_count,
        }
        spawn(self.services.repo.save_session(record), name="persist-session")


@router.websocket("/ws/{user_id}")
async def websocket_endpoint(websocket: WebSocket, user_id: str, token: str | None = Query(None)) -> None:
    payload = decode_access_token(token) if token else None
    if not payload or payload.get("sub") != user_id:
        await websocket.close(code=4001, reason="Invalid or missing authentication token")
        return
    await websocket.accept()
    services: Services = websocket.app.state.services
    services.usage.ws_connected()
    await VoiceConnection(websocket, user_id, services).run()
