"""APScheduler wiring (SPEC.md §7.3).

TODO(NOTES task 7): build a BackgroundScheduler with an IntervalTrigger from
SYNC_INTERVAL_HOURS, max_instances=1, coalesce=True, misfire_grace_time=300,
run once on start, and shut down gracefully on SIGTERM.
"""

from __future__ import annotations

import logging

from worker.config import Settings

logger = logging.getLogger(__name__)


def build_scheduler(settings: Settings) -> object:
    """TODO(NOTES task 7). Returns a configured (not started) scheduler."""
    raise NotImplementedError("build_scheduler (NOTES.md task 7)")
