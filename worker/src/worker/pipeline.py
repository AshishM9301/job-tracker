"""Batch pipeline (SPEC.md §7).

Every email is isolated: invalid LLM output marks that email 'failed',
transient errors leave it unprocessed for the next run, and the batch
continues. Auth, Ollama configuration and database failures abort the run.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from worker.config import Settings
from worker.db import JobStore
from worker.extractor import (
    MAX_ERROR_CHARS,
    InvalidExtractionError,
    TransientExtractionError,
    extract,
)
from worker.filter import EmailHeaders, is_candidate, source_for_sender
from worker.gmail_client import (
    GmailClient,
    GmailMessageNotFoundError,
    GmailTransientError,
)
from worker.models import Extraction
from worker.ollama_client import OllamaClient
from worker.status import effective_status_signal

logger = logging.getLogger(__name__)

MAX_RETRIES_PER_RUN = 100
MAX_MESSAGES_PER_RUN = 500
MAX_FAILED_ATTEMPTS = 3

ExtractFn = Callable[[str], Extraction]


@dataclass(slots=True)
class BatchReport:
    run_id: str
    fetched: int = 0
    retried: int = 0
    skipped_by_filter: int = 0
    skipped_by_llm: int = 0
    llm_failed: int = 0
    jobs_inserted: int = 0
    jobs_updated: int = 0
    duration_seconds: float = 0.0


def _content_free_error(exc: Exception) -> str:
    detail = f"{type(exc).__name__}: {exc}"
    return detail[:MAX_ERROR_CHARS].replace("\r", " ").replace("\n", " ")


def _process_one(
    email_id: str, gmail: Any, store: Any, extract_fn: ExtractFn, report: BatchReport
) -> None:
    try:
        raw = gmail.get_message(email_id)
    except (GmailMessageNotFoundError, GmailTransientError) as exc:
        logger.warning("email %s not fetched: %s", email_id, type(exc).__name__)
        return

    if not is_candidate(EmailHeaders(raw.sender, raw.subject, raw.body)):
        store.mark_processed(email_id, "skipped", received_at=raw.received_at)
        report.skipped_by_filter += 1
        return

    try:
        extraction = extract_fn(raw.body)
    except InvalidExtractionError as exc:
        store.mark_processed(
            email_id, "failed", _content_free_error(exc), received_at=raw.received_at
        )
        report.llm_failed += 1
        return
    except TransientExtractionError as exc:
        logger.warning("email %s extraction transient: %s", email_id, type(exc).__name__)
        return

    if not extraction.is_job_related:
        store.mark_processed(email_id, "skipped", received_at=raw.received_at)
        report.skipped_by_llm += 1
        return

    signal = effective_status_signal(extraction.email_type, extraction.status_signal)
    with store.transaction():
        source = source_for_sender(raw.sender)
        if signal is not None:
            results = store.apply_email_status(email_id, extraction, source)
        else:
            results = store.upsert_jobs(email_id, extraction, source)
        store.mark_processed(email_id, "ok", received_at=raw.received_at)
    report.jobs_inserted += sum(1 for result in results if result.inserted)
    report.jobs_updated += sum(1 for result in results if not result.inserted)


def run_batch(
    settings: Settings,
    *,
    gmail: Any = None,
    store: Any = None,
    extract_fn: ExtractFn | None = None,
) -> BatchReport:
    """One full pass: retry ids first, then the fixed lookback window."""
    started = time.monotonic()
    report = BatchReport(run_id=uuid4().hex)
    owns_gmail = gmail is None
    owns_store = store is None
    owned_ollama: OllamaClient | None = None
    try:
        if store is None:
            store = JobStore(settings)
        if gmail is None:
            gmail = GmailClient(settings.gmail_credentials_file, settings.gmail_token_file)
        if extract_fn is None:
            owned_ollama = OllamaClient(settings)
            owned_ollama.check()  # once per batch, before any email

            def default_extract(body: str) -> Extraction:
                return extract(body, client=owned_ollama, settings=settings)

            extract_fn = default_extract

        after_epoch = int(
            (datetime.now(UTC) - timedelta(days=settings.gmail_lookback_days)).timestamp()
        )
        retry_ids = store.list_retryable_failed_ids(MAX_FAILED_ATTEMPTS)
        if len(retry_ids) > MAX_RETRIES_PER_RUN:
            logger.warning("retry backlog %d exceeds cap %d", len(retry_ids), MAX_RETRIES_PER_RUN)
        retry_ids = retry_ids[:MAX_RETRIES_PER_RUN]
        report.retried = len(retry_ids)

        ids = list(retry_ids)
        if len(ids) < MAX_MESSAGES_PER_RUN:
            window_ids = gmail.list_message_ids(
                after_epoch,
                limit=MAX_MESSAGES_PER_RUN - len(ids),
                skip_many=store.processed_ids,
            )
            seen = set(ids)
            for email_id in window_ids:
                if email_id not in seen:
                    ids.append(email_id)
                    seen.add(email_id)
        report.fetched = len(ids)

        for email_id in ids:
            _process_one(email_id, gmail, store, extract_fn, report)
    finally:
        if owns_gmail and gmail is not None:
            gmail.close()
        if owns_store and store is not None:
            store.close()
        if owned_ollama is not None:
            owned_ollama.close()

    report.duration_seconds = time.monotonic() - started
    logger.info(
        "batch done run_id=%s fetched=%d retried=%d skipped_by_filter=%d "
        "skipped_by_llm=%d llm_failed=%d jobs_inserted=%d jobs_updated=%d duration=%.2fs",
        report.run_id,
        report.fetched,
        report.retried,
        report.skipped_by_filter,
        report.skipped_by_llm,
        report.llm_failed,
        report.jobs_inserted,
        report.jobs_updated,
        report.duration_seconds,
    )
    return report
