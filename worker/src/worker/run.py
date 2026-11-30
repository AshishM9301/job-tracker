"""Worker entry points.

python -m worker.run --once   single batch, then exit
python -m worker              scheduler mode (container default)
python -m worker --queue      manual sync queue consumer (queue profile)
"""

from __future__ import annotations

import logging

import psycopg

from worker import consumer, scheduler
from worker.config import Settings
from worker.gmail_client import GmailError
from worker.ollama_client import OllamaUnavailableError
from worker.pipeline import run_batch

logger = logging.getLogger(__name__)


def run_once(settings: Settings) -> int:
    """Run exactly one batch and return a process exit code.

    Per-email failures still produce exit 0; only run-level failures do not.
    """
    try:
        run_batch(settings)
    except (OllamaUnavailableError, GmailError, psycopg.OperationalError) as exc:
        logger.error("run aborted: %s", type(exc).__name__)
        return 1
    return 0


def run_scheduler(settings: Settings) -> int:
    """Run one batch at startup, then one per SYNC_INTERVAL_HOURS until SIGTERM."""
    return scheduler.serve(settings)


def run_queue(settings: Settings) -> int:
    """Consume manual sync requests until SIGTERM."""
    return consumer.serve_queue(settings)


if __name__ == "__main__":
    from worker.cli import main

    raise SystemExit(main())
