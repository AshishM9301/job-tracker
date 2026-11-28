"""Shared in-memory fakes. No network, no credentials, no database."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from uuid import uuid4

from worker.db import UpsertResult
from worker.gmail_client import RawEmail


class FakeRequest:
    def __init__(self, result: Any) -> None:
        self._result = result

    def execute(self) -> Any:
        if isinstance(self._result, Exception):
            raise self._result
        return self._result


class FakeGmailService:
    """Minimal googleapiclient-shaped service (no MagicMock chain)."""

    def __init__(self, pages: list[Any], messages: dict[str, Any] | None = None) -> None:
        self._pages = list(pages)
        self._messages = dict(messages or {})
        self.list_calls: list[dict[str, Any]] = []
        self.get_calls: list[dict[str, Any]] = []
        self.closed = False

    def users(self) -> FakeGmailService:
        return self

    def messages(self) -> FakeGmailService:
        return self

    def list(self, **kwargs: Any) -> FakeRequest:
        self.list_calls.append(kwargs)
        return FakeRequest(self._pages.pop(0) if self._pages else {})

    def get(self, **kwargs: Any) -> FakeRequest:
        self.get_calls.append(kwargs)
        return FakeRequest(self._messages.get(kwargs.get("id"), {"payload": {}}))

    def close(self) -> None:
        self.closed = True


class FakeGmailClient:
    def __init__(self, ids: list[str], messages: dict[str, Any] | None = None) -> None:
        self.ids = list(ids)
        self.messages = dict(messages or {})
        self.list_calls: list[tuple[int, int]] = []
        self.get_calls: list[str] = []
        self.skipped: list[str] = []
        self.closed = False

    def list_message_ids(
        self, after_epoch: int, limit: int = 500, *, skip: Any = None
    ) -> list[str]:
        self.list_calls.append((after_epoch, limit))
        result: list[str] = []
        for email_id in self.ids:
            if len(result) == limit:
                break
            if skip is not None and skip(email_id):
                continue
            self.skipped.append(email_id)
            result.append(email_id)
        return result

    def get_message(self, email_id: str) -> RawEmail:
        self.get_calls.append(email_id)
        value = self.messages.get(email_id)
        if isinstance(value, Exception):
            raise value
        return value  # type: ignore[return-value]

    def close(self) -> None:
        self.closed = True


class FakeStore:
    def __init__(self, retry_ids: list[str] | None = None) -> None:
        self.retry_ids = list(retry_ids or [])
        self.processed: dict[str, str] = {}
        self.upserts: list[tuple[str, Any, str]] = []
        self.mark_calls: list[tuple[str, str, str | None]] = []
        self.transactions = 0
        self.closed = False
        self.results: list[UpsertResult] | None = None

    def is_processed(self, email_id: str) -> bool:
        return email_id in self.processed

    def list_retryable_failed_ids(self, max_attempts: int) -> list[str]:
        return list(self.retry_ids)

    @contextmanager
    def transaction(self) -> Iterator[None]:
        self.transactions += 1
        yield

    def upsert_jobs(self, email_id: str, extraction: Any, source: str) -> list[UpsertResult]:
        self.upserts.append((email_id, extraction, source))
        if self.results is not None:
            return list(self.results)
        return [UpsertResult(job_id=uuid4().hex, inserted=True) for _ in extraction.jobs]

    def mark_processed(self, email_id: str, status: str, error: str | None = None) -> None:
        self.mark_calls.append((email_id, status, error))
        self.processed[email_id] = status

    def close(self) -> None:
        self.closed = True


def raw_email(
    email_id: str,
    sender: str = "Alerts <alerts@linkedin.com>",
    subject: str = "3 new jobs for you",
    body: str = "Engineer at Acme Corp",
) -> RawEmail:
    return RawEmail(
        email_id=email_id,
        sender=sender,
        subject=subject,
        date_header="Thu, 26 Nov 2026 10:00:00 +0000",
        body=body,
    )
