"""Redis-backed manual sync queue (NOTES task 9).

Keys and payloads contain only ids, timestamps, counts, a state and an
exception class name. No email content, address, URL or error text is ever
written to Redis or logged here.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from worker.pipeline import BatchReport

logger = logging.getLogger(__name__)

REQUESTS_KEY = "jobtracker:sync:requests"
MARKER_KEY = "jobtracker:sync:queued"
STATUS_KEY = "jobtracker:sync:status"
MARKER_TTL_SECONDS = 600
RUNNING_STATUS_TTL_SECONDS = 7200
FINAL_STATUS_TTL_SECONDS = 86400

STALE_RUN_FIELDS = (
    "runId",
    "finishedAt",
    "fetched",
    "retried",
    "skippedByFilter",
    "skippedByLlm",
    "llmFailed",
    "jobsInserted",
    "jobsUpdated",
    "lastErrorClass",
)
COUNT_FIELDS = (
    "fetched",
    "retried",
    "skippedByFilter",
    "skippedByLlm",
    "llmFailed",
    "jobsInserted",
    "jobsUpdated",
)

_CONNECT_TIMEOUT_SECONDS = 2
_CLASS_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]*$")


class QueueUnavailableError(RuntimeError):
    """Redis could not be reached. The text holds only an exception class name."""


@dataclass(frozen=True, slots=True)
class SyncRequest:
    request_id: str
    requested_at: str


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _safe_class_name(value: str) -> str:
    candidate = value.strip()[:100]
    return candidate if _CLASS_NAME_RE.fullmatch(candidate) else "UnknownError"


class SyncQueue:
    """Thin Redis client for the request list, dedupe marker and status hash."""

    def __init__(self, redis_url: str, *, client: Any | None = None) -> None:
        self._redis_url = redis_url
        self._client = client  # injected in tests; never logged

    def _call(self, operation: str, *args: Any, **kwargs: Any) -> Any:
        if self._client is None:
            try:
                import redis

                self._client = redis.Redis.from_url(
                    self._redis_url,
                    socket_connect_timeout=_CONNECT_TIMEOUT_SECONDS,
                    socket_timeout=_CONNECT_TIMEOUT_SECONDS,
                    decode_responses=True,
                )
            except Exception as exc:
                # Never chain the original error: its text may contain the URL.
                raise QueueUnavailableError(type(exc).__name__) from None
        try:
            return getattr(self._client, operation)(*args, **kwargs)
        except Exception as exc:
            raise QueueUnavailableError(type(exc).__name__) from None

    def take(self, timeout: int = 1) -> SyncRequest | None:
        """Take the oldest valid request; discard malformed payloads and continue."""
        while True:
            result = self._call("blpop", REQUESTS_KEY, timeout=timeout)
            if not result:
                return None
            payload = result[1] if isinstance(result, tuple | list) else result
            try:
                parsed = json.loads(payload)
            except (TypeError, ValueError):
                logger.warning("discarding malformed sync request")
                continue
            if (
                not isinstance(parsed, dict)
                or not isinstance(parsed.get("request_id"), str)
                or not parsed["request_id"]
                or not isinstance(parsed.get("requested_at"), str)
                or not parsed["requested_at"]
            ):
                logger.warning("discarding malformed sync request")
                continue
            try:
                self._call("delete", MARKER_KEY)
            except QueueUnavailableError as exc:
                # The request is already off the list: keep it and let the marker
                # expire on its own (≤ 600 s) rather than dropping the payload.
                logger.warning("sync marker delete failed: %s", type(exc).__name__)
            return SyncRequest(parsed["request_id"], parsed["requested_at"])

    def requeue(self, request: SyncRequest) -> None:
        """Push a taken request back so a failed status write does not lose it."""
        self._call(
            "lpush",
            REQUESTS_KEY,
            json.dumps({"request_id": request.request_id, "requested_at": request.requested_at}),
        )

    def mark_running(self, request_id: str) -> None:
        self._call("hdel", STATUS_KEY, *STALE_RUN_FIELDS)
        self._call(
            "hset",
            STATUS_KEY,
            mapping={
                "state": "running",
                "requestId": request_id,
                "startedAt": _now(),
            },
        )
        self._call("expire", STATUS_KEY, RUNNING_STATUS_TTL_SECONDS)

    def mark_done(self, report: BatchReport) -> None:
        self._call(
            "hset",
            STATUS_KEY,
            mapping={
                "state": "done",
                "finishedAt": _now(),
                "runId": report.run_id,
                "fetched": str(report.fetched),
                "retried": str(report.retried),
                "skippedByFilter": str(report.skipped_by_filter),
                "skippedByLlm": str(report.skipped_by_llm),
                "llmFailed": str(report.llm_failed),
                "jobsInserted": str(report.jobs_inserted),
                "jobsUpdated": str(report.jobs_updated),
                "lastErrorClass": "",
            },
        )
        self._call("expire", STATUS_KEY, FINAL_STATUS_TTL_SECONDS)

    def mark_failed(self, error_class: str) -> None:
        self._call("hdel", STATUS_KEY, "runId", *COUNT_FIELDS)
        self._call(
            "hset",
            STATUS_KEY,
            mapping={
                "state": "failed",
                "finishedAt": _now(),
                "lastErrorClass": _safe_class_name(error_class),
            },
        )
        self._call("expire", STATUS_KEY, FINAL_STATUS_TTL_SECONDS)

    def close(self) -> None:
        """Best-effort close; a close failure must never break the loop."""
        if self._client is None:
            return
        try:
            self._client.close()
        except Exception as exc:
            logger.warning("sync queue close failed: %s", type(exc).__name__)
