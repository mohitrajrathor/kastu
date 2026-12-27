"""Text-to-speech: Groq Orpheus (/audio/speech, WAV) per sentence + mock."""

from __future__ import annotations

import asyncio
from typing import Protocol

from app.services.audio import is_wav, make_wav
from app.services.groq_pool import GroqAPIError, GroqClient


class TTSService(Protocol):
    async def synthesize(self, text: str) -> bytes:
        """Return one complete WAV file for ``text`` (<= 200 chars)."""
        ...


class GroqTTS:
    def __init__(self, client: GroqClient, model: str, voice: str) -> None:
        self.client = client
        self.model = model
        self.voice = voice

    async def synthesize(self, text: str) -> bytes:
        audio = await self.client.post_bytes(
            "audio/speech",
            self.model,
            {"input": text, "voice": self.voice, "response_format": "wav"},
            kind="tts",
        )
        if not is_wav(audio):
            raise GroqAPIError(502, "TTS response was not a WAV file")
        return audio


class MockTTS:
    def __init__(self, delay: float = 0.0, fail: bool = False) -> None:
        self.delay = delay
        self.fail = fail
        self.calls: list[str] = []

    async def synthesize(self, text: str) -> bytes:
        self.calls.append(text)
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail:
            raise GroqAPIError(503, "mock TTS failure")
        return make_wav(duration_s=0.05, freq_hz=0)
