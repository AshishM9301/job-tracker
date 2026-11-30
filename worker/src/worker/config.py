"""Process settings read from the environment.

Plumbing only: no network or database access happens here. Validation is strict
and fails fast with an actionable message.
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass

DEFAULT_OLLAMA_URL = "http://host.docker.internal:11434"
DEFAULT_OLLAMA_MODEL = "qwen2.5:7b"
MIN_SYNC_INTERVAL_HOURS = 0.25
DEFAULT_REDIS_URL = "redis://redis:6379/0"


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"missing required environment variable: {name}")
    return value


def _optional(name: str, default: str) -> str:
    value = os.environ.get(name, "").strip()
    return value or default


@dataclass(frozen=True, slots=True)
class Settings:
    database_url: str
    ollama_url: str
    ollama_model: str
    sync_interval_hours: float
    gmail_credentials_file: str
    gmail_token_file: str
    gmail_lookback_days: int
    log_level: str
    redis_url: str = DEFAULT_REDIS_URL

    @classmethod
    def from_env(cls) -> Settings:
        raw_interval = _optional("SYNC_INTERVAL_HOURS", "3")
        try:
            interval = float(raw_interval)
        except ValueError as exc:
            raise RuntimeError("SYNC_INTERVAL_HOURS must be a number") from exc
        if not math.isfinite(interval) or interval < MIN_SYNC_INTERVAL_HOURS:
            raise RuntimeError(
                f"SYNC_INTERVAL_HOURS must be a finite number >= {MIN_SYNC_INTERVAL_HOURS}"
            )

        raw_lookback = _optional("GMAIL_LOOKBACK_DAYS", "7")
        try:
            lookback = int(raw_lookback)
        except ValueError as exc:
            raise RuntimeError("GMAIL_LOOKBACK_DAYS must be an integer") from exc
        if lookback < 1:
            raise RuntimeError("GMAIL_LOOKBACK_DAYS must be at least 1")

        return cls(
            database_url=_required("DATABASE_URL"),
            ollama_url=_optional("OLLAMA_URL", DEFAULT_OLLAMA_URL).rstrip("/"),
            ollama_model=_optional("OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL),
            sync_interval_hours=interval,
            gmail_credentials_file=_optional("GMAIL_CREDENTIALS_FILE", "/secrets/credentials.json"),
            gmail_token_file=_optional("GMAIL_TOKEN_FILE", "/secrets/token.json"),
            gmail_lookback_days=lookback,
            log_level=_optional("LOG_LEVEL", "INFO").upper(),
            redis_url=_optional("REDIS_URL", DEFAULT_REDIS_URL),
        )
