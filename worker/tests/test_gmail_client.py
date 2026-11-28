"""Gmail client tests: fake service only, no credentials and no network."""

from __future__ import annotations

import base64
from pathlib import Path
from typing import Any

import httplib2
import pytest
from googleapiclient.errors import HttpError
from worker.gmail_client import (
    GmailAuthError,
    GmailClient,
    GmailMessageNotFoundError,
    GmailTransientError,
)

from tests.fakes import FakeGmailService


def _b64(text: str) -> str:
    return base64.urlsafe_b64encode(text.encode("utf-8")).decode("ascii")


def _part(mime: str, text: str, filename: str = "") -> dict[str, Any]:
    return {
        "mimeType": mime,
        "filename": filename,
        "body": {"data": _b64(text)},
    }


def _message(headers: list[dict[str, str]], parts: list[dict[str, Any]]) -> dict[str, Any]:
    return {"payload": {"headers": headers, "mimeType": "multipart/mixed", "parts": parts}}


def _http_error(status: int) -> HttpError:
    return HttpError(httplib2.Response({"status": status}), b'{"error":{"message":"fake"}}')


def _client(service: FakeGmailService, tmp_path: Path) -> GmailClient:
    # Injected service: these paths deliberately do not exist.
    return GmailClient(
        str(tmp_path / "missing-credentials"),
        str(tmp_path / "missing-token"),
        service=service,
    )


def test_injected_service_never_reads_token_files(tmp_path: Path) -> None:
    service = FakeGmailService([{"messages": [{"id": "m1"}]}])
    client = _client(service, tmp_path)
    assert client.list_message_ids(100) == ["m1"]
    assert service.list_calls[0]["q"] == "after:100"


def test_two_page_pagination_is_newest_first(tmp_path: Path) -> None:
    pages = [
        {"messages": [{"id": "m1"}, {"id": "m2"}], "nextPageToken": "page-2"},
        {"messages": [{"id": "m3"}, {"id": "m4"}]},
    ]
    service = FakeGmailService(pages)
    assert _client(service, tmp_path).list_message_ids(42) == ["m1", "m2", "m3", "m4"]
    assert [call["pageToken"] for call in service.list_calls] == [None, "page-2"]
    assert all(call["maxResults"] == 100 for call in service.list_calls)


def test_skip_callback_counts_only_unskipped_ids(tmp_path: Path) -> None:
    service = FakeGmailService(
        [{"messages": [{"id": "m1"}, {"id": "m2"}, {"id": "m3"}, {"id": "m4"}]}]
    )
    result = _client(service, tmp_path).list_message_ids(
        10, limit=2, skip=lambda email_id: email_id in {"m1", "m3"}
    )
    assert result == ["m2", "m4"]


def test_limit_stops_without_fetching_another_page(tmp_path: Path) -> None:
    pages = [
        {"messages": [{"id": "m1"}, {"id": "m2"}], "nextPageToken": "page-2"},
        {"messages": [{"id": "m3"}]},
    ]
    service = FakeGmailService(pages)
    assert _client(service, tmp_path).list_message_ids(10, limit=2) == ["m1", "m2"]
    assert len(service.list_calls) == 1


def test_missing_messages_key_and_empty_page(tmp_path: Path) -> None:
    service = FakeGmailService([{}, {"messages": []}])
    assert _client(service, tmp_path).list_message_ids(10) == []


def test_multipart_alternative_prefers_plain(tmp_path: Path) -> None:
    message = _message(
        [{"name": "From", "value": "Recruiter <r@example.com>"}],
        [_part("text/html", "<p>HTML version</p>"), _part("text/plain", "Plain version")],
    )
    service = FakeGmailService([], {"m1": message})
    raw = _client(service, tmp_path).get_message("m1")
    assert raw.body == "Plain version"
    assert raw.sender == "Recruiter <r@example.com>"


def test_nested_parts_and_attachments_are_walked(tmp_path: Path) -> None:
    message = _message(
        [{"name": "Subject", "value": "Your application"}],
        [
            {
                "mimeType": "multipart/mixed",
                "parts": [
                    _part("application/pdf", "binary", filename="cv.pdf"),
                    {
                        "mimeType": "multipart/alternative",
                        "parts": [_part("text/plain", "Nested plain text")],
                    },
                ],
            }
        ],
    )
    service = FakeGmailService([], {"m1": message})
    assert _client(service, tmp_path).get_message("m1").body == "Nested plain text"


def test_html_only_body_is_stripped(tmp_path: Path) -> None:
    message = _message(
        [], [_part("text/html", "<html><body><p>Hello &amp; welcome</p></body></html>")]
    )
    service = FakeGmailService([], {"m1": message})
    assert _client(service, tmp_path).get_message("m1").body == "Hello & welcome"


def test_missing_body_is_empty(tmp_path: Path) -> None:
    service = FakeGmailService([], {"m1": {"payload": {"headers": []}}})
    raw = _client(service, tmp_path).get_message("m1")
    assert raw.body == ""
    assert raw.sender == "" and raw.subject == "" and raw.date_header == ""


def test_headers_are_case_insensitive(tmp_path: Path) -> None:
    message = _message(
        [
            {"name": "fRoM", "value": "Sender <s@example.com>"},
            {"name": "SuBjEcT", "value": "Subject here"},
            {"name": "dAtE", "value": "Thu, 26 Nov 2026 10:00:00 +0000"},
        ],
        [],
    )
    service = FakeGmailService([], {"m1": message})
    raw = _client(service, tmp_path).get_message("m1")
    assert raw.sender == "Sender <s@example.com>"
    assert raw.subject == "Subject here"
    assert raw.date_header == "Thu, 26 Nov 2026 10:00:00 +0000"
    assert service.get_calls[0]["format"] == "full"


@pytest.mark.parametrize(
    ("status", "expected"),
    [
        (401, GmailAuthError),
        (404, GmailMessageNotFoundError),
        (410, GmailMessageNotFoundError),
        (429, GmailTransientError),
        (500, GmailTransientError),
        (503, GmailTransientError),
    ],
)
def test_http_error_mapping(status: int, expected: type[Exception], tmp_path: Path) -> None:
    error = _http_error(status)
    service = FakeGmailService([], {"m1": error})
    client = _client(service, tmp_path)
    with pytest.raises(expected):
        client.get_message("m1")


def test_unknown_gmail_failure_is_transient(tmp_path: Path) -> None:
    service = FakeGmailService([], {"m1": OSError("connection reset")})
    with pytest.raises(GmailTransientError):
        _client(service, tmp_path).get_message("m1")


def test_close_only_touches_a_service_created_here(tmp_path: Path) -> None:
    injected = FakeGmailService([])
    _client(injected, tmp_path).close()
    assert injected.closed is False
