"""List prices (USD) used for the admin dashboard's cost estimates.

Verified 2026-12-27:
  * Groq: https://console.groq.com/docs/models (on-demand price column). groq.com/pricing renders its
    table client-side, so the static fetch shows no prices; the console model table is the same list.
    Whisper's 10 s minimum billed length: https://console.groq.com/docs/speech-to-text
  * Firestore (Standard edition, us-central1 default rate): https://cloud.google.com/firestore/pricing
    The page only renders us-central1; asia-south1 (Mumbai) is typically slightly higher - override
    with PRICING_JSON if you deploy there and want exact numbers.

Override any value with the env var PRICING_JSON (deep-merged), e.g.
  PRICING_JSON='{"models": {"qwen/qwen3.8-27b": {"input_per_mtok": 0.9}}, "groqFreeTier": false}'
"""

from __future__ import annotations

import copy
import json
import logging
from functools import lru_cache
from typing import Any

logger = logging.getLogger(__name__)

PRICING_CHECKED_AT = "2026-12-27"

DEFAULT_PRICING: dict[str, Any] = {
    "source": "console.groq.com/docs/models; cloud.google.com/firestore/pricing",
    "checkedAt": PRICING_CHECKED_AT,
    # Groq free tier is not billed: the dashboard shows list-price equivalent cost and billed = $0.
    "groqFreeTier": True,
    "models": {
        "qwen/qwen3.8-27b": {"input_per_mtok": 0.80, "output_per_mtok": 4.00},
        "openai/gpt-oss-120b": {"input_per_mtok": 0.33, "output_per_mtok": 0.71},
        "whisper-large-v3-turbo": {"per_audio_hour": 0.04, "min_billed_seconds": 10},
        "canopylabs/orpheus-v1-english": {"per_mchar": 22.00},
    },
    "firestore": {
        "region": "us-central1 list price (asia-south1 not shown on the pricing page)",
        "reads_per_100k": 0.03,
        "writes_per_100k": 0.09,
        "free_reads_per_day": 50_000,
        "free_writes_per_day": 20_000,
    },
    "cloudRun": {"note": "request-based billing; estimated $0 within the free tier"},
}


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


@lru_cache(maxsize=8)
def load_pricing(pricing_json: str = "") -> dict[str, Any]:
    if not pricing_json.strip():
        return copy.deepcopy(DEFAULT_PRICING)
    try:
        override = json.loads(pricing_json)
        if not isinstance(override, dict):
            raise ValueError("PRICING_JSON must be a JSON object")
    except ValueError as e:
        logger.warning("Ignoring invalid PRICING_JSON: %s", e)
        return copy.deepcopy(DEFAULT_PRICING)
    return _deep_merge(DEFAULT_PRICING, override)


def model_cost(
    pricing: dict[str, Any],
    model: str,
    input_tokens: float = 0,
    output_tokens: float = 0,
    billed_audio_seconds: float = 0,
    chars: float = 0,
) -> float | None:
    """List-price USD for one model's usage; None when the model has no configured price."""
    p = pricing.get("models", {}).get(model)
    if not isinstance(p, dict):
        return None
    cost = (
        input_tokens / 1e6 * float(p.get("input_per_mtok", 0))
        + output_tokens / 1e6 * float(p.get("output_per_mtok", 0))
        + billed_audio_seconds / 3600.0 * float(p.get("per_audio_hour", 0))
        + chars / 1e6 * float(p.get("per_mchar", 0))
    )
    return cost


def firestore_cost(pricing: dict[str, Any], reads: float, writes: float) -> tuple[float, float]:
    """(list-price cost, billed cost after the daily free quota) for ONE day of operations."""
    fs = pricing.get("firestore", {})
    r_price = float(fs.get("reads_per_100k", 0)) / 1e5
    w_price = float(fs.get("writes_per_100k", 0)) / 1e5
    listed = reads * r_price + writes * w_price
    billed = (
        max(0.0, reads - float(fs.get("free_reads_per_day", 0))) * r_price
        + max(0.0, writes - float(fs.get("free_writes_per_day", 0))) * w_price
    )
    return listed, billed
