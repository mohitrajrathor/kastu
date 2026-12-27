"""In-process rolling window of turn latency metrics."""

from __future__ import annotations

import math
from collections import deque
from typing import Any

METRIC_FIELDS = ("sttMs", "llmFirstTokenMs", "firstAudioMs", "grammarMs", "totalMs", "keySwitches")


def percentile(values: list[float], pct: float) -> float | None:
    """Nearest-rank percentile."""
    if not values:
        return None
    s = sorted(values)
    k = max(0, min(len(s) - 1, math.ceil(pct / 100.0 * len(s)) - 1))
    return s[k]


def summarize(rows: list[dict[str, Any]], fields: tuple[str, ...] = METRIC_FIELDS) -> dict[str, Any]:
    out: dict[str, Any] = {"count": len(rows)}
    for f in fields:
        vals = [float(r[f]) for r in rows if isinstance(r.get(f), (int, float))]
        out[f] = {"p50": percentile(vals, 50), "p95": percentile(vals, 95), "n": len(vals)}
    return out


class TurnMetricsStore:
    def __init__(self, maxlen: int = 500) -> None:
        self._rows: deque[dict[str, Any]] = deque(maxlen=maxlen)
        self.total_turns = 0

    def record(self, metrics: dict[str, Any]) -> None:
        self._rows.append(dict(metrics))
        self.total_turns += 1

    def summary(self) -> dict[str, Any]:
        s = summarize(list(self._rows))
        s["window"] = self._rows.maxlen
        s["totalTurns"] = self.total_turns
        return s
