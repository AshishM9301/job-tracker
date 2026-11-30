"""Unit tests for the defence-in-depth logging redaction filter.

Sentinel values only: no real email address, .env value or secrets/ file is read.
"""

from __future__ import annotations

import io
import logging
import sys

import pytest
from worker.logging_setup import (
    MAX_LOG_CHARS,
    REDACTED_EMAIL,
    TRUNCATED_MARKER,
    EmailRedactionFilter,
    configure_logging,
)


def _record(message: str, *args: object) -> logging.LogRecord:
    return logging.LogRecord("worker.test", logging.INFO, __file__, 1, message, args, None)


def test_email_address_is_redacted_and_message_survives() -> None:
    record = _record("notify %s about job %s", "sentinel.person@example.test", "JOB-1")
    assert EmailRedactionFilter().filter(record) is True
    formatted = record.getMessage()

    assert "sentinel.person@example.test" not in formatted
    assert REDACTED_EMAIL in formatted
    assert "notify" in formatted and "JOB-1" in formatted


def test_long_sentinel_body_is_bounded() -> None:
    # The sentinel sits past the truncation boundary: a large free-text log
    # cannot carry it into the formatted output.
    body = ("A" * (MAX_LOG_CHARS + 200)) + "SENTINEL-BODY-DO-NOT-LOG-"
    record = _record("email %s", body)
    assert EmailRedactionFilter().filter(record) is True
    formatted = record.getMessage()

    assert "SENTINEL-BODY-DO-NOT-LOG-" not in formatted
    assert TRUNCATED_MARKER in formatted
    assert len(formatted) == MAX_LOG_CHARS + len(TRUNCATED_MARKER)
    assert formatted.startswith("email ")


def test_token_values_are_redacted() -> None:
    for message in (
        "Authorization: Bearer sentinel-token-value",
        "token=sentinel-token-value",
        "refresh_token: sentinel-token-value",
    ):
        record = _record(message)
        assert EmailRedactionFilter().filter(record) is True
        assert "sentinel-token-value" not in record.getMessage()


def test_filter_never_raises_on_malformed_args() -> None:
    record = _record("value=%s extra=%s", "only-one-value")
    assert EmailRedactionFilter().filter(record) is True
    assert "only-one-value" not in record.getMessage()


def test_configure_logging_attaches_filter_to_handler(monkeypatch: pytest.MonkeyPatch) -> None:
    stream = io.StringIO()
    monkeypatch.setattr(sys, "stderr", stream)
    root = logging.getLogger()
    saved_handlers = root.handlers[:]
    saved_level = root.level
    try:
        configure_logging("INFO")
        assert any(
            any(isinstance(item, EmailRedactionFilter) for item in handler.filters)
            for handler in root.handlers
        )
        logging.getLogger("worker.redaction.integration").info(
            "contact %s", "sentinel.integration@example.test"
        )
    finally:
        for handler in root.handlers[:]:
            root.removeHandler(handler)
        for handler in saved_handlers:
            root.addHandler(handler)
        root.setLevel(saved_level)

    output = stream.getvalue()
    assert "sentinel.integration@example.test" not in output
    assert REDACTED_EMAIL in output
    assert "contact" in output
