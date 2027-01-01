"""Application settings (env-driven, see example.env)."""

from __future__ import annotations

import os
from functools import lru_cache
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_JWT_SECRET = "kastu-dev-only-insecure-jwt-secret-change-me"  # noqa: S105 - dev placeholder

DEFAULT_CORS = "http://localhost:5173,https://kastu.vercel.app"


class Settings(BaseSettings):
    app_name: str = "Kastu"
    app_version: str = "2.0.0"
    environment: str = "development"  # development | test | production
    debug: bool = False
    port: int = 8080
    log_level: str = "INFO"

    # CORS (comma-separated)
    cors_origins: str = DEFAULT_CORS

    # Groq
    groq_api_keys: str = ""  # comma-separated
    groq_api_key: str = ""  # single-key fallback
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_stt_model: str = "whisper-large-v3-turbo"
    # Reply and grammar deliberately use different models: Groq's free-tier limits
    # are per model, so splitting them roughly doubles turns before a 429.
    groq_chat_model: str = "qwen/qwen3.8-27b"
    groq_chat_reasoning_effort: str = "none"  # "" to omit; reasoning adds first-token latency
    groq_grammar_model: str = "openai/gpt-oss-120b"
    groq_grammar_reasoning_effort: str = "low"
    groq_tts_model: str = "canopylabs/orpheus-v1-english"
    groq_tts_voice: str = "hannah"
    groq_stt_prompt: str = (
        "Indian English speaker practising spoken English. Transcribe exactly what is said, "
        "including grammar mistakes."
    )
    groq_default_cooldown_s: float = 30.0
    groq_timeout_s: float = 20.0
    groq_http2: bool = True

    # Audio limits per utterance
    max_utterance_bytes: int = 25 * 1024 * 1024
    max_utterance_seconds: float = 60.0

    # Storage
    storage_backend: Literal["", "memory", "firestore"] = ""
    google_cloud_project: str = ""
    firestore_database: str = "(default)"

    # Auth
    jwt_secret: str = DEV_JWT_SECRET
    jwt_expiry_seconds: int = 1800
    bcrypt_cost: int = 12

    # Demo / dev account
    dev_user_email: str = "dev@kastu.ai"
    dev_user_password: str = "Password123!"
    auto_seed_dev_user: bool = True

    # Admin account (seeded on startup only when ADMIN_PASSWORD is set; never the demo account)
    admin_email: str = "admin@kastu.ai"
    admin_password: str = ""

    # Usage tracking / admin dashboard
    usage_flush_interval_s: float = 60.0  # one Firestore write per interval per instance (if changed)
    pricing_json: str = ""  # JSON deep-merged over app/core/pricing.py DEFAULT_PRICING
    admin_days_cache_s: float = 60.0  # cache of persisted usage_daily docs for the overview
    admin_user_count_cache_s: float = 300.0  # cache of the users count() aggregation

    # Learning app: content, plans and voice-session limits
    content_dir: str = ""  # default: app/content/data
    free_talk_opening: bool = True  # kastu greets first in free talk (one extra LLM + TTS call)
    free_voice_seconds_per_day: int = 180  # free "taste" of the practice / scenario tutor
    practice_voice_seconds: int = 480  # Pro practice tutor session length
    scenario_voice_seconds: int = 300
    assessment_voice_seconds: int = 90
    pro_trial_days: int = 7
    session_timer_interval_s: float = 15.0  # session_timer event cadence
    public_api_url: str = ""  # base for MCP links; default: the request base URL
    mcp_rate_limit_per_min: int = 60

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @model_validator(mode="after")
    def _check_production(self) -> Settings:
        if self.environment == "production":
            if self.jwt_secret == DEV_JWT_SECRET or len(self.jwt_secret) < 32:
                raise ValueError(
                    "JWT_SECRET must be set to a strong value (>=32 chars) when ENVIRONMENT=production"
                )
        return self

    # ---- derived ----
    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def groq_key_list(self) -> list[str]:
        raw = self.groq_api_keys or self.groq_api_key
        seen: list[str] = []
        for k in raw.split(","):
            k = k.strip()
            if k and k not in seen:
                seen.append(k)
        return seen

    @property
    def use_mocks(self) -> bool:
        return self.environment == "test" or not self.groq_key_list

    @property
    def resolved_content_dir(self) -> str:
        if self.content_dir:
            return self.content_dir
        return os.path.join(os.path.dirname(os.path.dirname(__file__)), "content", "data")

    @property
    def gcp_project(self) -> str:
        return self.google_cloud_project or os.environ.get("GCLOUD_PROJECT", "")

    @property
    def resolved_storage_backend(self) -> str:
        if self.storage_backend:
            return self.storage_backend
        if self.environment != "test" and self.gcp_project:
            return "firestore"
        return "memory"


@lru_cache
def get_settings() -> Settings:
    return Settings()
