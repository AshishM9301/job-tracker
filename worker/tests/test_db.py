"""Opt-in Postgres tests (RUN_DB_TESTS=1). Fake Gmail/extractor, real DB.

Every row uses a unique task4-<uuid>- prefix and only those rows are deleted.
DATABASE_URL is read but never printed.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from psycopg.errors import UniqueViolation
from psycopg.rows import dict_row
from worker.config import Settings
from worker.db import JobStore, is_link_conflict
from worker.extractor import InvalidExtractionError, TransientExtractionError
from worker.link import normalize_link
from worker.models import Extraction
from worker.pipeline import run_batch

from tests.fakes import FakeGmailClient, raw_email

pytestmark = [
    pytest.mark.db,
    pytest.mark.skipif(
        os.environ.get("RUN_DB_TESTS") != "1",
        reason="set RUN_DB_TESTS=1 to run Postgres tests",
    ),
]


def _settings() -> Settings:
    return Settings(
        database_url=os.environ["DATABASE_URL"],
        ollama_url="http://ollama.test:11434",
        ollama_model="qwen2.5:7b",
        sync_interval_hours=3,
        gmail_credentials_file="/missing/credentials.json",
        gmail_token_file="/missing/token.json",
        gmail_lookback_days=7,
        log_level="INFO",
    )


@pytest.fixture
def db() -> Iterator[tuple[JobStore, str]]:
    store = JobStore(_settings())
    prefix = f"task4-{uuid4().hex}-"
    try:
        yield store, prefix
    finally:
        with store.conn.cursor() as cur:
            cur.execute(
                "DELETE FROM status_history WHERE job_id IN "
                "(SELECT id FROM jobs WHERE email_id LIKE %s)",
                (prefix + "%",),
            )
            cur.execute("DELETE FROM jobs WHERE email_id LIKE %s", (prefix + "%",))
            cur.execute("DELETE FROM processed_emails WHERE email_id LIKE %s", (prefix + "%",))
        store.conn.commit()
        store.close()


def _extraction(prefix: str, *, link: str | None = None, jobs: int = 1) -> Extraction:
    return Extraction.model_validate(
        {
            "is_job_related": True,
            "email_type": "job_alert",
            "status_signal": None,
            "jobs": [
                {
                    "title": f"Engineer {index}",
                    "company": "Acme Corp",
                    "location": "Remote" if index == 0 else None,
                    "link": link or f"https://jobs.example.com/view/{prefix}{index}",
                    "apply_email": "jobs@example.com" if index == 0 else None,
                }
                for index in range(jobs)
            ],
        }
    )


def _attempts(store: JobStore, email_id: str) -> int:
    with store.conn.cursor() as cur:
        cur.execute("SELECT attempts FROM processed_emails WHERE email_id = %s", (email_id,))
        row = cur.fetchone()
    assert row is not None
    return int(row["attempts"])


def test_failed_attempts_and_retry_eligibility(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    email_id = prefix + "attempts"
    for expected in (1, 2, 3):
        store.mark_processed(email_id, "failed", f"InvalidExtractionError: try {expected}")
        assert _attempts(store, email_id) == expected
        assert (email_id in store.list_retryable_failed_ids(3)) is (expected < 3)


def test_terminal_statuses_keep_attempts_and_clear_error(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    email_id = prefix + "terminal"
    store.mark_processed(email_id, "failed", "InvalidExtractionError: bad output")
    store.mark_processed(email_id, "ok")
    assert _attempts(store, email_id) == 1
    store.mark_processed(email_id, "skipped")
    assert _attempts(store, email_id) == 1
    with store.conn.cursor() as cur:
        cur.execute("SELECT status, error FROM processed_emails WHERE email_id = %s", (email_id,))
        row = cur.fetchone()
    assert row is not None and row["status"] == "skipped" and row["error"] is None
    assert email_id not in store.list_retryable_failed_ids(3)


def test_retryable_ids_are_oldest_first_and_filtered(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    older, newer, permanent, ok = (prefix + suffix for suffix in ("old", "new", "max", "ok"))
    for email_id in (older, newer, permanent):
        store.mark_processed(email_id, "failed", "InvalidExtractionError: x")
    store.mark_processed(ok, "ok")
    now = datetime.now(UTC)
    with store.conn.cursor() as cur:
        cur.execute(
            "UPDATE processed_emails SET processed_at = %s WHERE email_id = %s",
            (now - timedelta(hours=2), older),
        )
        cur.execute(
            "UPDATE processed_emails SET processed_at = %s WHERE email_id = %s",
            (now - timedelta(hours=1), newer),
        )
        cur.execute("UPDATE processed_emails SET attempts = 3 WHERE email_id = %s", (permanent,))
    store.conn.commit()
    assert store.list_retryable_failed_ids(3) == [older, newer]


def test_upsert_twice_is_idempotent(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    email_id = prefix + "upsert"
    extraction = _extraction(prefix)
    first = store.upsert_jobs(email_id, extraction, "linkedin")
    second = store.upsert_jobs(email_id, extraction, "linkedin")
    store.conn.commit()
    assert first[0].inserted is True and second[0].inserted is False
    assert first[0].job_id == second[0].job_id
    with store.conn.cursor() as cur:
        cur.execute("SELECT id FROM jobs WHERE email_id = %s", (email_id,))
        jobs = cur.fetchall()
        cur.execute(
            "SELECT COUNT(*) AS n FROM status_history WHERE job_id = %s", (first[0].job_id,)
        )
        history = cur.fetchone()
    assert len(jobs) == 1
    assert history is not None and history["n"] == 1


def test_fill_empty_only_preserves_user_fields(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    email_id = prefix + "owned"
    extraction = _extraction(prefix, link=f"https://jobs.example.com/view/{prefix}owned")
    job = extraction.jobs[0]
    link, key = normalize_link(job.link, job.title, job.company, job.location)
    applied_at = datetime.now(UTC) - timedelta(days=1)
    with store.conn.cursor() as cur:
        cur.execute(
            "INSERT INTO jobs (title, company, dedupe_key, email_id, status, notes, applied_at, "
            "draft_id) VALUES (%s, %s, %s, %s, 'saved', 'keep me', %s, 'draft-7')",
            ("Old Title", "Old Company", key, email_id, applied_at),
        )
    result = store.upsert_jobs(email_id, extraction, "linkedin")[0]
    store.conn.commit()
    assert result.inserted is False
    with store.conn.cursor() as cur:
        cur.execute("SELECT * FROM jobs WHERE id = %s", (result.job_id,))
        row = cur.fetchone()
    assert row is not None
    assert (row["title"], row["company"], row["source"], row["status"]) == (
        "Old Title",
        "Old Company",
        "other",
        "saved",
    )
    assert row["notes"] == "keep me" and row["draft_id"] == "draft-7"
    assert row["applied_at"] == applied_at
    assert (row["location"], row["apply_email"], row["link"]) == (
        "Remote",
        "jobs@example.com",
        link,
    )
    assert row["posted_date"] is None


def test_diagnostic_identifies_jobs_link_unique(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    target = f"https://jobs.example.com/view/{prefix}diag"
    with store.conn.cursor() as cur:
        cur.execute(
            "INSERT INTO jobs (title, company, dedupe_key, link, email_id) "
            "VALUES (%s, %s, %s, %s, %s)",
            ("A", "B", prefix + "-diag-1", target, prefix + "diag-1"),
        )
    with (
        pytest.raises(UniqueViolation) as info,
        store.conn.transaction(),
        store.conn.cursor() as cur,
    ):
        cur.execute(
            "INSERT INTO jobs (title, company, dedupe_key, link, email_id) "
            "VALUES (%s, %s, %s, %s, %s)",
            ("C", "D", prefix + "-diag-2", target, prefix + "diag-2"),
        )
    assert is_link_conflict(info.value)
    store.conn.commit()


def test_forced_link_conflict_updates_existing_row(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    target = f"https://jobs.example.com/view/{prefix}conflict"
    with store.conn.cursor() as cur:
        cur.execute(
            "INSERT INTO jobs (title, company, dedupe_key, link, email_id, status) "
            "VALUES (%s, %s, %s, %s, %s, 'saved')",
            ("Seed", "Seed Co", prefix + "-seed-key", target, prefix + "seed"),
        )
    extraction = _extraction(prefix, link=target)
    result = store.upsert_jobs(prefix + "conflict", extraction, "linkedin")[0]
    store.conn.commit()
    assert result.inserted is False
    with store.conn.cursor() as cur:
        cur.execute("SELECT id, email_id, status, title FROM jobs WHERE link = %s", (target,))
        rows = cur.fetchall()
        cur.execute("SELECT COUNT(*) AS n FROM status_history WHERE job_id = %s", (result.job_id,))
        history = cur.fetchone()
    assert len(rows) == 1
    assert rows[0]["email_id"] == prefix + "seed"
    assert rows[0]["status"] == "saved" and rows[0]["title"] == "Seed"
    assert history is not None and history["n"] == 0


def _fake_run(store: JobStore, email_id: str, extraction: Any) -> Any:
    gmail = FakeGmailClient([email_id], {email_id: raw_email(email_id)})
    fn = extraction if callable(extraction) else (lambda _body: extraction)
    return run_batch(_settings(), gmail=gmail, store=store, extract_fn=fn)


def test_double_run_inserts_one_job_and_one_history_row(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    email_id = prefix + "e2e"
    extraction = _extraction(prefix)
    first = _fake_run(store, email_id, extraction)
    second = _fake_run(store, email_id, extraction)
    with store.conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) AS n FROM jobs WHERE email_id = %s", (email_id,))
        jobs = cur.fetchone()
        cur.execute(
            "SELECT COUNT(*) AS n FROM status_history WHERE job_id IN "
            "(SELECT id FROM jobs WHERE email_id = %s)",
            (email_id,),
        )
        history = cur.fetchone()
    assert first.jobs_inserted == 1 and second.jobs_inserted == 0
    assert second.fetched == 0
    assert jobs is not None and jobs["n"] == 1
    assert history is not None and history["n"] == 1


def test_invalid_extraction_three_times_then_permanent(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    email_id = prefix + "bad"

    def invalid(_body: str) -> Extraction:
        raise InvalidExtractionError("jobs: Field required")

    for expected in (1, 2, 3):
        report = _fake_run(store, email_id, invalid)
        assert report.llm_failed == 1
        assert _attempts(store, email_id) == expected
    fourth = _fake_run(store, email_id, invalid)
    assert fourth.fetched == 0
    assert _attempts(store, email_id) == 3


def test_transient_extraction_writes_no_row_then_retries(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    email_id = prefix + "transient"

    def transient(_body: str) -> Extraction:
        raise TransientExtractionError("Ollama transport error: ReadTimeout")

    first = _fake_run(store, email_id, transient)
    with store.conn.cursor() as cur:
        cur.execute("SELECT 1 FROM processed_emails WHERE email_id = %s", (email_id,))
        assert cur.fetchone() is None
    assert first.fetched == 1
    second = _fake_run(store, email_id, _extraction(prefix))
    assert second.jobs_inserted == 1
    with store.conn.cursor() as cur:
        cur.execute("SELECT status FROM processed_emails WHERE email_id = %s", (email_id,))
        row = cur.fetchone()
    assert row is not None and row["status"] == "ok"


def test_forced_link_conflict_still_marks_email_ok(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    email_id = prefix + "conflict-e2e"
    target = f"https://jobs.example.com/view/{prefix}conflict-e2e"
    with store.conn.cursor() as cur:
        cur.execute(
            "INSERT INTO jobs (title, company, dedupe_key, link, email_id) "
            "VALUES (%s, %s, %s, %s, %s)",
            ("Seed", "Seed Co", prefix + "-e2e-key", target, prefix + "seed"),
        )
    report = _fake_run(store, email_id, _extraction(prefix, link=target))
    with store.conn.cursor() as cur:
        cur.execute("SELECT status FROM processed_emails WHERE email_id = %s", (email_id,))
        row = cur.fetchone()
    assert report.jobs_updated == 1 and report.jobs_inserted == 0
    assert row is not None and row["status"] == "ok"


def test_mark_processed_is_visible_to_second_connection(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    email_id = prefix + "mark-visible"
    store.mark_processed(email_id, "skipped")
    second: psycopg.Connection | None = None
    try:
        second = psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row)
        with second.cursor() as cur:
            cur.execute("SELECT status FROM processed_emails WHERE email_id = %s", (email_id,))
            row = cur.fetchone()
    finally:
        if second is not None:
            second.close()
    assert row is not None and row["status"] == "skipped"


def test_run_batch_persists_jobs_visible_to_second_connection(db: tuple[JobStore, str]) -> None:
    _store, prefix = db
    email_id = prefix + "persist-e2e"
    extraction = _extraction(prefix)
    run_batch(
        _settings(),
        gmail=FakeGmailClient([email_id], {email_id: raw_email(email_id)}),
        store=None,
        extract_fn=lambda _body: extraction,
    )
    second: psycopg.Connection | None = None
    try:
        second = psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row)
        with second.cursor() as cur:
            cur.execute("SELECT id FROM jobs WHERE email_id = %s", (email_id,))
            jobs = cur.fetchall()
            cur.execute("SELECT status FROM processed_emails WHERE email_id = %s", (email_id,))
            ledger = cur.fetchone()
            cur.execute(
                "SELECT COUNT(*) AS n FROM status_history WHERE job_id IN "
                "(SELECT id FROM jobs WHERE email_id = %s)",
                (email_id,),
            )
            history = cur.fetchone()
    finally:
        if second is not None:
            second.close()
    assert len(jobs) == 1
    assert ledger is not None and ledger["status"] == "ok"
    assert history is not None and history["n"] == 1


# --------------------------------------------------------------------------- #
# Task 11: received_at, batched ledger ids, automatic status (opt-in)
# --------------------------------------------------------------------------- #


def _confirmation(
    *, signal: str, email_type: str = "application_update", title: str = "Data Analyst"
) -> Extraction:
    return Extraction.model_validate(
        {
            "is_job_related": True,
            "email_type": email_type,
            "status_signal": signal,
            "jobs": [
                {
                    "title": title,
                    "company": "Wafer Technologies",
                    "location": None,
                    "link": None,
                    "apply_email": None,
                }
            ],
        }
    )


def _seed_job(
    store: JobStore,
    *,
    email_id: str,
    dedupe_key: str,
    title: str = "Data Analyst",
    company: str = "Wafer Technologies Pvt Ltd",
    location: str | None = None,
    status: str = "new",
) -> str:
    with store.conn.cursor() as cur:
        cur.execute(
            "INSERT INTO jobs (title, company, location, dedupe_key, email_id, status) "
            "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
            (title, company, location, dedupe_key, email_id, status),
        )
        row = cur.fetchone()
    assert row is not None
    return str(row["id"])


def _job_row(store: JobStore, job_id: str) -> dict[str, Any]:
    with store.conn.cursor() as cur:
        cur.execute("SELECT * FROM jobs WHERE id = %s", (job_id,))
        row = cur.fetchone()
    assert row is not None
    return row


def test_mark_processed_stores_received_at_and_keeps_first(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    first = datetime(2026, 11, 26, 10, 0, tzinfo=UTC)
    later = first + timedelta(hours=2)
    for suffix, status in (("ok", "ok"), ("failed", "failed")):
        email_id = prefix + "received-" + suffix
        error = "InvalidExtractionError: x" if status == "failed" else None
        store.mark_processed(email_id, status, error, received_at=first)
        store.mark_processed(email_id, status, error, received_at=later)
        with store.conn.cursor() as cur:
            cur.execute("SELECT received_at FROM processed_emails WHERE email_id = %s", (email_id,))
            row = cur.fetchone()
        assert row is not None and row["received_at"] == first


def test_processed_ids_returns_one_batched_set(db: tuple[JobStore, str]) -> None:
    store, prefix = db
    known = [prefix + "ids-a", prefix + "ids-b"]
    for email_id in known:
        store.mark_processed(email_id, "ok")
    assert store.processed_ids([*known, prefix + "missing", known[0]]) == set(known)
    assert store.processed_ids([]) == set()


def test_wafer_confirmation_advances_existing_job_without_duplicate(
    db: tuple[JobStore, str],
) -> None:
    store, prefix = db
    email_id = prefix + "wafer"
    job_id = _seed_job(
        store,
        email_id=email_id,
        dedupe_key=prefix + "-wafer-key",
        location="Hyderabad",
    )
    results = store.apply_email_status(email_id, _confirmation(signal="applied"), "linkedin")
    store.conn.commit()
    assert len(results) == 1 and results[0].job_id == job_id and results[0].inserted is False
    row = _job_row(store, job_id)
    assert row["status"] == "applied" and row["applied_at"] is not None
    with store.conn.cursor() as cur:
        cur.execute("SELECT note FROM status_history WHERE job_id = %s", (job_id,))
        notes = [str(history["note"]) for history in cur.fetchall()]
        cur.execute(
            "SELECT COUNT(*) AS n FROM jobs WHERE lower(title) = lower('Data Analyst')",
        )
        count = cur.fetchone()
    assert any(note.startswith("auto: application_update") for note in notes)
    assert count is not None and count["n"] == 1


def test_status_confirmation_with_no_match_inserts_applied_job(
    db: tuple[JobStore, str],
) -> None:
    store, prefix = db
    email_id = prefix + "new-applied"
    results = store.apply_email_status(email_id, _confirmation(signal="applied"), "linkedin")
    store.conn.commit()
    assert len(results) == 1 and results[0].inserted is True
    row = _job_row(store, results[0].job_id)
    assert row["status"] == "applied" and row["applied_at"] is not None
    assert row["email_id"] == email_id and row["source"] == "linkedin"
    with store.conn.cursor() as cur:
        cur.execute("SELECT note FROM status_history WHERE job_id = %s", (results[0].job_id,))
        history = cur.fetchone()
    assert history is not None and str(history["note"]).startswith("auto: application_update")


def test_status_transitions_are_forward_only_and_ambiguity_is_ignored(
    db: tuple[JobStore, str],
) -> None:
    store, prefix = db
    # Each scenario owns its title so a row from another case cannot join its
    # candidate set. The two legal-suffix cases still exercise normalized matching.
    # interview -> applied is a no-op.
    interview_id = _seed_job(
        store,
        email_id=prefix + "interview",
        dedupe_key=prefix + "-interview-key",
        title="Interview Role",
        status="interview",
    )
    assert (
        store.apply_email_status(
            prefix + "interview",
            _confirmation(signal="applied", title="Interview Role"),
            "linkedin",
        )
        == []
    )
    assert _job_row(store, interview_id)["status"] == "interview"

    # applied -> rejected works.
    applied_id = _seed_job(
        store,
        email_id=prefix + "applied",
        dedupe_key=prefix + "-applied-key",
        title="Applied Role",
        status="applied",
    )
    rejection = _confirmation(signal="rejected", email_type="rejection", title="Applied Role")
    results = store.apply_email_status(prefix + "applied", rejection, "linkedin")
    store.conn.commit()
    assert len(results) == 1 and results[0].job_id == applied_id
    assert _job_row(store, applied_id)["status"] == "rejected"

    # Two exact company/title matches are ambiguous: nothing changes.
    for suffix in ("a", "b"):
        _seed_job(
            store,
            email_id=prefix + "ambiguous-" + suffix,
            dedupe_key=prefix + "-ambiguous-" + suffix,
            title="Ambiguous Role",
            company="Wafer Technologies",
        )
    assert (
        store.apply_email_status(
            prefix + "ambiguous",
            _confirmation(signal="applied", title="Ambiguous Role"),
            "linkedin",
        )
        == []
    )
    with store.conn.cursor() as cur:
        cur.execute("SELECT status FROM jobs WHERE email_id LIKE %s", (prefix + "ambiguous-%",))
        statuses = [row["status"] for row in cur.fetchall()]
    assert statuses == ["new", "new"]


def test_upsert_touches_updated_at_only_when_it_fills_a_value(
    db: tuple[JobStore, str],
) -> None:
    store, prefix = db
    old = datetime(2020, 1, 1, tzinfo=UTC)

    # Nothing to fill: every column is already populated, so updated_at stays.
    no_fill = _extraction(prefix, link=f"https://jobs.example.com/view/{prefix}no-fill")
    job = no_fill.jobs[0]
    link, key = normalize_link(job.link, job.title, job.company, job.location)
    unchanged_id = _seed_job(store, email_id=prefix + "no-fill", dedupe_key=key)
    with store.conn.cursor() as cur:
        cur.execute(
            "UPDATE jobs SET location = %s, apply_email = %s, link = %s, updated_at = %s "
            "WHERE id = %s",
            (job.location, job.apply_email, link, old, unchanged_id),
        )
    store.upsert_jobs(prefix + "no-fill", no_fill, "linkedin")
    store.conn.commit()
    assert _job_row(store, unchanged_id)["updated_at"] == old

    # A real fill bumps updated_at.
    fill = _extraction(prefix, link=f"https://jobs.example.com/view/{prefix}fill")
    job = fill.jobs[0]
    _link, fill_key = normalize_link(job.link, job.title, job.company, job.location)
    filled_id = _seed_job(store, email_id=prefix + "fill", dedupe_key=fill_key)
    store.upsert_jobs(prefix + "fill", fill, "linkedin")
    store.conn.commit()
    filled = _job_row(store, filled_id)
    assert filled["location"] == job.location and filled["updated_at"] != old
