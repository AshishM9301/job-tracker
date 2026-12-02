"""Gmail client tests: fake service only, no credentials and no network."""

from __future__ import annotations

import base64
from collections.abc import Sequence
from datetime import UTC, datetime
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
from worker.link import normalize_link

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


def test_skip_many_counts_only_unskipped_ids(tmp_path: Path) -> None:
    calls: list[tuple[str, ...]] = []

    def skip_many(ids: Sequence[str]) -> set[str]:
        calls.append(tuple(ids))
        return {email_id for email_id in ids if email_id in {"m1", "m3"}}

    service = FakeGmailService(
        [{"messages": [{"id": "m1"}, {"id": "m2"}, {"id": "m3"}, {"id": "m4"}]}]
    )
    result = _client(service, tmp_path).list_message_ids(10, limit=2, skip_many=skip_many)
    assert result == ["m2", "m4"]
    assert calls == [("m1", "m2", "m3", "m4")]


def test_skip_many_is_called_once_per_page(tmp_path: Path) -> None:
    pages = [
        {"messages": [{"id": "m1"}, {"id": "m2"}], "nextPageToken": "page-2"},
        {"messages": [{"id": "m3"}, {"id": "m4"}]},
    ]
    calls: list[tuple[str, ...]] = []

    def skip_many(ids: Sequence[str]) -> set[str]:
        calls.append(tuple(ids))
        return {email_id for email_id in ids if email_id == "m2"}

    service = FakeGmailService(pages)
    result = _client(service, tmp_path).list_message_ids(10, skip_many=skip_many)
    assert result == ["m1", "m3", "m4"]
    assert calls == [("m1", "m2"), ("m3", "m4")]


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


def test_html_only_body_keeps_anchor_targets(tmp_path: Path) -> None:
    url = "https://www.naukri.com/job-listings-data-analyst-acme-10000001"
    markup = (
        f'<html><body><p><a href="{url}">Apply</a></p>'
        '<a href="mailto:jobs@example.com">Email</a>'
        '<a href="javascript:void(0)">JS</a>'
        '<a href="#top">Top</a>'
        '<a href="/jobs/123">Relative</a>'
        "</body></html>"
    )
    service = FakeGmailService([], {"m1": _message([], [_part("text/html", markup)])})
    body = _client(service, tmp_path).get_message("m1").body
    assert url in body and "Apply" in body
    assert "mailto:" not in body
    assert "javascript:" not in body and "#top" not in body and "/jobs/123" not in body


def test_html_links_are_deduped_and_capped(tmp_path: Path) -> None:
    duplicate = "https://x.co/dup"
    markup = f'<a href="{duplicate}">A</a>' * 2
    markup += "".join(f'<a href="https://x.co/{index}">A</a>' for index in range(205))
    markup += f'<a href="https://x.co/{"a" * 2_001}">Long</a>'
    service = FakeGmailService([], {"m1": _message([], [_part("text/html", markup)])})
    body = _client(service, tmp_path).get_message("m1").body
    assert body.count(duplicate) == 1
    assert body.count("https://x.co/") == 200
    assert "a" * 2_001 not in body


def test_stub_plain_body_gains_html_links(tmp_path: Path) -> None:
    plain_text = "View this alert in your browser."
    url = "https://www.naukri.com/job-listings-data-analyst-acme-10000001"
    markup = f'<html><body><a href="{url}">Apply</a></body></html>'
    message = _message([], [_part("text/plain", plain_text), _part("text/html", markup)])
    service = FakeGmailService([], {"m1": message})
    body = _client(service, tmp_path).get_message("m1").body
    assert plain_text in body and url in body


def test_plain_body_with_unrelated_url_gains_missing_anchor(tmp_path: Path) -> None:
    plain_text = "See https://jobs.example.test/view/42 for details."
    job_url = "https://www.naukri.com/job-listings-x-10000001"
    markup = f'<a href="{job_url}">Apply</a>'
    message = _message([], [_part("text/plain", plain_text), _part("text/html", markup)])
    service = FakeGmailService([], {"m1": message})
    body = _client(service, tmp_path).get_message("m1").body
    assert body.startswith(plain_text)
    assert body.count("https://jobs.example.test/view/42") == 1
    assert job_url in body and body.count(job_url) == 1


def test_non_anchor_hrefs_are_ignored(tmp_path: Path) -> None:
    markup = (
        '<link rel="stylesheet" href="https://cdn.example.test/style.css">'
        '<area href="https://cdn.example.test/area">'
        '<a href="https://jobs.example.test/view/1">Apply</a>'
    )
    service = FakeGmailService([], {"m1": _message([], [_part("text/html", markup)])})
    body = _client(service, tmp_path).get_message("m1").body
    assert "https://jobs.example.test/view/1" in body
    assert "cdn.example.test" not in body


def test_anchors_inside_script_and_style_are_ignored(tmp_path: Path) -> None:
    markup = (
        '<script><a href="https://cdn.example.test/script">x</a></script>'
        '<style><a href="https://cdn.example.test/style">y</a></style>'
        '<head><a href="https://cdn.example.test/head">z</a></head>'
        '<a href="https://jobs.example.test/view/1">Apply</a>'
    )
    service = FakeGmailService([], {"m1": _message([], [_part("text/html", markup)])})
    body = _client(service, tmp_path).get_message("m1").body
    assert "https://jobs.example.test/view/1" in body
    assert "cdn.example.test" not in body


def test_url_after_body_cap_does_not_suppress_links_block(tmp_path: Path) -> None:
    late_url = "https://jobs.example.test/view/999"
    plain_text = "x" * 12_000 + late_url
    job_url = "https://www.naukri.com/job-listings-x-10000001"
    markup = f'<a href="{job_url}">Apply</a>'
    message = _message([], [_part("text/plain", plain_text), _part("text/html", markup)])
    service = FakeGmailService([], {"m1": message})
    body = _client(service, tmp_path).get_message("m1").body
    assert len(body) <= 12_000
    assert job_url in body and late_url not in body


def test_body_cap_never_cuts_links_block(tmp_path: Path) -> None:
    plain_text = "x" * 12_000
    markup = '<a href="https://x.co/cap">Apply</a>'
    message = _message([], [_part("text/plain", plain_text), _part("text/html", markup)])
    service = FakeGmailService([], {"m1": message})
    body = _client(service, tmp_path).get_message("m1").body
    assert len(body) <= 12_000
    assert "Links:" in body and body.endswith("https://x.co/cap")


def test_naukri_url_from_html_normalizes(tmp_path: Path) -> None:
    markup = (
        '<a href="https://www.naukri.com/job-listings-data-analyst-acme-10000001">Apply</a>'
        '<a href="https://www.naukri.com/job-listings?jobId=778899&amp;trk=mail">View</a>'
    )
    service = FakeGmailService([], {"m1": _message([], [_part("text/html", markup)])})
    body = _client(service, tmp_path).get_message("m1").body
    urls = [word for word in body.split() if word.startswith("https://www.naukri.com/")]
    assert len(urls) == 2
    assert normalize_link(urls[0], "Data Analyst", "Acme", "Hyderabad") == (
        "https://www.naukri.com/job-listings-data-analyst-acme-10000001",
        "naukri:10000001",
    )
    assert normalize_link(urls[1], "Data Analyst", "Acme", "Hyderabad") == (
        "https://www.naukri.com/job-listings?jobId=778899",
        "naukri:778899",
    )


# --------------------------------------------------------------------------- #
# Received date (Gmail internalDate, fallback Date header)
# --------------------------------------------------------------------------- #


def _dated_message(internal: str | int | None, date_header: str | None) -> dict[str, Any]:
    headers = [{"name": "Date", "value": date_header}] if date_header is not None else []
    message = _message(headers, [_part("text/plain", "body")])
    if internal is not None:
        message["internalDate"] = internal
    return message


def test_internal_date_is_parsed_from_epoch_milliseconds(tmp_path: Path) -> None:
    expected = datetime(2026, 11, 26, 10, 0, tzinfo=UTC)
    epoch_ms = int(expected.timestamp() * 1000)
    for value in (str(epoch_ms), epoch_ms):
        service = FakeGmailService([], {"m1": _dated_message(value, "ignored header")})
        assert _client(service, tmp_path).get_message("m1").received_at == expected


def test_missing_internal_date_falls_back_to_date_header(tmp_path: Path) -> None:
    service = FakeGmailService([], {"m1": _dated_message(None, "Thu, 26 Nov 2026 10:00:00 +0000")})
    received = _client(service, tmp_path).get_message("m1").received_at
    assert received == datetime(2026, 11, 26, 10, 0, tzinfo=UTC)


def test_invalid_internal_date_falls_back_to_date_header(tmp_path: Path) -> None:
    service = FakeGmailService(
        [], {"m1": _dated_message("not-a-number", "Thu, 26 Nov 2026 10:00:00 +0000")}
    )
    received = _client(service, tmp_path).get_message("m1").received_at
    assert received == datetime(2026, 11, 26, 10, 0, tzinfo=UTC)


def test_naive_date_header_is_treated_as_utc(tmp_path: Path) -> None:
    service = FakeGmailService([], {"m1": _dated_message(None, "Thu, 26 Nov 2026 10:00:00")})
    received = _client(service, tmp_path).get_message("m1").received_at
    assert received == datetime(2026, 11, 26, 10, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    ("internal", "header"),
    [("bad", "not a date"), (None, None), (None, "not a date"), ("bad", None)],
)
def test_unparsable_dates_give_none(
    internal: str | None, header: str | None, tmp_path: Path
) -> None:
    service = FakeGmailService([], {"m1": _dated_message(internal, header)})
    assert _client(service, tmp_path).get_message("m1").received_at is None
