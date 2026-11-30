"""Scheduler tests with fake batches only: no Gmail, Ollama, database or secrets."""

from __future__ import annotations

import logging
import os
import signal
import threading
from datetime import timedelta
from typing import Any

import psycopg
import pytest
from apscheduler.triggers.interval import IntervalTrigger
from worker.config import Settings
from worker.gmail_client import GmailAuthError, GmailTransientError
from worker.ollama_client import OllamaUnavailableError
from worker.scheduler import (
    BATCH_JOB_ID,
    _batch_lock,
    _make_stop_handler,
    _run_scheduled,
    build_scheduler,
    serve,
)


def _settings() -> Settings:
    return Settings(
        database_url="postgresql://user:pass@db:5432/jobtracker",
        ollama_url="http://ollama.test:11434",
        ollama_model="qwen2.5:7b",
        sync_interval_hours=0.25,
        gmail_credentials_file="/missing/credentials.json",
        gmail_token_file="/missing/token.json",
        gmail_lookback_days=7,
        log_level="INFO",
    )


def test_build_scheduler_has_one_configured_job() -> None:
    sched = build_scheduler(_settings())
    jobs = sched.get_jobs()

    assert len(jobs) == 1
    job = jobs[0]
    assert job.id == BATCH_JOB_ID
    assert isinstance(job.trigger, IntervalTrigger)
    assert job.trigger.interval == timedelta(seconds=900)
    assert job.max_instances == 1
    assert job.coalesce is True
    assert job.misfire_grace_time == 300


def test_serve_runs_on_start_then_again_after_interval() -> None:
    settings = _settings()
    stop = threading.Event()
    calls: list[Settings] = []

    def fake_batch(value: Settings) -> Any:
        calls.append(value)
        if len(calls) >= 2:
            stop.set()

    sched = build_scheduler(settings, batch_fn=fake_batch, trigger=IntervalTrigger(seconds=0.05))
    assert (
        serve(
            settings,
            batch_fn=fake_batch,
            scheduler=sched,
            stop_event=stop,
            install_signal_handler=False,
            poll_seconds=0.01,
        )
        == 0
    )
    assert len(calls) >= 2
    assert not sched.running


@pytest.mark.parametrize(
    "failure",
    [
        OllamaUnavailableError("not reachable"),
        GmailAuthError("token expired"),
        psycopg.OperationalError("connection lost"),
    ],
)
def test_serve_returns_one_and_never_starts_scheduler_on_startup_failure(
    failure: Exception,
) -> None:
    settings = _settings()
    calls: list[Settings] = []

    def fake_batch(value: Settings) -> Any:
        calls.append(value)
        raise failure

    sched = build_scheduler(settings, batch_fn=fake_batch)
    assert serve(settings, batch_fn=fake_batch, scheduler=sched, install_signal_handler=False) == 1
    assert len(calls) == 1
    assert not sched.running


def test_scheduled_batch_skipped_while_lock_held() -> None:
    calls: list[Settings] = []

    def fake_batch(value: Settings) -> Any:
        calls.append(value)

    assert _batch_lock.acquire(blocking=False)
    try:
        _run_scheduled(_settings(), fake_batch)
        assert calls == []
    finally:
        _batch_lock.release()


def test_scheduled_failure_logs_class_name_only(caplog: pytest.LogCaptureFixture) -> None:
    def fake_batch(value: Settings) -> Any:
        raise GmailTransientError("secret-body-marker")

    with caplog.at_level(logging.ERROR, logger="worker.scheduler"):
        _run_scheduled(_settings(), fake_batch)

    assert "GmailTransientError" in caplog.text
    assert "secret-body-marker" not in caplog.text


def test_unexpected_scheduled_exception_logs_class_name_only(
    caplog: pytest.LogCaptureFixture,
) -> None:
    def fake_batch(value: Settings) -> Any:
        raise RuntimeError("secret-body-marker")

    with caplog.at_level(logging.ERROR, logger="worker.scheduler"):
        _run_scheduled(_settings(), fake_batch)

    assert "RuntimeError" in caplog.text
    assert "secret-body-marker" not in caplog.text
    assert not _batch_lock.locked()


def test_unexpected_scheduled_failure_does_not_kill_scheduler(
    caplog: pytest.LogCaptureFixture,
) -> None:
    settings = _settings()
    stop = threading.Event()
    calls: list[Settings] = []

    def fake_batch(value: Settings) -> Any:
        calls.append(value)
        if len(calls) == 2:  # the first scheduled run (call 1 is the startup run)
            raise RuntimeError("secret-body-marker")
        if len(calls) >= 3:
            stop.set()

    sched = build_scheduler(settings, batch_fn=fake_batch, trigger=IntervalTrigger(seconds=0.05))
    with caplog.at_level(logging.ERROR, logger="worker.scheduler"):
        assert (
            serve(
                settings,
                batch_fn=fake_batch,
                scheduler=sched,
                stop_event=stop,
                install_signal_handler=False,
                poll_seconds=0.01,
            )
            == 0
        )

    assert len(calls) >= 3  # the scheduler survived and ran again
    assert "RuntimeError" in caplog.text
    assert "secret-body-marker" not in caplog.text
    assert not sched.running


def test_unexpected_startup_failure_returns_one_without_marker(
    caplog: pytest.LogCaptureFixture,
) -> None:
    settings = _settings()

    def fake_batch(value: Settings) -> Any:
        raise RuntimeError("secret-body-marker")

    sched = build_scheduler(settings, batch_fn=fake_batch)
    with caplog.at_level(logging.ERROR, logger="worker.scheduler"):
        result = serve(settings, batch_fn=fake_batch, scheduler=sched, install_signal_handler=False)
    assert result == 1

    assert "RuntimeError" in caplog.text
    assert "secret-body-marker" not in caplog.text
    assert not sched.running


def test_stop_handler_sets_event_on_sigterm() -> None:
    stop = threading.Event()
    previous = signal.signal(signal.SIGTERM, _make_stop_handler(stop))
    try:
        os.kill(os.getpid(), signal.SIGTERM)
        assert stop.wait(1)
    finally:
        signal.signal(signal.SIGTERM, previous)
