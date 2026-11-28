"""Postgres access for the worker (psycopg 3, raw parameterized SQL).

The worker never runs migrations and never issues DDL. All writes are
idempotent: ON CONFLICT for jobs and processed_emails, guarded insert for
status_history.

TODO(NOTES task 4): implement against web/src/server/db/schema.ts.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

from worker.config import Settings
from worker.models import Extraction

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class UpsertResult:
    job_id: str
    inserted: bool


class JobStore:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def is_processed(self, email_id: str) -> bool:
        """TODO(NOTES task 4)."""
        raise NotImplementedError("JobStore.is_processed (NOTES.md task 4)")

    def latest_processed_at(self) -> str | None:
        """TODO(NOTES task 4). ISO timestamp for the Gmail window, or None."""
        raise NotImplementedError("JobStore.latest_processed_at (NOTES.md task 4)")

    def upsert_jobs(self, email_id: str, extraction: Extraction, source: str) -> list[UpsertResult]:
        """TODO(NOTES task 4).

        One transaction: INSERT ... ON CONFLICT (dedupe_key) DO UPDATE filling
        only empty extraction columns; insert status_history('new') only when
        RETURNING (xmax = 0) says the row is new. Never touch status, notes,
        applied_at or draft_id.
        """
        raise NotImplementedError("JobStore.upsert_jobs (NOTES.md task 4)")

    def mark_processed(self, email_id: str, status: str, error: str | None = None) -> None:
        """TODO(NOTES task 4). error must be truncated and content-free."""
        raise NotImplementedError("JobStore.mark_processed (NOTES.md task 4)")
