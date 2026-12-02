"""Pipeline tests with fake Gmail, fake store and fake extractor."""

from __future__ import annotations

import logging
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any

import pytest
from worker.config import Settings
from worker.extractor import InvalidExtractionError, TransientExtractionError
from worker.gmail_client import GmailAuthError, GmailMessageNotFoundError, GmailTransientError
from worker.models import Extraction
from worker.pipeline import BatchReport, run_batch

from tests.fakes import FakeGmailClient, FakeStore, raw_email


def _settings() -> Settings:
    return Settings(
        database_url="postgresql://user:pass@db:5432/jobtracker",
        ollama_url="http://ollama.test:11434",
        ollama_model="qwen2.5:7b",
        sync_interval_hours=3,
        gmail_credentials_file="/missing/credentials.json",
        gmail_token_file="/missing/token.json",
        gmail_lookback_days=7,
        log_level="INFO",
    )


def _extraction(
    *,
    related: bool = True,
    jobs: int = 1,
    signal: str | None = None,
    email_type: str | None = None,
) -> Extraction:
    return Extraction.model_validate(
        {
            "is_job_related": related,
            "email_type": email_type or ("job_alert" if related else "other"),
            "status_signal": signal,
            "jobs": [
                {
                    "title": f"Engineer {index}",
                    "company": "Example Corp",
                    "location": "Remote",
                    "link": f"https://jobs.example.com/view/{index}",
                    "apply_email": None,
                }
                for index in range(jobs)
            ],
        }
    )


def _run(
    ids: Sequence[str],
    messages: dict[str, Any],
    *,
    store: FakeStore | None = None,
    extract_fn: Any = None,
) -> tuple[BatchReport, FakeGmailClient, FakeStore]:
    gmail = FakeGmailClient(list(ids), messages)
    store = store or FakeStore()
    report = run_batch(
        _settings(),
        gmail=gmail,
        store=store,
        extract_fn=extract_fn or (lambda _body: _extraction()),
    )
    return report, gmail, store


def test_retry_ids_are_fetched_first() -> None:
    messages = {
        "r1": raw_email("r1", body="retry body"),
        "w1": raw_email("w1", body="window body"),
    }
    seen: list[str] = []

    def fake_extract(body: str) -> Extraction:
        seen.append(body)
        return _extraction()

    report, gmail, store = _run(["w1"], messages, store=FakeStore(["r1"]), extract_fn=fake_extract)

    assert gmail.get_calls == ["r1", "w1"]
    assert seen == ["retry body", "window body"]
    assert report.retried == 1
    assert report.fetched == 2
    assert store.transactions == 2


def test_retry_cap_is_100_and_window_budget_is_reduced() -> None:
    retry_ids = [f"r{index}" for index in range(120)]
    messages = {email_id: raw_email(email_id) for email_id in [*retry_ids, "w1"]}
    report, gmail, store = _run(
        ["w1"], messages, store=FakeStore(retry_ids), extract_fn=lambda _body: _extraction()
    )
    assert report.retried == 100
    assert report.fetched == 101
    assert gmail.get_calls == [*retry_ids[:100], "w1"]
    assert gmail.list_calls[0][1] == 400  # 500 total minus 100 retries
    assert store is not None


def test_window_limit_is_500_minus_retries() -> None:
    report, gmail, _store = _run([], {"r1": raw_email("r1")}, store=FakeStore(["r1"]))
    assert report.retried == 1
    assert gmail.list_calls[0][1] == 499


def test_no_retries_uses_full_window_budget() -> None:
    _report, gmail, _store = _run([], {})
    assert gmail.list_calls[0][1] == 500


def test_ledger_ids_are_skipped_during_pagination() -> None:
    store = FakeStore()
    store.processed["w1"] = "ok"
    messages = {"w2": raw_email("w2")}
    report, gmail, store = _run(["w1", "w2"], messages, store=store)
    assert gmail.skipped == ["w2"]
    assert len(gmail.skip_many_calls) == 1
    assert report.fetched == 1
    assert store is not None


def test_filter_skip_never_calls_extractor() -> None:
    called: list[str] = []

    def fake_extract(body: str) -> Extraction:
        called.append(body)
        return _extraction()

    messages = {
        "m1": raw_email(
            "m1", sender="Someone <user@random.example.org>", subject="Hi", body="Nothing here"
        )
    }
    report, _gmail, store = _run(["m1"], messages, extract_fn=fake_extract)
    assert called == []
    assert store.mark_calls == [("m1", "skipped", None)]
    assert report.skipped_by_filter == 1


def test_llm_skip_marks_skipped() -> None:
    report, _gmail, store = _run(
        ["m1"], {"m1": raw_email("m1")}, extract_fn=lambda _b: _extraction(related=False)
    )
    assert store.mark_calls == [("m1", "skipped", None)]
    assert report.skipped_by_llm == 1
    assert store.upserts == []


def test_invalid_extraction_marks_failed_with_content_free_error() -> None:
    def invalid(_body: str) -> Extraction:
        raise InvalidExtractionError("jobs: Field required")

    report, _gmail, store = _run(["m1"], {"m1": raw_email("m1")}, extract_fn=invalid)
    assert report.llm_failed == 1
    assert len(store.mark_calls) == 1
    email_id, status, error = store.mark_calls[0]
    assert (email_id, status) == ("m1", "failed")
    assert error is not None and error.startswith("InvalidExtractionError: jobs: Field required")
    assert "retry body" not in (error or "")


def test_transient_extraction_writes_no_ledger_row() -> None:
    def transient(_body: str) -> Extraction:
        raise TransientExtractionError("Ollama transport error: ReadTimeout")

    report, _gmail, store = _run(["m1"], {"m1": raw_email("m1")}, extract_fn=transient)
    assert store.mark_calls == []
    assert store.transactions == 0
    assert report.fetched == 1


@pytest.mark.parametrize(
    "failure",
    [GmailMessageNotFoundError("gone"), GmailTransientError("HTTP 429")],
)
def test_gmail_fetch_failures_write_no_ledger_row(failure: Exception) -> None:
    report, gmail, store = _run(["m1"], {"m1": failure})
    assert store.mark_calls == []
    assert gmail.get_calls == ["m1"]
    assert report.fetched == 1


def test_gmail_auth_error_propagates() -> None:
    with pytest.raises(GmailAuthError):
        _run(["m1"], {"m1": GmailAuthError("token expired")})


def test_report_counts_inserts_and_updates() -> None:
    store = FakeStore()
    from worker.db import UpsertResult

    store.results = [
        UpsertResult("job-1", inserted=True),
        UpsertResult("job-2", inserted=False),
    ]
    report, _gmail, _store = _run(
        ["m1"], {"m1": raw_email("m1")}, store=store, extract_fn=lambda _b: _extraction(jobs=2)
    )
    assert (report.jobs_inserted, report.jobs_updated) == (1, 1)
    assert report.fetched == 1
    assert store.mark_calls == [("m1", "ok", None)]


def test_resolver_found_nothing_still_marks_ok() -> None:
    extraction = _extraction().model_copy(deep=True)
    for job in extraction.jobs:
        job.link = None

    report, _gmail, store = _run(
        ["m1"],
        {"m1": raw_email("m1", body="Alert without usable posting URLs")},
        extract_fn=lambda _body: extraction,
    )

    assert store.mark_calls == [("m1", "ok", None)]
    assert report.jobs_inserted == 1
    assert store.upserts[0][1].jobs[0].link is None


def test_injected_objects_are_not_closed() -> None:
    _report, gmail, store = _run(["m1"], {"m1": raw_email("m1")})
    assert gmail.closed is False
    assert store.closed is False


def test_logs_never_include_email_content(
    caplog: pytest.LogCaptureFixture,
) -> None:
    sentinel_subject = "SENTINEL-SUBJECT-DO-NOT-LOG"
    sentinel_body = "SENTINEL-BODY-DO-NOT-LOG"
    sentinel_sender = "SENTINEL <sender@random.example.org>"
    with caplog.at_level(logging.DEBUG):
        _run(
            ["m1", "m2"],
            {
                "m1": raw_email(
                    "m1", sender=sentinel_sender, subject=sentinel_subject, body=sentinel_body
                ),
                "m2": raw_email(
                    "m2", sender=sentinel_sender, subject=sentinel_subject, body=sentinel_body
                ),
            },
        )
    for sentinel in (sentinel_subject, sentinel_body, sentinel_sender, "sender@random.example.org"):
        assert sentinel not in caplog.text


def test_default_extractor_uses_one_client_and_one_check(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    checks: list[int] = []
    clients: list[Any] = []
    closes: list[int] = []
    seen_clients: list[Any] = []

    class FakeOllama:
        def __init__(self, settings: Settings) -> None:
            clients.append(self)

        def check(self) -> None:
            checks.append(1)

        def close(self) -> None:
            closes.append(1)

    def fake_extract(body: str, *, client: Any = None, settings: Any = None) -> Extraction:
        seen_clients.append(client)
        return _extraction()

    monkeypatch.setattr("worker.pipeline.OllamaClient", FakeOllama)
    monkeypatch.setattr("worker.pipeline.extract", fake_extract)
    gmail = FakeGmailClient(["a", "b"], {name: raw_email(name) for name in ("a", "b")})
    report = run_batch(_settings(), gmail=gmail, store=FakeStore())
    assert report.fetched == 2
    assert len(clients) == 1
    assert checks == [1]
    assert closes == [1]
    assert seen_clients == [clients[0], clients[0]]


def test_status_email_uses_apply_email_status() -> None:
    extraction = _extraction(email_type="application_update", signal="applied")
    _report, _gmail, store = _run(
        ["m1"], {"m1": raw_email("m1")}, extract_fn=lambda _body: extraction
    )
    assert len(store.status_calls) == 1
    email_id, used_extraction, source = store.status_calls[0]
    assert (email_id, source) == ("m1", "linkedin")
    assert used_extraction is extraction
    assert store.upserts == []
    assert store.mark_calls == [("m1", "ok", None)]


def test_inconsistent_signal_falls_back_to_upsert_jobs() -> None:
    extraction = _extraction(email_type="job_alert", signal="applied")
    _report, _gmail, store = _run(
        ["m1"], {"m1": raw_email("m1")}, extract_fn=lambda _body: extraction
    )
    assert store.status_calls == []
    assert len(store.upserts) == 1
    assert store.mark_calls == [("m1", "ok", None)]


def test_received_date_is_recorded_for_skipped_failed_and_ok() -> None:
    received = datetime(2026, 11, 26, 10, 0, tzinfo=UTC)
    messages = {
        "filter": raw_email(
            "filter",
            sender="Someone <user@random.example.org>",
            subject="Hi",
            body="Nothing here",
            received_at=received,
        ),
        "invalid": raw_email("invalid", body="invalid body", received_at=received),
        "ok": raw_email("ok", body="ok body", received_at=received),
    }

    def extract_fn(body: str) -> Extraction:
        if body == "invalid body":
            raise InvalidExtractionError("jobs: Field required")
        return _extraction()

    _report, _gmail, store = _run(["filter", "invalid", "ok"], messages, extract_fn=extract_fn)
    assert store.received == {"filter": received, "invalid": received, "ok": received}
