"""Deterministic URL policy tests: no network, no DNS, no fetching."""

from __future__ import annotations

import pytest
from worker.url_safety import is_safe_http_url, safe_links


@pytest.mark.parametrize(
    "url",
    [
        "http://example.test/job",
        "https://www.example.test/jobs/42?q=1",
        "HTTPS://EXAMPLE.TEST/Job",
        "https://example.test:8080/jobs",
    ],
)
def test_allowed_urls(url: str) -> None:
    assert is_safe_http_url(url) is True


@pytest.mark.parametrize(
    "url",
    [
        None,
        "",
        "  ",
        "example.test/job",
        "/relative/path",
        "ftp://example.test/job",
        "mailto:jobs@example.test",
        "javascript:void(0)",
        "https:///job",
    ],
)
def test_unusable_urls(url: str | None) -> None:
    assert is_safe_http_url(url) is False


@pytest.mark.parametrize(
    "url",
    [
        "https://user:pass@example.test/job",
        "https://user@example.test/job",
    ],
)
def test_userinfo_is_rejected(url: str) -> None:
    assert is_safe_http_url(url) is False


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/job",
        "https://10.1.2.3/job",
        "http://[::1]/job",
        "http://[2001:db8::1]/job",
    ],
)
def test_ip_literals_are_rejected(url: str) -> None:
    assert is_safe_http_url(url) is False


@pytest.mark.parametrize(
    "url",
    [
        "http://2130706433/",
        "http://127.1/",
        "http://0x7f000001/",
        "http://0177.0.0.1/",
        "http://0x7f.0.0.1/",
    ],
)
def test_legacy_numeric_hosts_are_rejected(url: str) -> None:
    assert is_safe_http_url(url) is False


@pytest.mark.parametrize(
    "url",
    [
        "https://123.com/",
        "https://1.2.3.4.example.com/jobs",
        "https://www.naukri.com/job-listings-data-analyst-acme-10000001",
    ],
)
def test_numeric_looking_real_domains_are_allowed(url: str) -> None:
    assert is_safe_http_url(url) is True


@pytest.mark.parametrize(
    "url",
    [
        "http://localhost/job",
        "http://db.localhost/job",
        "https://portal.local/job",
        "https://api.internal/job",
    ],
)
def test_local_hosts_are_rejected(url: str) -> None:
    assert is_safe_http_url(url) is False


@pytest.mark.parametrize(
    "host",
    [
        "bit.ly",
        "t.co",
        "tinyurl.com",
        "goo.gl",
        "ow.ly",
        "buff.ly",
        "is.gd",
        "shorturl.at",
        "tiny.cc",
        "rb.gy",
        "cutt.ly",
        "rebrand.ly",
        "lnk.to",
        "l.facebook.com",
        "l.instagram.com",
    ],
)
def test_shorteners_are_rejected(host: str) -> None:
    assert is_safe_http_url(f"https://{host}/abc") is False


@pytest.mark.parametrize(
    "url",
    [
        "https://google.com/url?q=https%3A%2F%2Fexample.test",
        "https://www.google.com/url?sa=t",
    ],
)
def test_google_redirect_is_rejected(url: str) -> None:
    assert is_safe_http_url(url) is False


def test_overlong_url_is_rejected_and_boundary_is_allowed() -> None:
    base = "https://example.test/" + "a" * (2_000 - len("https://example.test/"))
    assert len(base) == 2_000
    assert is_safe_http_url(base) is True
    assert is_safe_http_url(base + "a") is False


def test_safe_links_dedupes_limits_and_strips_trailing_punctuation() -> None:
    text = (
        "See https://jobs.example.test/view/1, https://jobs.example.test/view/1 and "
        "(https://jobs.example.test/view/2). Also https://bit.ly/abc and "
        "https://jobs.example.test/view/3]"
    )
    assert safe_links(text) == [
        "https://jobs.example.test/view/1",
        "https://jobs.example.test/view/2",
        "https://jobs.example.test/view/3",
    ]
    assert safe_links(text, limit=2) == [
        "https://jobs.example.test/view/1",
        "https://jobs.example.test/view/2",
    ]
    assert safe_links(text, limit=0) == []
