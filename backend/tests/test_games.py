from typing import Any

from fastapi.testclient import TestClient

from app.services import community, games
from app.services.container import Services
from app.services.stats import bump_daily
from tests.conftest import bearer


def rounds(services: Services) -> dict[str, Any]:
    return services.docs.data[games.ROUNDS]  # type: ignore[attr-defined,no-any-return]


def test_scoring_rules() -> None:
    qs = [{"id": "a", "answer": 1}, {"id": "b", "answer": 2}, {"id": "c", "answer": 0}]
    score, correct, total, res = games.score_word_sprint(
        qs,
        [
            {"id": "a", "choice": 1, "ms": 800},  # 10 + round(4.2) = 14
            {"id": "a", "choice": 1, "ms": 0},  # duplicate ignored
            {"id": "b", "choice": 0, "ms": 100},  # wrong
            {"id": "c", "choice": 0, "ms": 7000},  # 10 + 0
            {"id": "zz", "choice": 0, "ms": 1},
        ],
    )
    assert (score, correct, total) == (24, 2, 3) and len(res) == 3
    pairs = {f"s{i}": f"p{i}" for i in range(1, 7)}
    assert games.score_phrase_match(pairs, pairs, 20000)[:3] == (90 + 10, 6, 6)
    assert games.score_phrase_match(pairs, {"s1": "p1", "s2": "p3"}, 0)[:3] == (15 + 5, 1, 6)
    assert games.score_phrase_match(pairs, {}, 0)[0] == 0


def test_word_sprint_round_and_submit(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    rnd = client.get("/api/games/word-sprint/round", headers=auth).json()
    assert rnd["durationSec"] == 60 and len(rnd["questions"]) == 12  # fixture has 12 words
    assert all(set(q) == {"id", "word", "options"} and len(q["options"]) == 4 for q in rnd["questions"])
    stored = rounds(services)[rnd["roundId"]]["questions"]
    answers = [{"id": q["id"], "choice": q["answer"], "ms": 500} for q in stored[:5]]
    r = client.post(
        f"/api/games/word-sprint/{rnd['roundId']}", json={"answers": answers}, headers=auth
    ).json()
    assert r == {
        "score": 5 * (10 + 4),
        "correct": 5,
        "total": 12,
        "personalBest": 70,
        "rank": 1,
        "isPersonalBest": True,
    }
    again = client.post(f"/api/games/word-sprint/{rnd['roundId']}", json={"answers": answers}, headers=auth)
    assert again.status_code == 410
    assert client.post("/api/games/word-sprint/nope", json={"answers": []}, headers=auth).status_code == 404

    # a worse round keeps the best; an expired round is 410
    rnd2 = client.get("/api/games/word-sprint/round", headers=auth).json()
    r2 = client.post(f"/api/games/word-sprint/{rnd2['roundId']}", json={"answers": []}, headers=auth).json()
    assert r2["score"] == 0 and r2["personalBest"] == 70 and r2["isPersonalBest"] is False
    rnd3 = client.get("/api/games/word-sprint/round", headers=auth).json()
    rounds(services)[rnd3["roundId"]]["createdTs"] -= 121
    assert (
        client.post(
            f"/api/games/word-sprint/{rnd3['roundId']}", json={"answers": []}, headers=auth
        ).status_code
        == 410
    )

    # other user's round
    rnd4 = client.get("/api/games/word-sprint/round", headers=auth).json()
    other = bearer("u2", "ravi@example.com")
    assert (
        client.post(
            f"/api/games/word-sprint/{rnd4['roundId']}", json={"answers": []}, headers=other
        ).status_code
        == 404
    )


def test_phrase_match(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    rnd = client.get("/api/games/phrase-match/round", headers=auth).json()
    assert rnd["durationSec"] == 90 and len(rnd["situations"]) == 6 and len(rnd["phrases"]) == 6
    pairs = rounds(services)[rnd["roundId"]]["pairs"]
    r = client.post(
        f"/api/games/phrase-match/{rnd['roundId']}", json={"matches": pairs, "ms": 40000}, headers=auth
    ).json()
    assert r["score"] == 90 and r["correct"] == 6 and r["total"] == 6
    assert services.docs.data["item_stats"]  # type: ignore[attr-defined]


def play(client: TestClient, services: Services, headers: dict[str, str], n_right: int) -> dict[str, Any]:
    rnd = client.get("/api/games/word-sprint/round", headers=headers).json()
    stored = rounds(services)[rnd["roundId"]]["questions"]
    answers = [{"id": q["id"], "choice": q["answer"], "ms": 6000} for q in stored[:n_right]]
    out: dict[str, Any] = client.post(
        f"/api/games/word-sprint/{rnd['roundId']}", json={"answers": answers}, headers=headers
    ).json()
    return out


def test_leaderboards_and_visibility(client: TestClient, services: Services) -> None:
    a, b, c = (
        bearer("ua", "asha@example.com"),
        bearer("ub", "bala@example.com"),
        bearer("uc", "chitra@example.com"),
    )
    play(client, services, a, 3)
    play(client, services, b, 5)
    assert play(client, services, c, 1)["rank"] == 3
    board = client.get("/api/leaderboard?game=word-sprint&period=day", headers=a).json()
    assert [e["displayName"] for e in board["entries"]] == ["Bala", "Asha", "Chitra"]
    assert board["you"] == {"rank": 2, "score": 30} and board["entries"][1]["isYou"] is True
    assert board["period"] == "day"

    # b hides from the community: gone from others' boards, still sees own rank
    client.patch("/api/me/profile", json={"showInCommunity": False}, headers=b)
    board = client.get("/api/leaderboard?game=word-sprint&period=week", headers=a).json()
    assert [e["displayName"] for e in board["entries"]] == ["Asha", "Chitra"] and board["you"]["rank"] == 1
    own = client.get("/api/leaderboard?game=word-sprint&period=all", headers=b).json()
    assert own["you"] == {"rank": 1, "score": 50}
    # rename shows up
    client.patch("/api/me/profile", json={"displayName": "Asha R"}, headers=a)
    board = client.get("/api/leaderboard?game=word-sprint&period=all", headers=c).json()
    assert board["entries"][0]["displayName"] == "Asha R"
    empty = client.get("/api/leaderboard?game=phrase-match&period=day", headers=a).json()
    assert empty["entries"] == [] and empty["you"] is None
    assert client.get("/api/leaderboard?game=chess", headers=a).status_code == 422


def test_board_keeps_top_100() -> None:
    entries = {f"u{i}": {"score": i, "at": "t", "displayName": str(i)} for i in range(150)}
    kept = games._trim(entries)
    assert len(kept) == 100 and "u149" in kept and "u0" not in kept


async def test_challenge_and_feed(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    ch = client.get("/api/community/challenge", headers=auth).json()
    assert set(ch) == {"id", "title", "description", "goal", "progress", "endsAt", "participants"}
    assert ch["progress"] == 0 and ch["participants"] == 0
    chal, _ = community.challenge_for()
    await bump_daily(services.docs, "user-123", {chal.metric: 3 * int(chal.divisor)})
    ch = client.get("/api/community/challenge", headers=auth).json()
    assert ch["progress"] == 3 and ch["participants"] == 1

    for i in range(3):
        await community.post(services.docs, f"u{i}", f"User {i}", "streak", f"text {i}")
    feed = client.get("/api/community/feed", headers=auth).json()
    assert [f["text"] for f in feed][:1] == ["text 2"] and set(feed[0]) == {
        "displayName",
        "kind",
        "text",
        "at",
    }
    assert community.feed_id(2000) < community.feed_id(1000)  # newer sorts first


async def test_streak_milestone_posts(services: Services) -> None:
    assert await community.maybe_post_streak(services.docs, "u", {"displayName": "Asha"}, 3)
    assert not await community.maybe_post_streak(services.docs, "u", {"displayName": "Asha"}, 4)
    assert not await community.maybe_post_streak(
        services.docs, "u", {"displayName": "A", "showInCommunity": False}, 7
    )


async def test_personal_best_posts(services: Services) -> None:
    assert await community.maybe_post_best(services.docs, "u", {"displayName": "Asha"}, "word-sprint", 42)
    assert not await community.maybe_post_best(services.docs, "u", {"displayName": "Asha"}, "word-sprint", 0)
    hidden = {"displayName": "A", "showInCommunity": False}
    assert not await community.maybe_post_best(services.docs, "u", hidden, "phrase-match", 50)
    feed = await community.read_feed(services.docs)
    assert [f["text"] for f in feed] == ["Asha set a new Word Sprint best: 42 points."]


async def test_concurrent_scores_are_not_lost(services: Services) -> None:
    docs = services.docs
    real_get = docs.get

    async def stale_get(collection: str, doc_id: str) -> Any:  # both players read the empty board
        return None if collection == games.BOARDS else await real_get(collection, doc_id)

    docs.get = stale_get  # type: ignore[method-assign]
    await games.post_score(docs, "word-sprint", "a", "A", True, 30)
    await games.post_score(docs, "word-sprint", "b", "B", True, 20)
    docs.get = real_get  # type: ignore[method-assign]
    board = await games.get_board(docs, "word-sprint", "week")
    assert {uid: e["score"] for uid, e in board.items()} == {"a": 30, "b": 20}
