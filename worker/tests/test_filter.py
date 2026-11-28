"""Fixture integrity + cheap-filter tests (SPEC.md §7.2 step 4)."""

from __future__ import annotations

import pytest
from worker.filter import EmailHeaders, is_candidate, sender_domain, source_for_sender

from tests.helpers import REQUIRED_INPUT_KEYS, load_json, sample_paths


def test_every_sample_has_required_keys() -> None:
    paths = sample_paths()
    assert len(paths) == 8, f"expected 8 sample emails, found {len(paths)}"

    for path in paths:
        data = load_json(path)
        missing = REQUIRED_INPUT_KEYS - data.keys()
        assert not missing, f"{path.name} is missing {sorted(missing)}"
        assert isinstance(data["body"], str) and data["body"].strip(), f"{path.name} has empty body"


def test_samples_use_only_example_domains() -> None:
    for path in sample_paths():
        data = load_json(path)
        sender = str(data["from"])
        assert "example.com" in sender or "example.com" in str(
            data["to"]
        ), f"{path.name} must use fake example.com addresses"


def test_filter_classifies_samples() -> None:
    """Newsletters and personal mail are rejected; the rest are candidates."""
    rejected = {"newsletter_not_job_related", "personal_email"}
    for path in sample_paths():
        data = load_json(path)
        email = EmailHeaders(str(data["from"]), str(data["subject"]), str(data["body"]))
        assert is_candidate(email) is (path.stem not in rejected), path.name


def test_source_mapping_for_samples() -> None:
    expected = {
        "linkedin_job_alert": "linkedin",
        "job_alert_prompt_injection": "linkedin",
        "naukri_job_alert": "naukri",
        "interview_invite": "other",
        "rejection": "other",
        "recruiter_message": "recruiter",
        "newsletter_not_job_related": "other",
        "personal_email": "other",
    }
    for path in sample_paths():
        data = load_json(path)
        assert source_for_sender(str(data["from"])) == expected[path.stem], path.name


@pytest.mark.parametrize(
    ("sender", "expected"),
    [
        ("Jobs <alerts@jobs.linkedin.com>", "linkedin"),
        ("Person <user@gmail.com>", "gmail"),
        ("Person <user@googlemail.com>", "gmail"),
        ("A <a@jobs.example.com>", "recruiter"),
        ("A <a@lever.co>", "recruiter"),
        ("A <a@myworkdayjobs.com>", "recruiter"),
        ("A <a@unknown.example.com>", "other"),
        ("not an address", "other"),
    ],
)
def test_source_for_sender(sender: str, expected: str) -> None:
    assert source_for_sender(sender) == expected


def test_subdomain_and_keyword_matching() -> None:
    assert is_candidate(EmailHeaders("Alerts <a@jobs.linkedin.com>", "Hello", "")) is True
    assert is_candidate(EmailHeaders("Someone <a@random.example.org>", "Hello", "We are Hiring!"))
    assert is_candidate(EmailHeaders("Someone <a@random.example.org>", "A job opening", ""))


def test_notlinkedin_com_is_not_a_linkedin_domain() -> None:
    assert sender_domain("Jobs <a@notlinkedin.com>") == "notlinkedin.com"
    email = EmailHeaders("Jobs <a@notlinkedin.com>", "Hello there", "Nothing to see")
    assert is_candidate(email) is False
    assert source_for_sender("Jobs <a@notlinkedin.com>") == "other"


def test_keywords_need_word_boundaries() -> None:
    email = EmailHeaders("A <a@random.example.org>", "Rebooting the laptop", "")
    assert is_candidate(email) is False
