"""Kastu backend benchmark.

  uv run python scripts/bench.py                 # offline key-pool sim (+ live if GROQ_API_KEYS set)
  uv run python scripts/bench.py --offline-only
  uv run python scripts/bench.py --turns 5 --gap 2

(a) Offline: drives the real KeyPool/GroqClient against a simulated Groq (httpx.MockTransport
    + virtual clock) with per-key quotas / a 429 storm, and reports % of requests served with
    1 key vs 2 keys.
(b) Live (GROQ_API_KEYS set): synthesizes a sample utterance with Groq TTS, then runs N turns
    end-to-end through the service layer (app.services.turn.Turn) and prints p50/p95 latencies,
    plus first-audio comparisons: parallel vs sequential grammar, per-sentence vs whole-reply TTS.

Prints a markdown report to stdout and writes JSON to scripts/bench_results.json.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import sys
import time
from pathlib import Path
from typing import Any

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services.groq_pool import GroqClient, GroqError, KeyPool, RateLimited  # noqa: E402
from app.services.metrics import summarize  # noqa: E402

RESULTS_PATH = Path(__file__).resolve().parent / "bench_results.json"
MODEL = "qwen/qwen3.8-27b"
SAMPLE_TEXT = "Yesterday I go to the market and buy many vegetable for my mother."


# =========================================================================== offline


class VirtualClock:
    def __init__(self) -> None:
        self.t = 0.0

    def __call__(self) -> float:
        return self.t


class SimulatedGroq:
    """Per-key fixed-window RPM quota; keys in `storm` always return 429."""

    def __init__(self, clock: VirtualClock, rpm: int, storm: set[str], storm_retry: float = 30.0):
        self.clock = clock
        self.rpm = rpm
        self.storm = storm
        self.storm_retry = storm_retry
        self.windows: dict[str, tuple[int, int]] = {}  # key -> (window index, count)
        self.http_calls = 0

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.http_calls += 1
        key = request.headers["authorization"].removeprefix("Bearer ")
        if key in self.storm:
            return httpx.Response(429, headers={"retry-after": str(self.storm_retry)})
        win = int(self.clock() // 60)
        w, count = self.windows.get(key, (win, 0))
        if w != win:
            w, count = win, 0
        if count >= self.rpm:
            reset = (win + 1) * 60 - self.clock()
            return httpx.Response(429, headers={"retry-after": f"{reset:.2f}"})
        self.windows[key] = (w, count + 1)
        return httpx.Response(200, json={"ok": True})


async def simulate(
    keys: list[str], storm: set[str], rpm: int, req_per_min: int, minutes: int
) -> dict[str, Any]:
    clock = VirtualClock()
    sim = SimulatedGroq(clock, rpm=rpm, storm=storm)
    pool = KeyPool(keys, default_cooldown=30.0, clock=clock)
    client = GroqClient(pool, transport=httpx.MockTransport(sim))
    total = req_per_min * minutes
    served = rate_limited = 0
    try:
        for i in range(total):
            clock.t = i * 60.0 / req_per_min
            try:
                await client.post_json("chat/completions", MODEL, {})
                served += 1
            except RateLimited:
                rate_limited += 1
            except GroqError:
                pass
    finally:
        await client.aclose()
    stats = pool.stats()
    # Baseline: naive round-robin over the same keys with no cooldown / failover.
    nclock = VirtualClock()
    nsim = SimulatedGroq(nclock, rpm=rpm, storm=storm)
    naive_served = 0
    for i in range(total):
        nclock.t = i * 60.0 / req_per_min
        req = httpx.Request(
            "POST", "https://sim/x", headers={"authorization": f"Bearer {keys[i % len(keys)]}"}
        )
        naive_served += nsim(req).status_code == 200
    return {
        "naiveRoundRobinServedPct": round(100.0 * naive_served / total, 1),
        "keys": len(keys),
        "requests": total,
        "served": served,
        "servedPct": round(100.0 * served / total, 1),
        "rateLimitedErrors": rate_limited,
        "http429s": stats["total429s"],
        "failoversAbsorbed": stats["rateLimitedAbsorbed"],
        "httpCallsPerRequest": round(sim.http_calls / total, 3),
    }


async def run_offline() -> dict[str, Any]:
    scenarios = {
        # key A is hammered by a 429 storm (e.g. daily quota exhausted); key B healthy.
        "storm_keyA_always_429": dict(storm={"A"}, rpm=30, req_per_min=20, minutes=5),
        # Both keys healthy but each capped at 30 RPM; workload 50 RPM (~ 12 voice turns/min).
        "quota_30rpm_load_50rpm": dict(storm=set(), rpm=30, req_per_min=50, minutes=5),
        # Overload beyond combined quota: failover squeezes out every remaining request.
        "quota_30rpm_load_70rpm": dict(storm=set(), rpm=30, req_per_min=70, minutes=5),
    }
    out: dict[str, Any] = {}
    for name, sc in scenarios.items():
        out[name] = {
            "1_key": await simulate(["A"], **sc),  # type: ignore[arg-type]
            "2_keys": await simulate(["A", "B"], **sc),  # type: ignore[arg-type]
            "params": {k: (sorted(v) if isinstance(v, set) else v) for k, v in sc.items()},
        }
    return out


def offline_markdown(res: dict[str, Any]) -> str:
    lines = [
        "## (a) Offline key-rotation simulation",
        "",
        "| scenario | keys | requests | served | served % | naive RR served % | 429s absorbed (failovers) | RateLimited errors | HTTP calls/req |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for name, r in res.items():
        for label in ("1_key", "2_keys"):
            s = r[label]
            lines.append(
                f"| {name} | {s['keys']} | {s['requests']} | {s['served']} | {s['servedPct']}% | {s['naiveRoundRobinServedPct']}% | "
                f"{s['failoversAbsorbed']} | {s['rateLimitedErrors']} | {s['httpCallsPerRequest']} |"
            )
    return "\n".join(lines)


# =========================================================================== live


class Collector:
    def __init__(self) -> None:
        self.events: list[dict[str, Any] | bytes] = []

    async def __call__(self, msg: dict[str, Any] | bytes) -> None:
        self.events.append(msg)

    def count(self, kind: str) -> int:
        return sum(1 for e in self.events if isinstance(e, dict) and e.get("type") == kind)


async def run_live(n_turns: int, gap: float) -> dict[str, Any]:
    from app.api.topics import get_topic
    from app.core.config import Settings
    from app.services.container import build_services
    from app.services.llm import build_reply_system_prompt
    from app.services.storage import MemoryRepository
    from app.services.turn import Turn, TurnOptions

    settings = Settings(environment="development", storage_backend="memory")
    svc = build_services(settings, repo=MemoryRepository())
    assert svc.pool is not None
    try:
        t = time.perf_counter()
        sample_wav = await svc.tts.synthesize(SAMPLE_TEXT)
        sample_tts_ms = round((time.perf_counter() - t) * 1000)
        topic = get_topic("daily-life")
        system = build_reply_system_prompt(topic.title, topic.promptContext)

        modes = {
            "parallel_grammar+per_sentence_tts": TurnOptions(),
            "sequential_grammar": TurnOptions(parallel_grammar=False),
            "whole_reply_tts": TurnOptions(per_sentence_tts=False),
        }
        # Modes are interleaved (A, B, C, A, B, C, ...) so that any Groq rate limiting
        # hits every mode equally. A turn only counts as "clean" if the real LLM replied
        # and every sentence got real TTS audio; fallbacks are reported, not averaged in,
        # because a browser-speech fallback "arrives" instantly and would skew latency.
        acc: dict[str, dict[str, Any]] = {
            name: {"rows": [], "ttsFallbacks": 0, "replyFallbacks": 0, "errors": 0} for name in modes
        }
        for i in range(n_turns):
            for name, opts in modes.items():
                a = acc[name]
                col = Collector()
                turn = Turn(svc.stt, svc.llm, svc.grammar, svc.tts, col, opts)
                res = await turn.run(sample_wav, system, [], t0=time.perf_counter())
                fb = col.count("tts_fallback")
                a["ttsFallbacks"] += fb
                a["errors"] += col.count("error")
                reply_ok = res.ok and res.metrics.get("llmFirstTokenMs") is not None
                if res.ok and not reply_ok:
                    a["replyFallbacks"] += 1
                if reply_ok and fb == 0:
                    a["rows"].append(res.metrics)
                if gap:
                    await asyncio.sleep(gap)
            print(f"  round {i + 1}/{n_turns} done", file=sys.stderr)
        results: dict[str, Any] = {}
        for name, a in acc.items():
            results[name] = {
                "summary": summarize(a["rows"]),
                "clean": len(a["rows"]),
                "ttsFallbacks": a["ttsFallbacks"],
                "replyFallbacks": a["replyFallbacks"],
                "errors": a["errors"],
            }
        return {
            "turnsPerMode": n_turns,
            "sampleText": SAMPLE_TEXT,
            "sampleTtsMs": sample_tts_ms,
            "models": {
                "stt": settings.groq_stt_model,
                "chat": settings.groq_chat_model,
                "grammar": settings.groq_grammar_model,
                "tts": f"{settings.groq_tts_model} / {settings.groq_tts_voice}",
            },
            "modes": results,
            "keyPool": svc.pool.stats(),
        }
    finally:
        await svc.aclose()


def live_markdown(res: dict[str, Any]) -> str:
    fields = ("sttMs", "llmFirstTokenMs", "firstAudioMs", "grammarMs", "totalMs", "keySwitches")
    lines = [
        f"## (b) Live end-to-end ({res['turnsPerMode']} turns per mode)",
        "",
        f"Models: {res['models']}",
        "",
        "| mode | clean turns | " + " | ".join(f"{f} p50 / p95" for f in fields)
        + " | tts_fallback | reply_fallback | errors |",
        "|---|---|" + "---|" * len(fields) + "---|---|---|",
    ]

    def fmt(v: Any) -> str:
        return "-" if v is None else f"{v:.0f}"

    for name, r in res["modes"].items():
        s = r["summary"]
        cells = [f"{fmt(s[f]['p50'])} / {fmt(s[f]['p95'])}" for f in fields]
        lines.append(
            f"| {name} | {r['clean']}/{res['turnsPerMode']} | " + " | ".join(cells)
            + f" | {r['ttsFallbacks']} | {r['replyFallbacks']} | {r['errors']} |"
        )

    base = res["modes"]["parallel_grammar+per_sentence_tts"]["summary"]["firstAudioMs"]["p50"]
    seq = res["modes"]["sequential_grammar"]["summary"]["firstAudioMs"]["p50"]
    whole = res["modes"]["whole_reply_tts"]["summary"]["firstAudioMs"]["p50"]
    lines += ["", "| first-audio comparison (p50 ms) | kastu default | variant | kastu is faster by |", "|---|---|---|---|"]
    for label, other in (("parallel vs sequential grammar", seq), ("per-sentence vs whole-reply TTS", whole)):
        saved = "-" if base is None or other is None else f"{other - base:.0f}"
        lines.append(f"| {label} | {fmt(base)} | {fmt(other)} | {saved} |")
    return "\n".join(lines)


# =========================================================================== main


async def main() -> None:
    logging.basicConfig(level=logging.ERROR)
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--turns", type=int, default=3, help="live turns per mode")
    ap.add_argument("--gap", type=float, default=1.0, help="seconds to sleep between live turns")
    ap.add_argument("--offline-only", action="store_true")
    ap.add_argument("--out", type=Path, default=RESULTS_PATH)
    args = ap.parse_args()

    report: dict[str, Any] = {"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    report["offline"] = await run_offline()
    print("# Kastu backend bench\n")
    print(offline_markdown(report["offline"]))

    has_keys = bool(os.environ.get("GROQ_API_KEYS") or os.environ.get("GROQ_API_KEY"))
    if args.offline_only:
        report["live"] = {"skipped": "--offline-only"}
    elif not has_keys:
        report["live"] = {"skipped": "GROQ_API_KEYS not set"}
        print("\n## (b) Live end-to-end\n\nSkipped: GROQ_API_KEYS not set.")
    else:
        report["live"] = await run_live(args.turns, args.gap)
        print()
        print(live_markdown(report["live"]))

    args.out.write_text(json.dumps(report, indent=2))
    print(f"\nJSON written to {args.out}")


if __name__ == "__main__":
    asyncio.run(main())
