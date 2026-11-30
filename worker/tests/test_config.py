"""Settings.from_env validation tests with throwaway values only.

No real secret, .env file or secrets/ directory is read here.
"""

from __future__ import annotations

import pytest
from worker.config import Settings


def _set_base_env(monkeypatch: pytest.MonkeyPatch, interval: str | None) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql://unused")
    monkeypatch.delenv("GMAIL_LOOKBACK_DAYS", raising=False)
    if interval is None:
        monkeypatch.delenv("SYNC_INTERVAL_HOURS", raising=False)
    else:
        monkeypatch.setenv("SYNC_INTERVAL_HOURS", interval)


@pytest.mark.parametrize(("value", "expected"), [("0.25", 0.25), ("3", 3.0)])
def test_valid_sync_interval_is_accepted(
    monkeypatch: pytest.MonkeyPatch, value: str, expected: float
) -> None:
    _set_base_env(monkeypatch, value)
    assert Settings.from_env().sync_interval_hours == expected


@pytest.mark.parametrize("value", ["0.24", "0", "-1", "nan", "inf", "-inf", "abc"])
def test_invalid_sync_interval_is_rejected(monkeypatch: pytest.MonkeyPatch, value: str) -> None:
    _set_base_env(monkeypatch, value)
    with pytest.raises(RuntimeError, match="SYNC_INTERVAL_HOURS"):
        Settings.from_env()


def test_missing_database_url_is_still_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("SYNC_INTERVAL_HOURS", "3")
    monkeypatch.delenv("GMAIL_LOOKBACK_DAYS", raising=False)
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        Settings.from_env()
