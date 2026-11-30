"""SyncQueue tests with an in-memory Redis fake (no network, no credentials)."""

from __future__ import annotations

import json
from typing import Any

import pytest
from worker.pipeline import BatchReport
from worker.queue import (
    MARKER_KEY,
    REQUESTS_KEY,
    STATUS_KEY,
    QueueUnavailableError,
    SyncQueue,
)

SENTINEL_URL = "redis://user:not-a-real-secret@redis.test.invalid:6379/0"
BODY_SENTINEL = "secret-body-marker-9f2b"


class FakeRedis:
    def __init__(
        self, payloads: list[str] | None = None, *, errors: dict[str, Exception] | None = None
    ) -> None:
        self.payloads = list(payloads or [])
        self.errors = dict(errors or {})
        self.hash: dict[str, str] = {}
        self.deleted: list[str] = []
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

    def close(self) -> None:
        self.closed = True


def _payload(request_id: str) -> str:
    return json.dumps({"request_id": request_id, "requested_at": "2026-11-30T10:00:00+00:00"})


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


@pytest.mark.parametrize("operation", ["blpop", "delete", "hset"])
def test_redis_errors_become_content_free_unavailable_errors(operation: str) -> None:
    fake = FakeRedis(
        [_payload("req")],
        errors={operation: ConnectionError(f"cannot reach {SENTINEL_URL}")},
    )
    queue = SyncQueue(SENTINEL_URL, client=fake)

    with pytest.raises(QueueUnavailableError) as caught:
        if operation == "hset":
            queue.mark_running("req")
        else:
            queue.take()

    message = str(caught.value)
    assert "ConnectionError" in message
    assert SENTINEL_URL not in message
    assert "cannot reach" not in message


def test_status_writes_use_only_allowed_fields_and_report_counts() -> None:
    fake = FakeRedis()
    queue = SyncQueue(SENTINEL_URL, client=fake)
    report = BatchReport(
        run_id="run-42",
        fetched=7,
        retried=2,
        skipped_by_filter=1,
        skipped_by_llm=3,
        llm_failed=1,
        jobs_inserted=4,
        jobs_updated=5,
    )

    queue.mark_running("req-1")
    queue.mark_done(report)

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
