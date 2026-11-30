"""Command-line dispatch shared by `python -m worker` and `python -m worker.run`."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence

from worker.config import Settings
from worker.logging_setup import configure_logging
from worker.run import run_once, run_queue, run_scheduler


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="worker", description="Job Tracker email worker")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument(
        "--once",
        action="store_true",
        help="run a single batch and exit (default: run on a schedule)",
    )
    modes.add_argument(
        "--queue",
        action="store_true",
        help="consume manual sync requests from Redis (queue profile)",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    try:
        settings = Settings.from_env()
    except RuntimeError as exc:
        print(f"configuration error: {exc}", file=sys.stderr)
        return 2

    configure_logging(settings.log_level)

    try:
        if args.queue:
            return run_queue(settings)
        if args.once:
            return run_once(settings)
        return run_scheduler(settings)
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
