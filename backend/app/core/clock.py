"""Time helpers. "Today", streaks and leaderboard periods use Asia/Kolkata (UTC+5:30, no DST).

A fixed offset is used instead of zoneinfo so the slim container needs no tz database.
Tests can monkeypatch ``now`` to move the clock.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30), name="IST")


def now() -> datetime:
    return datetime.now(UTC)


def now_iso() -> str:
    return now().isoformat()


def today_ist(at: datetime | None = None) -> str:
    return (at or now()).astimezone(IST).date().isoformat()


def ist_date(at: datetime | None = None) -> date:
    return (at or now()).astimezone(IST).date()


def shift_day(day: str, days: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=days)).isoformat()


def week_key(day: date | None = None) -> str:
    """ISO week key, e.g. ``2027-W01``."""
    d = day or ist_date()
    year, week, _ = d.isocalendar()
    return f"{year}-W{week:02d}"


def week_days(day: date | None = None) -> list[str]:
    """Monday..Sunday of the ISO week containing ``day`` (IST)."""
    d = day or ist_date()
    monday = d - timedelta(days=d.weekday())
    return [(monday + timedelta(days=i)).isoformat() for i in range(7)]


def week_ends_at(day: date | None = None) -> str:
    """Next Monday 00:00 IST, as an ISO timestamp with offset."""
    d = day or ist_date()
    monday = d - timedelta(days=d.weekday()) + timedelta(days=7)
    return datetime(monday.year, monday.month, monday.day, tzinfo=IST).isoformat()


def last_days(days: int, at: datetime | None = None) -> list[str]:
    """The last ``days`` IST dates, oldest first, ending today."""
    end = ist_date(at)
    return [(end - timedelta(days=i)).isoformat() for i in range(days - 1, -1, -1)]


def parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
