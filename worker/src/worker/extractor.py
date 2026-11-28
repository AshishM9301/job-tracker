"""LLM extraction + strict validation (SPEC.md §6).

TODO(NOTES task 3):
  - build the system prompt from SPEC.md §6.2 (extraction rules),
  - send the email body (capped at 12 000 chars) with format=schema,
  - parse and validate with worker.models.Extraction,
  - retry exactly once with a repair prompt on invalid output,
  - raise ExtractionFailed after the second failure (caller marks the email).
"""

from __future__ import annotations

import logging

from worker.models import Extraction

logger = logging.getLogger(__name__)

MAX_BODY_CHARS = 12_000


class ExtractionFailed(RuntimeError):
    """Raised when the model output is invalid after one retry."""


def extract_email(body: str) -> Extraction:
    """Extract jobs from a single email body.

    TODO(NOTES task 3). Must never log the body. On invalid output, retry once
    and then raise ExtractionFailed with a truncated, content-free reason.
    """
    raise NotImplementedError("extract_email (NOTES.md task 3)")
