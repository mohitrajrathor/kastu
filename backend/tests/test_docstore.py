from app.core import clock
from app.services.docstore import MemoryDocStore, build_docstore, nest
from app.services.storage import MemoryRepository


async def test_get_set_merge_delete() -> None:
    db = MemoryDocStore()
    assert await db.get("c", "a") is None
    await db.set("c", "a", {"x": 1, "m": {"p": 1, "q": 2}})
    await db.set("c", "a", {"m": {"q": 3, "r": 4}, "y": 2}, merge=True)
    assert await db.get("c", "a") == {"x": 1, "y": 2, "m": {"p": 1, "q": 3, "r": 4}}
    await db.set("c", "a", {"z": 1})  # no merge: replace
    assert await db.get("c", "a") == {"z": 1}
    got = await db.get("c", "a")
    assert got is not None
    got["z"] = 99  # returned docs are copies
    assert (await db.get("c", "a")) == {"z": 1}
    await db.delete("c", "a")
    assert await db.get("c", "a") is None
    assert db.ops.writes == 4 and db.ops.reads == 6


async def test_where_eq_orders_by_id_and_limits() -> None:
    db = MemoryDocStore()
    for doc_id in ("c", "a", "b", "d"):
        await db.set("col", doc_id, {"v": doc_id != "d"})
    hits = await db.where_eq("col", "v", True, limit=2)
    assert [h[0] for h in hits] == ["a", "b"]
    assert await db.where_eq("col", "v", "nope") == []


async def test_increment_creates_and_nests() -> None:
    db = MemoryDocStore()
    await db.increment("s", "u_1", {"secondsSpoken": 30, "errorsByType.tense": 2}, extra={"userId": "u"})
    await db.increment(
        "s", "u_1", {"secondsSpoken": 15.5, "errorsByType.tense": 1, "errorsByType.article": 1}
    )
    assert await db.get("s", "u_1") == {
        "secondsSpoken": 45.5,
        "errorsByType": {"tense": 3, "article": 1},
        "userId": "u",
    }
    many = await db.get_many("s", ["u_1", "missing"])
    assert list(many) == ["u_1"]


def test_nest_and_shared_ops() -> None:
    assert nest({"a.b": 1, "a.c": 2, "d": 3}) == {"a": {"b": 1, "c": 2}, "d": 3}
    repo = MemoryRepository()
    store = build_docstore(repo)
    assert store.ops is repo.ops


def test_clock_helpers() -> None:
    from datetime import UTC, date, datetime

    late_utc = datetime(2026, 12, 31, 20, 0, tzinfo=UTC)  # 01:30 IST on Jan 1st
    assert clock.today_ist(late_utc) == "2027-01-01"
    assert clock.week_key(date(2027, 1, 1)) == "2026-W53"
    assert clock.week_key(date(2027, 1, 4)) == "2027-W01"
    assert clock.week_days(date(2027, 1, 6))[0] == "2027-01-04"
    assert clock.shift_day("2027-01-01", -1) == "2026-12-31"
    assert clock.last_days(3, late_utc) == ["2026-12-30", "2026-12-31", "2027-01-01"]
