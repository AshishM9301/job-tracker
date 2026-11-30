"""APScheduler wiring (SPEC.md §7.3)."""

from __future__ import annotations

import logging
import signal
import threading
from collections.abc import Callable
from typing import Any

import psycopg
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger

from worker.config import Settings
from worker.gmail_client import GmailError
from worker.ollama_client import OllamaUnavailableError
from worker.pipeline import run_batch

logger = logging.getLogger(__name__)

BATCH_JOB_ID = "gmail-sync"
RUN_LEVEL_ERRORS = (OllamaUnavailableError, GmailError, psycopg.OperationalError)
BatchFn = Callable[[Settings], Any]

_batch_lock = threading.Lock()


def _run_scheduled(settings: Settings, batch_fn: BatchFn) -> None:
    """One scheduled run. The non-blocking lock prevents overlap."""
    if not _batch_lock.acquire(blocking=False):
        logger.warning("scheduled batch skipped: previous batch still running")
        return
    try:
        batch_fn(settings)
    except RUN_LEVEL_ERRORS as exc:
        # Class name only: never log the exception text or email content.
        logger.error("scheduled batch aborted: %s", type(exc).__name__)
    except Exception as exc:
        # Defence in depth: an unexpected exception must not reach APScheduler's
        # default handler, which logs the traceback and exception text.
        logger.error("scheduled batch aborted unexpectedly: %s", type(exc).__name__)
    finally:
        _batch_lock.release()


def build_scheduler(
    settings: Settings,
    *,
    batch_fn: BatchFn = run_batch,
    trigger: IntervalTrigger | None = None,
) -> BackgroundScheduler:
    """Return a configured, not started scheduler with exactly one job."""
    scheduler = BackgroundScheduler()
    scheduler.add_job(
        _run_scheduled,
        trigger=trigger or IntervalTrigger(hours=settings.sync_interval_hours),
        args=(settings, batch_fn),
        id=BATCH_JOB_ID,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
        replace_existing=True,
    )
    return scheduler


def _make_stop_handler(stop_event: threading.Event):
    def handle(signum: int, frame: Any) -> None:
        logger.info("shutdown requested: signal %s", signum)
        stop_event.set()

    return handle


def serve(
    settings: Settings,
    *,
    batch_fn: BatchFn = run_batch,
    scheduler: BackgroundScheduler | None = None,
    stop_event: threading.Event | None = None,
    install_signal_handler: bool = True,
    poll_seconds: float = 0.5,
) -> int:
    """Run once at startup, then on the interval, until SIGTERM."""
    stop = stop_event if stop_event is not None else threading.Event()
    previous = None
    if install_signal_handler:
        previous = signal.signal(signal.SIGTERM, _make_stop_handler(stop))

    sched = scheduler if scheduler is not None else build_scheduler(settings, batch_fn=batch_fn)

    try:
        try:
            batch_fn(settings)  # run once at startup, before the first interval
        except RUN_LEVEL_ERRORS as exc:
            logger.error("startup batch aborted: %s", type(exc).__name__)
            return 1
        except Exception as exc:
            # Same class-name-only boundary as scheduled runs: no traceback.
            logger.error("startup batch aborted unexpectedly: %s", type(exc).__name__)
            return 1

        if not stop.is_set():
            sched.start()
            while not stop.wait(poll_seconds):
                pass
    finally:
        if sched.running:
            sched.shutdown(wait=True)
        if install_signal_handler:
            signal.signal(signal.SIGTERM, previous)

    return 0
