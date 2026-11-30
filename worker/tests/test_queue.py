"""SyncQueue tests with an in-memory Redis fake (no network, no credentials)."""

from __future__ import annotations

import json
import logging
from typing import Any

import pytest
from worker.pipeline import BatchReport
from worker.queue import (
    FINAL_STATUS_TTL_SECONDS,
    MARKER_KEY,
    REQUESTS_KEY,
    RUNNING_STATUS_TTL_SECONDS,
    STATUS_KEY,
    QueueUnavailableError,
    SyncQueue,
    SyncRequest,
)

SENTINEL_URL = "redis://user:not-a-real-secret@redis.test.invalid:6379/0"
BODY_SENTINEL = "secret-body-marker-9f2b"

# The camelCase hash contract read by web `parseSyncStatus`.
WEB_STATUS_FIELDS = {
    "state",
    "requestId",
    "queuedAt",
    "startedAt",
    "finishedAt",
    "runId",
    "fetched",
    "retried",
    "skippedByFilter",
    "skippedByLlm",
    "llmFailed",
    "jobsInserted",
    "jobsUpdated",
    "lastErrorClass",
}


class FakeRedis:
    def __init__(
        self, payloads: list[str] | None = None, *, errors: dict[str, Exception] | None = None
    ) -> None:
        self.payloads = list(payloads or [])
        self.errors = dict(errors or {})
        self.hash: dict[str, str] = {}
        self.deleted: list[str] = []
        self.expires: list[tuple[str, int]] = []
        self.pushed: list[tuple[str, str]] = []
        self.hdel_calls: list[tuple[str, tuple[str, ...]]] = []
        self.closed = False

    def _maybe_fail(self, operation: str) -> None:
        error = self.errors.get(operation)
        if error is not None:
            raise error

    def blpop(self, key: str, timeout: int = 1) -> Any:
        self._maybe_fail("blpop")
        if not self.payloads:
            return None
        return (key, self.payloads.pop(0))

    def delete(self, key: str) -> int:
        self._maybe_fail("delete")
        self.deleted.append(key)
        return 1

    def hset(self, key: str, mapping: dict[str, str] | None = None) -> int:
        self._maybe_fail("hset")
        self.hash.update(mapping or {})
        return 1

    def hdel(self, key: str, *fields: str) -> int:
        self._maybe_fail("hdel")
        self.hdel_calls.append((key, tuple(fields)))
        removed = 0
        for field in fields:
            if field in self.hash:
                del self.hash[field]
                removed += 1
        return removed

    def expire(self, key: str, seconds: int) -> bool:
        self._maybe_fail("expire")
        self.expires.append((key, seconds))
        return True

    def lpush(self, key: str, value: str) -> int:
        self._maybe_fail("lpush")
        self.pushed.insert(0, (key, value))
        return 1

    def close(self) -> None:
        self.closed = True


def _payload(request_id: str) -> str:
    return json.dumps({"request_id": request_id, "requested_at": "2026-11-30T10:00:00+00:00"})


def _report() -> BatchReport:
    return BatchReport(
        run_id="run-42",
        fetched=7,
        retried=2,
        skipped_by_filter=1,
        skipped_by_llm=3,
        llm_failed=1,
        jobs_inserted=4,
        jobs_updated=5,
    )


def test_take_returns_oldest_request_and_deletes_marker() -> None:
    fake = FakeRedis([_payload("first"), _payload("second")])
    queue = SyncQueue(SENTINEL_URL, client=fake)

    first = queue.take()
    assert first is not None
    assert first.request_id == "first"
    assert fake.deleted == [MARKER_KEY]

    second = queue.take()
    assert second is not None
    assert second.request_id == "second"
    assert queue.take() is None


def test_take_discards_malformed_payloads_without_raising() -> None:
    fake = FakeRedis(
        ["{not json", json.dumps({"requested_at": "2026-11-30T10:00:00Z"}), _payload("ok")]
    )
    queue = SyncQueue(SENTINEL_URL, client=fake)

    request = queue.take()
    assert request is not None
    assert request.request_id == "ok"
    assert fake.payloads == []


@pytest.mark.parametrize("operation", ["blpop", "hset", "hdel", "expire"])
def test_redis_errors_become_content_free_unavailable_errors(operation: str) -> None:
    fake = FakeRedis(
        [_payload("req")],
        errors={operation: ConnectionError(f"cannot reach {SENTINEL_URL}")},
    )
    queue = SyncQueue(SENTINEL_URL, client=fake)

    with pytest.raises(QueueUnavailableError) as caught:
        if operation in {"hset", "hdel", "expire"}:
            queue.mark_running("req")
        else:
            queue.take()

    message = str(caught.value)
    assert "ConnectionError" in message
    assert SENTINEL_URL not in message
    assert "cannot reach" not in message


def test_take_returns_the_request_when_the_marker_delete_fails(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger="worker.queue")
    payload = _payload("req-marker")
    fake = FakeRedis(
        [payload, _payload("next")],
        errors={"delete": ConnectionError(f"cannot reach {SENTINEL_URL}")},
    )
    queue = SyncQueue(SENTINEL_URL, client=fake)

    request = queue.take()

    assert request == SyncRequest("req-marker", "2026-11-30T10:00:00+00:00")
    assert fake.deleted == []
    assert fake.pushed == []
    assert fake.payloads == [_payload("next")]
    assert "QueueUnavailableError" in caplog.text
    assert SENTINEL_URL not in caplog.text
    assert payload not in caplog.text
    assert "req-marker" not in caplog.text

    healthy = FakeRedis([payload])
    assert SyncQueue(SENTINEL_URL, client=healthy).take() == request


def test_requeue_pushes_the_original_payload() -> None:
    fake = FakeRedis()
    queue = SyncQueue(SENTINEL_URL, client=fake)

    queue.requeue(SyncRequest("req-9", "2026-11-30T10:00:00+00:00"))

    assert fake.pushed == [
        (
            REQUESTS_KEY,
            json.dumps({"request_id": "req-9", "requested_at": "2026-11-30T10:00:00+00:00"}),
        )
    ]


def test_requeue_failure_is_content_free() -> None:
    fake = FakeRedis(errors={"lpush": ConnectionError(f"cannot reach {SENTINEL_URL}")})
    queue = SyncQueue(SENTINEL_URL, client=fake)

    with pytest.raises(QueueUnavailableError) as caught:
        queue.requeue(SyncRequest("req-9", "2026-11-30T10:00:00+00:00"))

    assert "ConnectionError" in str(caught.value)
    assert SENTINEL_URL not in str(caught.value)


def test_status_writes_use_only_allowed_fields_and_report_counts() -> None:
    fake = FakeRedis()
    queue = SyncQueue(SENTINEL_URL, client=fake)

    queue.mark_running("req-1")
    queue.mark_done(_report())

    assert fake.hash["state"] == "done"
    assert fake.hash["requestId"] == "req-1"
    assert fake.hash["runId"] == "run-42"
    assert fake.hash["fetched"] == "7"
    assert fake.hash["retried"] == "2"
    assert fake.hash["skippedByFilter"] == "1"
    assert fake.hash["skippedByLlm"] == "3"
    assert fake.hash["llmFailed"] == "1"
    assert fake.hash["jobsInserted"] == "4"
    assert fake.hash["jobsUpdated"] == "5"
    assert all("body" not in key.lower() for key in fake.hash)
    assert BODY_SENTINEL not in str(fake.hash)


def test_status_hash_keys_match_the_web_camel_case_contract() -> None:
    fake = FakeRedis()
    queue = SyncQueue(SENTINEL_URL, client=fake)
    fake.hash["queuedAt"] = "2026-11-30T09:59:00+00:00"

    queue.mark_running("req-1")
    queue.mark_done(_report())

    assert set(fake.hash) == WEB_STATUS_FIELDS
    assert "run_id" not in fake.hash
    assert "skipped_by_filter" not in fake.hash


def test_every_status_write_refreshes_its_ttl() -> None:
    fake = FakeRedis()
    queue = SyncQueue(SENTINEL_URL, client=fake)

    queue.mark_running("req-1")
    assert fake.expires == [(STATUS_KEY, RUNNING_STATUS_TTL_SECONDS)]
    assert RUNNING_STATUS_TTL_SECONDS == 7200

    queue.mark_done(_report())
    assert fake.expires[-1] == (STATUS_KEY, FINAL_STATUS_TTL_SECONDS)
    assert FINAL_STATUS_TTL_SECONDS == 86400

    queue.mark_failed("RuntimeError")
    assert fake.expires[-1] == (STATUS_KEY, FINAL_STATUS_TTL_SECONDS)


def test_mark_running_clears_a_previous_finished_run() -> None:
    fake = FakeRedis()
    queue = SyncQueue(SENTINEL_URL, client=fake)
    fake.hash["queuedAt"] = "2026-11-30T09:59:00+00:00"
    queue.mark_done(_report())

    assert fake.hash["runId"] == "run-42"
    assert "finishedAt" in fake.hash

    queue.mark_running("req-2")

    assert fake.hash["state"] == "running"
    assert fake.hash["requestId"] == "req-2"
    assert fake.hash["queuedAt"] == "2026-11-30T09:59:00+00:00"
    assert "runId" not in fake.hash
    assert "finishedAt" not in fake.hash
    assert "fetched" not in fake.hash
    assert "retried" not in fake.hash
    assert "skippedByFilter" not in fake.hash
    assert "skippedByLlm" not in fake.hash
    assert "llmFailed" not in fake.hash
    assert "jobsInserted" not in fake.hash
    assert "jobsUpdated" not in fake.hash
    assert "lastErrorClass" not in fake.hash


def test_mark_failed_clears_previous_run_fields_and_keeps_history() -> None:
    fake = FakeRedis()
    queue = SyncQueue(SENTINEL_URL, client=fake)
    fake.hash["queuedAt"] = "2026-11-30T09:59:00+00:00"
    queue.mark_running("req-1")
    queue.mark_done(_report())

    queue.mark_failed("RuntimeError")

    assert fake.hash["state"] == "failed"
    assert fake.hash["lastErrorClass"] == "RuntimeError"
    assert fake.hash["requestId"] == "req-1"
    assert fake.hash["queuedAt"] == "2026-11-30T09:59:00+00:00"
    assert "startedAt" in fake.hash
    assert "runId" not in fake.hash
    for field in (
        "fetched",
        "retried",
        "skippedByFilter",
        "skippedByLlm",
        "llmFailed",
        "jobsInserted",
        "jobsUpdated",
    ):
        assert field not in fake.hash


def test_mark_failed_stores_only_a_class_name() -> None:
    fake = FakeRedis()
    queue = SyncQueue(SENTINEL_URL, client=fake)

    queue.mark_failed(f"RuntimeError({BODY_SENTINEL})")

    assert fake.hash["state"] == "failed"
    assert fake.hash["lastErrorClass"] == "UnknownError"
    assert BODY_SENTINEL not in str(fake.hash)
    assert STATUS_KEY not in fake.deleted
    assert REQUESTS_KEY not in fake.deleted


def test_close_is_best_effort() -> None:
    class CloseFails(FakeRedis):
        def close(self) -> None:
            raise OSError("close failed")

    queue = SyncQueue(SENTINEL_URL, client=CloseFails())
    queue.close()
