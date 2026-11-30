"""Consumer loop tests with a fake queue and fake batches only."""

from __future__ import annotations

import logging
import threading
from typing import Any

import pytest
from worker.config import Settings
from worker.consumer import serve_queue
from worker.ollama_client import OllamaUnavailableError
from worker.pipeline import BatchReport
from worker.queue import QueueUnavailableError

BODY_SENTINEL = "secret-body-marker-7c1a"


def _settings() -> Settings:
    return Settings(
        database_url="postgresql://unused",
        ollama_url="http://ollama.test",
        ollama_model="test-model",
        sync_interval_hours=3,
        gmail_credentials_file="/missing/credentials.json",
        gmail_token_file="/missing/token.json",
        gmail_lookback_days=7,
        log_level="INFO",
    )


class RecordingEvent(threading.Event):
    """Stop event that records backoff waits and can stop after N waits."""

    def __init__(self, *, stop_after_waits: int | None = None) -> None:
        super().__init__()
        self.waits: list[float] = []
        self.stop_after_waits = stop_after_waits

    def wait(self, timeout: float | None = None) -> bool:
        self.waits.append(float(timeout or 0))
        if self.stop_after_waits is not None and len(self.waits) >= self.stop_after_waits:
            self.set()
        return self.is_set()


class FakeQueue:
    def __init__(
        self,
        requests: list[str],
        *,
        take_error: Exception | None = None,
        mark_running_error: Exception | None = None,
        requeue_error: Exception | None = None,
        mark_failed_error: Exception | None = None,
        stop_when_empty: threading.Event | None = None,
    ) -> None:
        self.requests = list(requests)
        self.take_error = take_error
        self.mark_running_error = mark_running_error
        self.requeue_error = requeue_error
        self.mark_failed_error = mark_failed_error
        self.stop_when_empty = stop_when_empty
        self.events: list[Any] = []
        self.status: dict[str, str] = {}
        self.mark_running_calls = 0
        self.closed = False

    def take(self, timeout: int = 1) -> Any:
        self.events.append(("take", timeout))
        if self.take_error is not None:
            raise self.take_error
        if not self.requests:
            if self.stop_when_empty is not None:
                self.stop_when_empty.set()
            return None
        request_id = self.requests.pop(0)
        return type("Request", (), {"request_id": request_id, "requested_at": "now"})()

    def mark_running(self, request_id: str) -> None:
        self.mark_running_calls += 1
        self.events.append(("running", request_id))
        if self.mark_running_error is not None and self.mark_running_calls == 1:
            raise self.mark_running_error
        self.status["state"] = "running"

    def requeue(self, request: Any) -> None:
        self.events.append(("requeue", request.request_id))
        if self.requeue_error is not None:
            raise self.requeue_error
        self.requests.insert(0, request.request_id)

    def mark_done(self, report: BatchReport) -> None:
        self.events.append(("done", report.run_id))
        self.status["state"] = "done"
        self.status["fetched"] = str(report.fetched)

    def mark_failed(self, error_class: str) -> None:
        self.events.append(("failed", error_class))
        if self.mark_failed_error is not None:
            raise self.mark_failed_error
        self.status["state"] = "failed"
        self.status["lastErrorClass"] = error_class

    def close(self) -> None:
        self.closed = True


def test_one_request_runs_one_batch_and_records_done() -> None:
    queue = FakeQueue(["req-1"])
    stop = RecordingEvent()

    def batch(settings: Settings) -> BatchReport:
        stop.set()
        return BatchReport(run_id="run-1", fetched=3)

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=batch,
            stop_event=stop,
            install_signal_handler=False,
        )
        == 0
    )
    assert queue.events.count(("done", "run-1")) == 1
    assert queue.status == {"state": "done", "fetched": "3"}
    assert queue.closed


def test_two_requests_are_processed_one_at_a_time() -> None:
    queue = FakeQueue(["req-1", "req-2"])
    stop = RecordingEvent()
    batches: list[str] = []

    def batch(settings: Settings) -> BatchReport:
        batches.append(f"batch-{len(batches) + 1}")
        if len(batches) == 2:
            stop.set()
        return BatchReport(run_id=f"run-{len(batches)}")

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=batch,
            stop_event=stop,
            install_signal_handler=False,
        )
        == 0
    )
    assert [event for event in queue.events if event[0] in {"running", "done"}] == [
        ("running", "req-1"),
        ("done", "run-1"),
        ("running", "req-2"),
        ("done", "run-2"),
    ]
    assert batches == ["batch-1", "batch-2"]


def test_run_level_failure_retries_three_times_then_handles_next_request() -> None:
    queue = FakeQueue(["req-1", "req-2"])
    stop = RecordingEvent()
    attempts = 0

    def batch(settings: Settings) -> BatchReport:
        nonlocal attempts
        attempts += 1
        if attempts <= 3:
            raise OllamaUnavailableError(f"Ollama failed with {BODY_SENTINEL}")
        stop.set()
        return BatchReport(run_id="run-ok")

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=batch,
            stop_event=stop,
            install_signal_handler=False,
            backoff_seconds=(0.01, 0.02),
        )
        == 0
    )
    assert attempts == 4
    assert stop.waits == [0.01, 0.02]
    assert ("failed", "OllamaUnavailableError") in queue.events
    assert ("done", "run-ok") in queue.events
    assert BODY_SENTINEL not in str(queue.events)
    assert BODY_SENTINEL not in str(queue.status)


def test_redis_outage_logs_class_only_waits_and_exits_cleanly(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.ERROR, logger="worker.consumer")
    queue = FakeQueue([], take_error=QueueUnavailableError(f"Redis said {BODY_SENTINEL}"))
    stop = RecordingEvent(stop_after_waits=1)
    batches = 0

    def batch(settings: Settings) -> BatchReport:
        nonlocal batches
        batches += 1
        return BatchReport(run_id="never")

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=batch,
            stop_event=stop,
            install_signal_handler=False,
            backoff_seconds=(0.01, 5.0),
        )
        == 0
    )
    assert batches == 0
    assert stop.waits == [0.01]
    assert queue.closed
    assert "QueueUnavailableError" in caplog.text
    assert BODY_SENTINEL not in caplog.text


def test_redis_backoff_is_capped_at_30_seconds() -> None:
    queue = FakeQueue([], take_error=QueueUnavailableError("ConnectionError"))
    stop = RecordingEvent(stop_after_waits=1)

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=lambda settings: BatchReport(run_id="never"),
            stop_event=stop,
            install_signal_handler=False,
            backoff_seconds=(100.0,),
        )
        == 0
    )
    assert stop.waits == [30.0]


def test_stop_before_first_take_runs_no_batch() -> None:
    queue = FakeQueue(["req-1"])
    stop = RecordingEvent()
    stop.set()

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=lambda settings: BatchReport(run_id="never"),
            stop_event=stop,
            install_signal_handler=False,
        )
        == 0
    )
    assert queue.events == []
    assert queue.closed


def test_mark_running_failure_requeues_and_runs_on_the_next_take(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.ERROR, logger="worker.consumer")
    queue = FakeQueue(
        ["req-1"],
        mark_running_error=QueueUnavailableError(f"Redis said {BODY_SENTINEL}"),
    )
    stop = RecordingEvent()
    batches: list[str] = []

    def batch(settings: Settings) -> BatchReport:
        batches.append("batch")
        stop.set()
        return BatchReport(run_id="run-1", fetched=2)

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=batch,
            stop_event=stop,
            install_signal_handler=False,
            backoff_seconds=(0.01, 0.02),
        )
        == 0
    )
    assert batches == ["batch"]
    assert [event for event in queue.events if event[0] in {"running", "requeue", "done"}] == [
        ("running", "req-1"),
        ("requeue", "req-1"),
        ("running", "req-1"),
        ("done", "run-1"),
    ]
    assert stop.waits == [0.01]
    assert "QueueUnavailableError" in caplog.text
    assert BODY_SENTINEL not in caplog.text
    assert BODY_SENTINEL not in str(queue.events)
    assert BODY_SENTINEL not in str(queue.status)
    assert queue.closed


def test_requeue_failure_logs_class_only_and_exits_cleanly(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.ERROR, logger="worker.consumer")
    stop = RecordingEvent()
    queue = FakeQueue(
        ["req-1"],
        mark_running_error=QueueUnavailableError(f"Redis said {BODY_SENTINEL}"),
        requeue_error=QueueUnavailableError(f"Redis said {BODY_SENTINEL}"),
        stop_when_empty=stop,
    )
    batches = 0

    def batch(settings: Settings) -> BatchReport:
        nonlocal batches
        batches += 1
        return BatchReport(run_id="never")

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=batch,
            stop_event=stop,
            install_signal_handler=False,
            backoff_seconds=(0.01, 0.02),
        )
        == 0
    )
    assert batches == 0
    assert stop.waits == [0.01]
    assert caplog.text.count("QueueUnavailableError") == 2
    assert BODY_SENTINEL not in caplog.text
    assert BODY_SENTINEL not in str(queue.events)
    assert queue.closed


def test_stop_during_retry_backoff_marks_shutdown_interrupted() -> None:
    queue = FakeQueue(["req-1"])
    stop = RecordingEvent(stop_after_waits=1)
    attempts = 0

    def batch(settings: Settings) -> BatchReport:
        nonlocal attempts
        attempts += 1
        raise OllamaUnavailableError(f"Ollama failed with {BODY_SENTINEL}")

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=batch,
            stop_event=stop,
            install_signal_handler=False,
            backoff_seconds=(0.01, 0.02),
        )
        == 0
    )
    assert attempts == 1
    assert queue.events.count(("failed", "ShutdownInterrupted")) == 1
    assert ("failed", "OllamaUnavailableError") not in queue.events
    assert stop.waits == [0.01]
    assert queue.status == {"state": "failed", "lastErrorClass": "ShutdownInterrupted"}
    assert BODY_SENTINEL not in str(queue.events)
    assert BODY_SENTINEL not in str(queue.status)
    assert queue.closed


def test_shutdown_mark_failed_failure_is_logged_by_class_only(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.ERROR, logger="worker.consumer")
    stop = RecordingEvent(stop_after_waits=1)
    queue = FakeQueue(
        ["req-1"],
        mark_failed_error=QueueUnavailableError(f"Redis said {BODY_SENTINEL}"),
    )

    def batch(settings: Settings) -> BatchReport:
        raise OllamaUnavailableError("failed")

    assert (
        serve_queue(
            _settings(),
            queue=queue,
            batch_fn=batch,
            stop_event=stop,
            install_signal_handler=False,
            backoff_seconds=(0.01, 0.02),
        )
        == 0
    )
    assert ("failed", "ShutdownInterrupted") in queue.events
    assert "QueueUnavailableError" in caplog.text
    assert BODY_SENTINEL not in caplog.text
    assert queue.closed
