"""Logging setup.

Hard rule: email bodies, subjects, snippets and addresses are never logged.
Only message IDs, counts, durations and error classes may appear.

An ``EmailRedactionFilter`` is attached to the stream handler as defence in
depth: even an accidental free-text log is scrubbed before it is emitted.
"""

from __future__ import annotations

import logging
import re
import time

MAX_LOG_CHARS = 500
REDACTED_EMAIL = "[redacted-email]"
REDACTED_TOKEN = "[redacted-token]"
TRUNCATED_MARKER = "...[truncated]"

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
_BEARER_RE = re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=\-]+")
_TOKEN_KV_RE = re.compile(
    r"(?i)\b(?:authorization|access[_-]?token|refresh[_-]?token|api[_-]?key|token)"
    r"\s*[:=]\s*[^\s,;]+"
)


class EmailRedactionFilter(logging.Filter):
    """Scrub addresses, token values and oversized free text from every record."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:
            # Never raise from a logging filter and never emit the raw value.
            record.msg = "[log message suppressed]"
            record.args = ()
            return True

        redacted = _BEARER_RE.sub(REDACTED_TOKEN, message)
        redacted = _TOKEN_KV_RE.sub(REDACTED_TOKEN, redacted)
        redacted = _EMAIL_RE.sub(REDACTED_EMAIL, redacted)
        if len(redacted) > MAX_LOG_CHARS:
            redacted = redacted[:MAX_LOG_CHARS] + TRUNCATED_MARKER

        record.msg = redacted
        record.args = ()
        return True


def configure_logging(level: str = "INFO") -> None:
    formatter = logging.Formatter(
        fmt="%(asctime)s %(levelname)-8s %(name)s :: %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%SZ",
    )
    formatter.converter = time.gmtime

    handler = logging.StreamHandler()
    handler.setFormatter(formatter)
    handler.addFilter(EmailRedactionFilter())

    logging.basicConfig(level=level, handlers=[handler], force=True)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("googleapiclient").setLevel(logging.WARNING)
