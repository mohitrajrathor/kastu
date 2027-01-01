import json

from app.services.llm import MockGrammarChecker, check_full, parse_corrections, parse_suggestions
from app.services.tutor import MockTutor, truncate_words


def test_parse_suggestions() -> None:
    raw = json.dumps({
        "corrections": [],
        "suggestions": [
            {"type": "phrasal_verb", "original": "postpone", "suggestion": "put off", "explanation": "More natural."},
            {"type": "idiom", "original": "a", "suggestion": "b", "explanation": ""},  # unknown type
            {"type": "phrase", "original": "same", "suggestion": "Same", "explanation": ""},  # no change
            {"type": "vocabulary", "original": "very big", "suggestion": "huge", "explanation": ""},
            {"type": "phrase", "original": "x", "suggestion": "y", "explanation": ""},  # over the cap of 2
        ],
    })  # fmt: skip
    out = parse_suggestions(raw)
    assert [s.suggestion for s in out] == ["put off", "huge"]
    assert parse_suggestions("not json") == [] and parse_suggestions({"suggestions": "x"}) == []
    assert parse_corrections(raw) == []  # older callers unaffected


async def test_check_full_falls_back_to_check() -> None:
    class OldChecker:
        async def check(self, utterance: str) -> list:  # type: ignore[type-arg]
            return []

    res = await check_full(OldChecker(), "hello there")  # type: ignore[arg-type]
    assert res.corrections == [] and res.suggestions == []
    mock = MockGrammarChecker(
        suggestions=[{"type": "phrase", "original": "a b", "suggestion": "c d", "explanation": ""}]
    )
    assert len((await check_full(mock, "x")).suggestions) == 1


async def test_mock_tutor_is_deterministic() -> None:
    t = MockTutor()
    a = await t.score_summary("T", "body", "one two three four five six seven eight nine ten")
    b = await t.score_summary("T", "body", "one two three four five six seven eight nine ten")
    assert a == b and a.score == 60 and a.betterVersion
    memo = await t.memory_summary("UPI", ["a b", "c"], ["I go -> I went"], ["vendor"])
    assert "UPI" in memo and "vendor" in memo and len(memo.split()) <= 80
    assert (await t.assess_speaking([], 0, 0)).speakingScore == 0
    s = await t.assess_speaking(["I live in Pune and work in a bank"], 100, 5)
    assert 0 < s.speakingScore <= 100
    assert truncate_words("w " * 100, 80).count("w") == 80
