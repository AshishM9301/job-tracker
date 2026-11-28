"""Worker entry points.

  python -m worker.run --once   single batch, then exit
  python -m worker              scheduler mode (container default)
"""

from __future__ import annotations

import logging

from worker.config import Settings

logger = logging.getLogger(__name__)


def run_once(settings: Settings) -> int:
    """Run exactly one batch and return a process exit code.

    TODO(NOTES task 4): replace this stub with pipeline.run_batch(settings).
    """
    logger.warning(
        "run_once() is a stub: pipeline not implemented yet (NOTES.md task 4); "
        "model=%s interval=%sh",
        settings.ollama_model,
        settings.sync_interval_hours,
    )
    return 0


def run_scheduler(settings: Settings) -> int:
    """Run the scheduled loop until SIGTERM.

    TODO(NOTES task 7): replace this stub with scheduler.build_scheduler(settings).
    """
    logger.warning(
        "run_scheduler() is a stub: scheduling not implemented yet (NOTES.md task 7)"
    )
    return 0


if __name__ == "__main__":
    from worker.cli import main

    raise SystemExit(main())
