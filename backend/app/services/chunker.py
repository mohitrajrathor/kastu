"""Incremental sentence chunker: turns a token stream into TTS-sized sentences."""

from __future__ import annotations

import re

# Words ending in "." that do not end a sentence.
_ABBREVIATIONS = {
    "mr",
    "mrs",
    "ms",
    "dr",
    "prof",
    "sr",
    "jr",
    "st",
    "vs",
    "etc",
    "e.g",
    "i.e",
    "approx",
    "no",
}
_TERMINATORS = ".!?…"
_CLOSERS = "\"')]”’"

_MARKDOWN_RE = re.compile(r"[*_#`~>|]+")
_BRACKETS_RE = re.compile(r"\[[^\]]*\]")  # Orpheus treats [..] as vocal directions
_EMOJI_RE = re.compile("[\U0001f000-\U0001faff\u2600-\u27bf\ufe0f]")
_WS_RE = re.compile(r"\s+")


def clean_for_speech(text: str) -> str:
    text = _BRACKETS_RE.sub(" ", text)
    text = _MARKDOWN_RE.sub(" ", text)
    text = _EMOJI_RE.sub("", text)
    return _WS_RE.sub(" ", text).strip()


def _cut_index(text: str, max_chars: int) -> int:
    """Best split index (inclusive) within the first max_chars chars: clause > word > hard cut."""
    window = text[: max_chars + 1]
    cut = -1
    for sep in (", ", "; ", ": ", " - ", " — "):
        cut = max(cut, window.rfind(sep))
    if cut < max_chars // 3:
        cut = window.rfind(" ")
    if cut <= 0:
        cut = max_chars - 1
    return cut


def split_long(text: str, max_chars: int) -> list[str]:
    """Split text so that no part is longer than max_chars."""
    out: list[str] = []
    while len(text) > max_chars:
        cut = _cut_index(text, max_chars)
        out.append(text[: cut + 1].strip())
        text = text[cut + 1 :].strip()
    if text:
        out.append(text)
    return out


class SentenceChunker:
    """Feed streamed text deltas; get back complete sentences ready for TTS.

    * splits on . ! ? … followed by whitespace (abbreviations and decimals are kept intact)
    * sentences shorter than ``min_chars`` are merged with the following one (fewer TTS calls)
    * nothing longer than ``max_chars`` is emitted (Groq Orpheus input limit is 200 chars)
    """

    def __init__(self, min_chars: int = 12, max_chars: int = 200) -> None:
        self.min_chars = min_chars
        self.max_chars = max_chars
        self._buf = ""
        self._pending = ""  # short sentence waiting to be merged

    def _boundary(self) -> int:
        """Index just past the first sentence terminator followed by whitespace, or -1."""
        buf = self._buf
        i = 0
        while i < len(buf):
            ch = buf[i]
            if ch in _TERMINATORS:
                j = i + 1
                while j < len(buf) and (buf[j] in _TERMINATORS or buf[j] in _CLOSERS):
                    j += 1
                if j >= len(buf):
                    return -1  # need more text to decide
                if buf[j].isspace():
                    if ch == "." and self._is_abbreviation(buf, i):
                        i = j
                        continue
                    return j
                i = j
                continue
            i += 1
        return -1

    @staticmethod
    def _is_abbreviation(buf: str, dot: int) -> bool:
        start = dot
        while start > 0 and not buf[start - 1].isspace():
            start -= 1
        word = buf[start:dot].lower().strip("\"'(")
        if word in _ABBREVIATIONS:
            return True
        # single initials like "A." in "J. K. Rowling"
        return len(word) == 1 and word.isalpha() and buf[start].isupper() and buf[start] != "I"

    def _emit(self, sentence: str) -> list[str]:
        sentence = clean_for_speech(sentence)
        if not sentence:
            return []
        combined = f"{self._pending} {sentence}".strip() if self._pending else sentence
        if len(combined) < self.min_chars:
            self._pending = combined
            return []
        self._pending = ""
        return split_long(combined, self.max_chars)

    def feed(self, delta: str) -> list[str]:
        self._buf += delta
        out: list[str] = []
        while True:
            b = self._boundary()
            if b < 0:
                break
            sentence, self._buf = self._buf[:b], self._buf[b:].lstrip()
            out.extend(self._emit(sentence))
        # Guard against a runaway sentence with no terminator.
        while len(self._buf) > self.max_chars * 2:
            cut = _cut_index(self._buf, self.max_chars)
            head, self._buf = self._buf[: cut + 1], self._buf[cut + 1 :].lstrip()
            out.extend(self._emit(head))
        return out

    def flush(self) -> list[str]:
        rest = clean_for_speech(self._buf)
        self._buf = ""
        combined = f"{self._pending} {rest}".strip() if self._pending else rest
        self._pending = ""
        return split_long(combined, self.max_chars) if combined else []
