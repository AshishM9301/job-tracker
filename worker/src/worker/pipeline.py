"""Batch pipeline (SPEC.md §7).

TODO(NOTES task 4): implement run_batch end to end. Every email is isolated:
one failure marks that email 'failed' and the batch continues.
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
      1. window = max(processed_at) - 24h, floored at now - lookback days
      2. list message ids, skip ids already in processed_emails
      3. fetch metadata + body (memory only)
      4. cheap filter -> skipped ledger rows, no LLM
      5. extract with local Ollama, validate, retry once
      6. upsert jobs + status_history for new rows, mark email processed
    """
    raise NotImplementedError("run_batch (NOTES.md task 4)")
