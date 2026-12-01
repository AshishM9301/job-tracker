"""Pure link normalization and dedupe tests (SPEC.md §5.1)."""

from __future__ import annotations

from hashlib import sha256

import pytest
from worker.link import normalize_link


@pytest.mark.parametrize(
    ("url", "expected_link", "expected_key"),
    [
        (
            "https://www.linkedin.com/jobs/view/1000000001",
            "https://www.linkedin.com/jobs/view/1000000001",
            "linkedin:1000000001",
        ),
        (
            "https://linkedin.com/jobs/view/42?utm_source=alert&trk=card#top",
            "https://www.linkedin.com/jobs/view/42",
            "linkedin:42",
        ),
        (
            "https://www.indeed.com/viewjob?jk=abc123&utm_source=email&from=alert",
            "https://www.indeed.com/viewjob?jk=abc123",
            "indeed:abc123",
        ),
        (
            "https://www.naukri.com/job-listings-data-analyst-acme-10000001?utm_source=alert",
            "https://www.naukri.com/job-listings-data-analyst-acme-10000001",
            "naukri:10000001",
        ),
        (
            "https://www.naukri.com/job-listings?jobId=778899&trk=mail",
            "https://www.naukri.com/job-listings?jobId=778899",
            "naukri:778899",
        ),
    ],
)
def test_source_specific_links(url: str, expected_link: str, expected_key: str) -> None:
    assert normalize_link(url, "Engineer", "Acme", "Remote") == (expected_link, expected_key)


def test_linkedin_tracking_variants_collapse_to_one_key() -> None:
    first = normalize_link(
        "https://www.linkedin.com/jobs/view/77?utm_source=a&ref=b", "E", "C", None
    )
    second = normalize_link("https://linkedin.com/jobs/view/77#section", "E", "C", None)
    assert first == second


def test_generic_url_cleanup_and_sorted_query() -> None:
    url = "HTTPS://Example.COM:443/path?utm_source=mail&z=2&ref=1&a=1&TRK=x#frag"
    assert normalize_link(url, "E", "C", None) == (
        "https://example.com/path?a=1&z=2",
        "link:https://example.com/path?a=1&z=2",
    )


def test_non_default_port_is_kept() -> None:
    assert normalize_link("http://Example.com:8080/jobs", "E", "C", None) == (
        "http://example.com:8080/jobs",
        "link:http://example.com:8080/jobs",
    )


@pytest.mark.parametrize(
    "url",
    ["", "not a url", "/relative/path", "mailto:jobs@example.com", "ftp://example.com/job"],
)
def test_unusable_urls_fall_back_to_text_hash(url: str) -> None:
    link, key = normalize_link(url, "Engineer", "Acme Corp", "Remote")
    assert link is None
    assert key.startswith("text:")


@pytest.mark.parametrize(
    "url",
    [
        "https://user:pass@example.com/view/1",
        "https://127.0.0.1/view/1",
        "https://bit.ly/abc123",
    ],
)
def test_unsafe_urls_fall_back_to_text_hash(url: str) -> None:
    link, key = normalize_link(url, "Engineer", "Acme Corp", "Remote")
    assert link is None
    assert key.startswith("text:")


def test_text_hash_is_stable_for_case_and_whitespace_variants() -> None:
    baseline = normalize_link(None, "Engineer", "Acme Corp", "Remote")[1]
    assert normalize_link("garbage", "  engineer  ", " acme corp ", " remote ")[1] == baseline
    assert normalize_link(None, "Engineer", "Acme Corp", None)[1] != baseline


def test_text_hash_uses_company_title_location_order() -> None:
    expected = "text:" + sha256(b"acme corp|engineer|remote").hexdigest()
    assert normalize_link(None, "Engineer", "Acme Corp", "Remote")[1] == expected
