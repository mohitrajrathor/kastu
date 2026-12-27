"""Speech-to-text: Groq Whisper (whole utterance) + mock."""

from __future__ import annotations

import asyncio
from typing import Protocol

from app.services.audio import sniff_audio
from app.services.groq_pool import GroqClient


class STTService(Protocol):
    async def transcribe(self, audio: bytes) -> str: ...


class GroqWhisperSTT:
    def __init__(self, client: GroqClient, model: str, prompt: str, language: str = "en") -> None:
        self.client = client
        self.model = model
        self.prompt = prompt
        self.language = language

    async def transcribe(self, audio: bytes) -> str:
        filename, mime = sniff_audio(audio)
        data = await self.client.post_multipart(
            "audio/transcriptions",
            self.model,
            data={
                "language": self.language,
                "prompt": self.prompt,
                "response_format": "verbose_json",  # includes `duration` for usage/cost
                "temperature": "0",
            },
            files={"file": (filename, audio, mime)},
            kind="stt",
        )
        return str(data.get("text", "")).strip()


class MockSTT:
    def __init__(
        self, text: str = "Yesterday I go to the market with my friend.", delay: float = 0.0
    ) -> None:
        self.text = text
        self.delay = delay
        self.calls = 0

    async def transcribe(self, audio: bytes) -> str:
        self.calls += 1
        if self.delay:
            await asyncio.sleep(self.delay)
        return self.text
