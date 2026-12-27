from app.services.chunker import SentenceChunker, clean_for_speech


def feed_tokens(text: str, chunker: SentenceChunker | None = None) -> list[str]:
    c = chunker or SentenceChunker()
    out: list[str] = []
    # simulate token-by-token streaming
    for i in range(0, len(text), 3):
        out += c.feed(text[i : i + 3])
    return out + c.flush()


def test_splits_sentences_while_streaming() -> None:
    c = SentenceChunker()
    assert c.feed("That sounds wonderful! What did") == ["That sounds wonderful!"]
    assert c.feed(" you buy there? I") == ["What did you buy there?"]
    assert c.flush() == ["I"]


def test_token_stream_equivalence() -> None:
    text = "Great job today. Where did you go? Tell me more!"
    assert feed_tokens(text) == ["Great job today.", "Where did you go?", "Tell me more!"]


def test_abbreviations_and_decimals_do_not_split() -> None:
    text = "Dr. Rao paid 3.5 lakh for it, e.g. a big amount. Wow, really?"
    assert feed_tokens(text) == ["Dr. Rao paid 3.5 lakh for it, e.g. a big amount.", "Wow, really?"]


def test_short_sentences_are_merged() -> None:
    assert feed_tokens("Oh! Nice. That is a lovely plan for the weekend.") == [
        "Oh! Nice. That is a lovely plan for the weekend."
    ]


def test_nothing_exceeds_max_chars() -> None:
    long = ("I really enjoyed hearing about your trip to the mountains, " * 8).strip() + "."
    parts = feed_tokens(long, SentenceChunker(max_chars=200))
    assert parts and all(len(p) <= 200 for p in parts)
    assert " ".join(parts).replace("  ", " ") == long


def test_quotes_after_terminator() -> None:
    assert feed_tokens('She said "Hello there." Then she left the room.') == [
        'She said "Hello there."',
        "Then she left the room.",
    ]


def test_clean_for_speech_strips_markup_and_directions() -> None:
    assert clean_for_speech("**Great** job [cheerful] today 😊") == "Great job today"
