"""Queue consumer for manual sync requests (NOTES task 9).

One request means one ``run_batch`` call. Run-level and unexpected failures get
at most three attempts with bounded backoff; only exception class names are
logged. Per-email retries stay inside the existing pipeline.
"""

from __future__ import annotations

import logging
import signal
import threading
from collections.abc import Callable, Sequence
from typing import Any

from worker.config import Settings
from worker.pipeline import BatchReport, run_batch
from worker.queue import QueueUnavailableError, SyncQueue
from worker.scheduler import RUN_LEVEL_ERRORS

logger = logging.getLogger(__name__)

MAX_ATTEMPTS = 3
MAX_BACKOFF_SECONDS = 30.0
BatchFn = Callable[[Settings], BatchReport]


def _make_stop_handler(stop_event: threading.Event):
    def handle(signum: int, frame: Any) -> None:
        logger.info("shutdown requested: signal %s", signum)
        stop_event.set()

    return handle


def _backoff(stop_event: threading.Event, seconds: float) -> None:
    stop_event.wait(min(seconds, MAX_BACKOFF_SECONDS))


def serve_queue(
    settings: Settings,
    *,
    queue: SyncQueue | Any | None = None,
    batch_fn: BatchFn = run_batch,
    stop_event: threading.Event | None = None,
    install_signal_handler: bool = True,
    backoff_seconds: Sequence[float] = (5.0, 30.0),
) -> int:
    """Consume queued requests until the stop event is set; return 0 on a clean stop."""
    stop = stop_event if stop_event is not None else threading.Event()
    sync_queue = queue if queue is not None else SyncQueue(settings.redis_url)
    previous = None
    if install_signal_handler:
        previous = signal.signal(signal.SIGTERM, _make_stop_handler(stop))

    outage_index = 0
    try:
        while not stop.is_set():
            try:
                request = sync_queue.take(timeout=1)
                if request is None:
                    outage_index = 0
                    continue

                outage_index = 0
                try:
                    sync_queue.mark_running(request.request_id)
                except QueueUnavailableError as exc:
                    # The request was already popped: put it back before backing off.
                    logger.error("sync queue unavailable: %s", type(exc).__name__)
                    try:
                        sync_queue.requeue(request)
                    except QueueUnavailableError as requeue_exc:
                        logger.error("sync queue unavailable: %s", type(requeue_exc).__name__)
                    _backoff(stop, backoff_seconds[outage_index])
                    outage_index = min(outage_index + 1, len(backoff_seconds) - 1)
                    continue

                error_class = "UnknownError"
                for attempt in range(MAX_ATTEMPTS):
                    try:
                        report = batch_fn(settings)
                    except RUN_LEVEL_ERRORS as exc:
                        error_class = type(exc).__name__
                        logger.error("manual batch aborted: %s", error_class)
                    except Exception as exc:
                        error_class = type(exc).__name__
                        logger.error("manual batch aborted unexpectedly: %s", error_class)
                    else:
                        sync_queue.mark_done(report)
                        break

                    if attempt + 1 < MAX_ATTEMPTS:
                        _backoff(stop, backoff_seconds[attempt])
                        if stop.is_set():
                            # Leave an honest failed state instead of a stuck `running`.
                            try:
                                sync_queue.mark_failed("ShutdownInterrupted")
                            except QueueUnavailableError as exc:
                                logger.error("sync queue unavailable: %s", type(exc).__name__)
                            break
                else:
                    sync_queue.mark_failed(error_class)
            except QueueUnavailableError as exc:
                # Class name only: never log a URL, payload or server message.
                logger.error("sync queue unavailable: %s", type(exc).__name__)
                _backoff(stop, backoff_seconds[outage_index])
                outage_index = min(outage_index + 1, len(backoff_seconds) - 1)
    finally:
        sync_queue.close()
        if install_signal_handler:
            signal.signal(signal.SIGTERM, previous)

    return 0
