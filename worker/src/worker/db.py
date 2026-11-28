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
        """TODO(NOTES task 4).

        True when processed_emails already has a row for this id. Used to skip
        ids during the window pass; retryable failures are selected separately
        by list_retryable_failed_ids().
        """
        raise NotImplementedError("JobStore.is_processed (NOTES.md task 4)")

    def list_retryable_failed_ids(self, max_attempts: int) -> list[str]:
        """TODO(NOTES task 4).

        Return email ids with status='failed' AND attempts < max_attempts,
        oldest first, so the pipeline can retry them before the window pass.
        """
        raise NotImplementedError("JobStore.list_retryable_failed_ids (NOTES.md task 4)")

    def upsert_jobs(self, email_id: str, extraction: Extraction, source: str) -> list[UpsertResult]:
        """TODO(NOTES task 4).

        One transaction: INSERT ... ON CONFLICT (dedupe_key) DO UPDATE filling
        only empty extraction columns; insert status_history('new') only when
        RETURNING (xmax = 0) says the row is new. Never touch status, notes,
        applied_at or draft_id.

        On a jobs_link_unique violation (same normalized link, different dedupe
        key): ROLLBACK TO SAVEPOINT, then apply the same fill-empty-only update
        to the row found by link. This must never fail the email.
        """
        raise NotImplementedError("JobStore.upsert_jobs (NOTES.md task 4)")

    def mark_processed(self, email_id: str, status: str, error: str | None = None) -> None:
        """TODO(NOTES task 4).

        Upsert the ledger row. status='failed' increments attempts (insert 1,
        conflict +1) and refreshes processed_at; ok/skipped leave attempts
        unchanged. error must be truncated and content-free.

        Never call this for transient Ollama/Gmail/network errors: those write
        no row at all (SPEC §6.3).
        """
        raise NotImplementedError("JobStore.mark_processed (NOTES.md task 4)")
