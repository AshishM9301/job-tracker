"""Batch pipeline (SPEC.md §7).

TODO(NOTES task 4): implement run_batch end to end. Every email is isolated:
invalid LLM output marks that email 'failed', transient errors leave it
unprocessed for the next run, and the batch continues.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

from worker.config import Settings

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class BatchReport:
    run_id: str
    fetched: int = 0
    skipped_by_filter: int = 0
    skipped_by_llm: int = 0
    llm_failed: int = 0
    jobs_inserted: int = 0
    jobs_updated: int = 0
    duration_seconds: float = 0.0


def run_batch(settings: Settings) -> BatchReport:
    """One full pass over new Gmail messages.

    TODO(NOTES task 4). Steps:
      1. retry pass: store.list_retryable_failed_ids(3), at most 100 per run,
         fetch those messages by id (works even if older than the window)
      2. fill the rest of the 500-message budget from a fixed
         GMAIL_LOOKBACK_DAYS window (newest first), skipping every id already in
         the ledger during pagination (retryables were handled in step 1)
      3. fetch metadata + body (memory only)
      4. cheap filter -> skipped ledger rows, no LLM
      5. extract with local Ollama, validate, retry once
      6. upsert jobs + status_history for new rows (on a jobs_link_unique
         violation: roll back to a savepoint, then apply the same fill-empty
         update to the row found by link), then mark the email processed

    Failure policy:
      - invalid LLM output after the repair retry -> mark_processed('failed'),
        which increments attempts; retried while attempts < 3
      - transient errors (Ollama/Gmail/network) -> log and write NO ledger row;
        the email is retried on a later run
    """
    raise NotImplementedError("run_batch (NOTES.md task 4)")
