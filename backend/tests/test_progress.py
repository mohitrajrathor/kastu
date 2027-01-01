from fastapi.testclient import TestClient

from app.core import clock
from app.services import srs
from app.services.container import Services
from app.services.profiles import update_profile
from app.services.progress import aggregate
from app.services.stats import bump_daily


def test_aggregate_math() -> None:
    days = {
        "2027-01-01": {"wordsSpoken": 200, "errors": 4, "errorsByType": {"tense": 3, "article": 1}, "secondsSpoken": 120,
                       "practiceDone": 1, "quizCorrect": 6, "quizTotal": 8, "wpmSum": 150, "wpmCount": 1,
                       "writingSum": 70, "writingCount": 1, "voiceSessions": 1, "articlesRead": 1, "reviews": 5},
        "2027-01-02": {},
        "2027-01-03": {"wordsSpoken": 100, "errors": 5, "errorsByType": {"tense": 1}, "wpmSum": 360, "wpmCount": 2,
                       "quizCorrect": 2, "quizTotal": 2},
    }  # fmt: skip
    items = {"a": dict(srs.new_card("a", "vocab", "", "", "", ""), interval=25, due="2099-01-01")}
    out = aggregate({"level": 3, "onboarding": {"level": 2}, "gameBests": {"word-sprint": 80}}, items, days)
    assert out["totals"] == {"practiceSessions": 1, "voiceSessions": 1, "minutesSpoken": 2.0, "wordsSpoken": 300,
                             "articlesRead": 1, "reviews": 5}  # fmt: skip
    assert out["errors"] == {"per100Words": 3.0, "byType": {"tense": 4, "article": 1}}
    assert [t["errorsPer100"] for t in out["trend"]] == [2.0, 0.0, 5.0]
    assert out["quiz"]["accuracy"] == 0.8
    assert out["reading"] == {
        "latestWpm": 180,
        "history": [{"date": "2027-01-01", "wpm": 150}, {"date": "2027-01-03", "wpm": 180}],
    }
    assert out["writing"]["avgScore"] == 70
    assert out["vocab"] == {"learning": 0, "mastered": 1, "due": 0}
    assert out["level"] == {"current": 3, "onboarding": 2}
    assert out["games"] == {"wordSprintBest": 80, "phraseMatchBest": None}


async def test_progress_route(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    await bump_daily(services.docs, "user-123", {"wordsSpoken": 50, "errors": 1, "errorsByType.tense": 1})
    await update_profile(services.docs, "user-123", {"level": 2})
    p = client.get("/api/progress?days=7", headers=auth).json()
    assert set(p) == {
        "streak",
        "totals",
        "errors",
        "trend",
        "vocab",
        "quiz",
        "reading",
        "writing",
        "level",
        "games",
    }
    assert len(p["trend"]) == 7 and p["trend"][-1]["date"] == clock.today_ist()
    assert p["trend"][-1]["wordsSpoken"] == 50 and p["errors"]["per100Words"] == 2.0
    assert p["quiz"]["accuracy"] is None and p["level"]["current"] == 2
    assert client.get("/api/progress?days=0", headers=auth).status_code == 422
