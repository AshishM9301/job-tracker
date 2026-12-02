"""Postgres access for the worker (psycopg 3, raw parameterized SQL).

The connection is opened with ``autocommit=True``, so no statement starts an
implicit transaction. Persistence boundaries are explicit: ``transaction()``
issues a real ``BEGIN``/``COMMIT`` and nested calls become savepoints, while
statements outside a transaction commit immediately. The pipeline wraps one
email's job upserts and its ledger row in exactly one such transaction.

The worker never runs migrations and never issues DDL. All writes are
idempotent: ON CONFLICT for jobs and processed_emails, guarded insert for
status_history. Email bodies, subjects and senders are never written here.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import psycopg
from psycopg.errors import UniqueViolation
from psycopg.rows import dict_row

from worker.config import Settings
from worker.link import normalize_link
from worker.models import Extraction
from worker.status import can_apply_status, effective_status_signal, normalize_company

logger = logging.getLogger(__name__)

PROCESSED_STATUSES = frozenset({"ok", "skipped", "failed"})
MAX_ERROR_CHARS = 500

_UPSERT_SQL = """
INSERT INTO jobs
    (title, company, location, link, apply_email, source, email_id, dedupe_key, posted_date)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NULL)
ON CONFLICT (dedupe_key) DO UPDATE SET
    location = COALESCE(jobs.location, EXCLUDED.location),
    apply_email = COALESCE(jobs.apply_email, EXCLUDED.apply_email),
    link = COALESCE(jobs.link, EXCLUDED.link),
    updated_at = CASE
      WHEN (jobs.location IS NULL AND EXCLUDED.location IS NOT NULL)
        OR (jobs.apply_email IS NULL AND EXCLUDED.apply_email IS NOT NULL)
        OR (jobs.link IS NULL AND EXCLUDED.link IS NOT NULL)
      THEN now() ELSE jobs.updated_at END
RETURNING id, (xmax = 0) AS inserted
"""
_UPDATE_BY_LINK_SQL = """
UPDATE jobs SET
    location = COALESCE(location, %s),
    apply_email = COALESCE(apply_email, %s),
    link = COALESCE(link, %s),
    updated_at = CASE
      WHEN (location IS NULL AND %s::text IS NOT NULL)
        OR (apply_email IS NULL AND %s::text IS NOT NULL)
        OR (link IS NULL AND %s::text IS NOT NULL)
      THEN now() ELSE updated_at END
WHERE link = %s
RETURNING id
"""
_MARK_FAILED_SQL = """
INSERT INTO processed_emails (email_id, status, attempts, error, processed_at, received_at)
VALUES (%s, 'failed', 1, %s, now(), %s)
ON CONFLICT (email_id) DO UPDATE SET
    status = 'failed',
    attempts = processed_emails.attempts + 1,
    error = EXCLUDED.error,
    processed_at = now(),
    received_at = COALESCE(processed_emails.received_at, EXCLUDED.received_at)
"""
_MARK_TERMINAL_SQL = """
INSERT INTO processed_emails (email_id, status, attempts, error, processed_at, received_at)
VALUES (%s, %s, 0, NULL, now(), %s)
ON CONFLICT (email_id) DO UPDATE SET
    status = EXCLUDED.status,
    attempts = processed_emails.attempts,
    error = NULL,
    processed_at = now(),
    received_at = COALESCE(processed_emails.received_at, EXCLUDED.received_at)
"""
_INSERT_STATUS_JOB_SQL = """
INSERT INTO jobs
    (title, company, location, link, apply_email, source, email_id, dedupe_key, posted_date,
     status, applied_at)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NULL, %s,
        CASE WHEN %s THEN now() ELSE NULL END)
RETURNING id
"""
_UPDATE_STATUS_SQL = """
UPDATE jobs SET
    status = %s,
    applied_at = CASE WHEN %s THEN COALESCE(applied_at, now()) ELSE applied_at END,
    updated_at = now()
WHERE id = %s
RETURNING id
"""
_INSERT_STATUS_HISTORY_SQL = """
INSERT INTO status_history (job_id, status, note) VALUES (%s, %s, %s)
"""


@dataclass(frozen=True, slots=True)
class UpsertResult:
    job_id: str
    inserted: bool


def clean_error(error: str | None) -> str | None:
    """Truncate and strip line breaks; never include email content here."""
    if error is None:
        return None
    return error[:MAX_ERROR_CHARS].replace("\r", " ").replace("\n", " ")


def is_link_conflict(exc: UniqueViolation) -> bool:
    """True only for the jobs_link_unique index violation."""
    name = (exc.diag.constraint_name or "").casefold()
    return name == "jobs_link_unique" or "jobs_link_unique" in str(exc).casefold()


class JobStore:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._conn: psycopg.Connection | None = None

    @property
    def conn(self) -> psycopg.Connection:
        if self._conn is None or self._conn.closed:
            self._conn = psycopg.connect(
                self._settings.database_url, row_factory=dict_row, autocommit=True
            )
        return self._conn

    def close(self) -> None:
        if self._conn is not None and not self._conn.closed:
            self._conn.close()
        self._conn = None

    def __enter__(self) -> JobStore:
        _ = self.conn
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    @contextmanager
    def transaction(self) -> Iterator[None]:
        """Explicit transaction; nested calls become psycopg savepoints."""
        with self.conn.transaction():
            yield

    def is_processed(self, email_id: str) -> bool:
        with self.conn.cursor() as cur:
            cur.execute("SELECT 1 FROM processed_emails WHERE email_id = %s LIMIT 1", (email_id,))
            return cur.fetchone() is not None

    def list_retryable_failed_ids(self, max_attempts: int) -> list[str]:
        with self.conn.cursor() as cur:
            cur.execute(
                "SELECT email_id FROM processed_emails "
                "WHERE status = 'failed' AND attempts < %s "
                "ORDER BY processed_at ASC, email_id ASC",
                (max_attempts,),
            )
            return [str(row["email_id"]) for row in cur.fetchall()]

    def upsert_jobs(self, email_id: str, extraction: Extraction, source: str) -> list[UpsertResult]:
        """Upsert every extracted job; insert history only for new rows."""
        results: list[UpsertResult] = []
        for job in extraction.jobs:
            link, dedupe_key = normalize_link(job.link, job.title, job.company, job.location)
            values = (
                job.title,
                job.company,
                job.location,
                link,
                job.apply_email,
                source,
                email_id,
                dedupe_key,
            )
            try:
                with self.conn.transaction(), self.conn.cursor() as cur:
                    cur.execute(_UPSERT_SQL, values)
                    row = cur.fetchone()
                    if row is None:
                        continue
                    inserted = bool(row["inserted"])
                    if inserted:
                        cur.execute(
                            "INSERT INTO status_history (job_id, status) VALUES (%s, 'new')",
                            (row["id"],),
                        )
                    results.append(UpsertResult(str(row["id"]), inserted))
            except UniqueViolation as exc:
                if not is_link_conflict(exc):
                    raise
                # The savepoint was rolled back; apply the same fill-empty-only
                # update to the row that already owns this normalized link.
                with self.conn.transaction(), self.conn.cursor() as cur:
                    cur.execute(
                        _UPDATE_BY_LINK_SQL,
                        (
                            job.location,
                            job.apply_email,
                            link,
                            job.location,
                            job.apply_email,
                            link,
                            link,
                        ),
                    )
                    conflicted = cur.fetchone()
                    if conflicted is None:
                        raise
                    results.append(UpsertResult(str(conflicted["id"]), False))
        return results

    def mark_processed(
        self,
        email_id: str,
        status: str,
        error: str | None = None,
        *,
        received_at: datetime | None = None,
    ) -> None:
        """Upsert one ledger row. Never call for transient errors.

        ``received_at`` is kept from the first observation across retries; it
        is the arrival time of the email, not of this processing attempt.
        """
        if status not in PROCESSED_STATUSES:
            raise ValueError(f"invalid processed_email status: {status}")
        with self.conn.cursor() as cur:
            if status == "failed":
                cur.execute(_MARK_FAILED_SQL, (email_id, clean_error(error), received_at))
            else:
                cur.execute(_MARK_TERMINAL_SQL, (email_id, status, received_at))

    def processed_ids(self, email_ids: Sequence[str]) -> set[str]:
        """One batched ledger lookup; dedupes the input and returns found ids."""
        unique = list(dict.fromkeys(email_ids))
        if not unique:
            return set()
        with self.conn.cursor() as cur:
            cur.execute("SELECT email_id FROM processed_emails WHERE email_id = ANY(%s)", (unique,))
            return {str(row["email_id"]) for row in cur.fetchall()}

    def _advance_status(
        self,
        cur: Any,
        job_id: str,
        current: str,
        signal: str,
        note: str,
    ) -> bool:
        """Apply one forward-only status change plus its history row."""
        if not can_apply_status(current, signal):
            return False
        cur.execute(_UPDATE_STATUS_SQL, (signal, signal == "applied", job_id))
        if cur.fetchone() is None:
            return False
        cur.execute(_INSERT_STATUS_HISTORY_SQL, (job_id, signal, note))
        return True

    def apply_email_status(
        self, email_id: str, extraction: Extraction, source: str
    ) -> list[UpsertResult]:
        """Advance the single matching job for an explicit status signal.

        Matching order: dedupe key, exact company/title, then normalized
        company among same-title candidates. Ambiguous matches are ignored.
        An inconsistent signal falls back to the ordinary fill-only upsert.
        """
        signal = effective_status_signal(extraction.email_type, extraction.status_signal)
        if signal is None:
            return self.upsert_jobs(email_id, extraction, source)

        note = f"auto: {extraction.email_type} {email_id}"
        results: list[UpsertResult] = []
        for job in extraction.jobs:
            link, dedupe_key = normalize_link(job.link, job.title, job.company, job.location)
            with self.conn.transaction(), self.conn.cursor() as cur:
                cur.execute(
                    "SELECT id, status FROM jobs WHERE dedupe_key = %s FOR UPDATE", (dedupe_key,)
                )
                row = cur.fetchone()
                if row is None:
                    cur.execute(
                        "SELECT id, status FROM jobs "
                        "WHERE lower(company) = lower(%s) AND lower(title) = lower(%s) "
                        "LIMIT 2 FOR UPDATE",
                        (job.company, job.title),
                    )
                    matches = cur.fetchall()
                    if len(matches) > 1:
                        continue
                    if matches:
                        row = matches[0]
                if row is None:
                    cur.execute(
                        "SELECT id, status, company FROM jobs WHERE lower(title) = lower(%s) "
                        "LIMIT 50 FOR UPDATE",
                        (job.title,),
                    )
                    normalized = normalize_company(job.company)
                    matches = [
                        candidate
                        for candidate in cur.fetchall()
                        if normalize_company(candidate["company"]) == normalized
                    ]
                    if len(matches) > 1:
                        continue
                    if matches:
                        row = matches[0]

                if row is not None:
                    job_id = str(row["id"])
                    if self._advance_status(cur, job_id, str(row["status"]), signal, note):
                        results.append(UpsertResult(job_id, False))
                    continue

                values = (
                    job.title,
                    job.company,
                    job.location,
                    link,
                    job.apply_email,
                    source,
                    email_id,
                    dedupe_key,
                    signal,
                    signal == "applied",
                )
                try:
                    with self.conn.transaction(), self.conn.cursor() as insert_cur:
                        insert_cur.execute(_INSERT_STATUS_JOB_SQL, values)
                        inserted = insert_cur.fetchone()
                        if inserted is None:
                            continue
                        insert_cur.execute(
                            _INSERT_STATUS_HISTORY_SQL, (inserted["id"], signal, note)
                        )
                        results.append(UpsertResult(str(inserted["id"]), True))
                except UniqueViolation as exc:
                    if not is_link_conflict(exc):
                        raise
                    # The savepoint rolled back: adopt the row owning this link.
                    with self.conn.transaction(), self.conn.cursor() as conflict_cur:
                        conflict_cur.execute(
                            "SELECT id, status FROM jobs WHERE link = %s FOR UPDATE", (link,)
                        )
                        conflicted = conflict_cur.fetchone()
                        if conflicted is None:
                            raise
                        job_id = str(conflicted["id"])
                        if self._advance_status(
                            conflict_cur, job_id, str(conflicted["status"]), signal, note
                        ):
                            results.append(UpsertResult(job_id, False))
        return results
