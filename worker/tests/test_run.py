"""run_once exit-code mapping (task 4)."""

from __future__ import annotations

from typing import Any

import psycopg
import pytest
from worker.config import Settings
from worker.gmail_client import GmailAuthError, GmailTransientError
from worker.ollama_client import OllamaUnavailableError
from worker.pipeline import BatchReport
from worker.run import run_once, run_queue, run_scheduler


def _settings() -> Settings:
    return Settings(
        database_url="postgresql://user:pass@db:5432/jobtracker",
        ollama_url="http://ollama.test:11434",
        ollama_model="qwen2.5:7b",
        sync_interval_hours=3,
        gmail_credentials_file="/missing/credentials.json",
        gmail_token_file="/missing/token.json",
        gmail_lookback_days=7,
        log_level="INFO",
    )


def test_run_once_returns_zero_on_success(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_batch(settings: Any) -> BatchReport:
        return BatchReport(run_id="fake-run", llm_failed=2, fetched=3)

    monkeypatch.setattr("worker.run.run_batch", fake_batch)
    assert run_once(_settings()) == 0


@pytest.mark.parametrize(
    "failure",
    [
        OllamaUnavailableError("not reachable"),
        GmailAuthError("token expired"),
        GmailTransientError("HTTP 503"),
        psycopg.OperationalError("connection lost"),
    ],
)
def test_run_once_returns_one_on_run_level_failure(
    monkeypatch: pytest.MonkeyPatch, failure: Exception
) -> None:
    def fake_batch(settings: Any) -> BatchReport:
        raise failure

    monkeypatch.setattr("worker.run.run_batch", fake_batch)
    assert run_once(_settings()) == 1


def test_run_scheduler_delegates_to_scheduler(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = _settings()
    received: list[Settings] = []

    def fake_serve(value: Settings) -> int:
        received.append(value)
        return 0

    monkeypatch.setattr("worker.scheduler.serve", fake_serve)
    assert run_scheduler(settings) == 0
    assert received == [settings]


def test_run_queue_delegates_to_consumer(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = _settings()
    received: list[Settings] = []

    def fake_serve(value: Settings) -> int:
        received.append(value)
        return 0

    monkeypatch.setattr("worker.consumer.serve_queue", fake_serve)
    assert run_queue(settings) == 0
    assert received == [settings]
