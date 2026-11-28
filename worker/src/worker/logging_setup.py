"""Logging setup.

Hard rule: email bodies, subjects, snippets and addresses are never logged.
Only message IDs, counts, durations and error classes may appear.

TODO(NOTES task 8): add a logging filter that redacts anything resembling an
email address or long free text as a defence in depth.
"""

from __future__ import annotations

import logging
import time


def configure_logging(level: str = "INFO") -> None:
    formatter = logging.Formatter(
        fmt="%(asctime)s %(levelname)-8s %(name)s :: %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%SZ",
    )
    formatter.converter = time.gmtime

    handler = logging.StreamHandler()
    handler.setFormatter(formatter)

    logging.basicConfig(level=level, handlers=[handler], force=True)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("googleapiclient").setLevel(logging.WARNING)
