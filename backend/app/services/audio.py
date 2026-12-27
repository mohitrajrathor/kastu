"""Small audio helpers: container sniffing and WAV generation (for mocks / bench)."""

from __future__ import annotations

import io
import math
import struct
import wave


def sniff_audio(data: bytes) -> tuple[str, str]:
    """Return (filename, mime) for an uploaded utterance based on magic bytes."""
    head = data[:16]
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        return "utterance.webm", "audio/webm"
    if head.startswith(b"OggS"):
        return "utterance.ogg", "audio/ogg"
    if head.startswith(b"RIFF") and data[8:12] == b"WAVE":
        return "utterance.wav", "audio/wav"
    if data[4:8] == b"ftyp":
        return "utterance.m4a", "audio/mp4"
    if head.startswith(b"ID3") or head[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        return "utterance.mp3", "audio/mpeg"
    if head.startswith(b"fLaC"):
        return "utterance.flac", "audio/flac"
    return "utterance.webm", "audio/webm"


def make_wav(duration_s: float = 0.3, freq_hz: float = 440.0, sample_rate: int = 16000) -> bytes:
    """Generate a mono 16-bit PCM WAV containing a sine tone (freq 0 -> silence)."""
    n = int(duration_s * sample_rate)
    frames = bytearray()
    for i in range(n):
        v = 0.0 if freq_hz <= 0 else 0.3 * math.sin(2 * math.pi * freq_hz * i / sample_rate)
        frames += struct.pack("<h", int(v * 32767))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(bytes(frames))
    return buf.getvalue()


def is_wav(data: bytes) -> bool:
    return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WAVE"
