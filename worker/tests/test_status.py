"""Pure status-policy tests: no network, no database, no I/O."""

from __future__ import annotations

import pytest
from worker.status import (
    can_apply_status,
    effective_status_signal,
    normalize_company,
    normalize_title,
)

EMAIL_TYPES = (
    "job_alert",
    "recruiter_message",
    "interview_invite",
    "application_update",
    "rejection",
    "other",
)
SIGNALS = ("applied", "screening", "interview", "offer", "rejected")

# (email_type, signal) -> honoured signal. Explicit so a change to the policy
# has to be a conscious edit of this test.
EXPECTED_SIGNALS: dict[tuple[str, str | None], str | None] = {
    ("job_alert", None): None,
    ("job_alert", "applied"): None,
    ("job_alert", "screening"): None,
    ("job_alert", "interview"): None,
    ("job_alert", "offer"): None,
    ("job_alert", "rejected"): None,
    ("recruiter_message", None): None,
    ("recruiter_message", "applied"): None,
    ("recruiter_message", "screening"): None,
    ("recruiter_message", "interview"): None,
    ("recruiter_message", "offer"): None,
    ("recruiter_message", "rejected"): None,
    ("interview_invite", None): None,
    ("interview_invite", "applied"): None,
    ("interview_invite", "screening"): None,
    ("interview_invite", "interview"): "interview",
    ("interview_invite", "offer"): None,
    ("interview_invite", "rejected"): None,
    ("application_update", None): None,
    ("application_update", "applied"): "applied",
    ("application_update", "screening"): "screening",
    ("application_update", "interview"): None,
    ("application_update", "offer"): "offer",
    ("application_update", "rejected"): None,
    ("rejection", None): None,
    ("rejection", "applied"): None,
    ("rejection", "screening"): None,
    ("rejection", "interview"): None,
    ("rejection", "offer"): None,
    ("rejection", "rejected"): "rejected",
    ("other", None): None,
    ("other", "applied"): None,
    ("other", "screening"): None,
    ("other", "interview"): None,
    ("other", "offer"): None,
    ("other", "rejected"): None,
}

CURRENTS = ("new", "saved", "applied", "screening", "interview", "offer", "rejected")

# signal -> current -> may advance. Forward-only; a same-state write is a no-op.
EXPECTED_TRANSITIONS: dict[str, dict[str, bool]] = {
    "applied": {
        "new": True,
        "saved": True,
        "applied": False,
        "screening": False,
        "interview": False,
        "offer": False,
        "rejected": False,
    },
    "screening": {
        "new": True,
        "saved": True,
        "applied": True,
        "screening": False,
        "interview": False,
        "offer": False,
        "rejected": False,
    },
    "interview": {
        "new": True,
        "saved": True,
        "applied": True,
        "screening": True,
        "interview": False,
        "offer": False,
        "rejected": False,
    },
    "offer": {
        "new": True,
        "saved": True,
        "applied": True,
        "screening": True,
        "interview": True,
        "offer": False,
        "rejected": False,
    },
    "rejected": {
        "new": True,
        "saved": True,
        "applied": True,
        "screening": True,
        "interview": True,
        "offer": True,
        "rejected": False,
    },
}


@pytest.mark.parametrize("email_type", EMAIL_TYPES)
@pytest.mark.parametrize("signal", [None, *SIGNALS])
def test_effective_status_signal_matrix(email_type: str, signal: str | None) -> None:
    assert effective_status_signal(email_type, signal) == EXPECTED_SIGNALS[(email_type, signal)]


def test_recruiter_outreach_is_never_an_offer() -> None:
    assert effective_status_signal("recruiter_message", "offer") is None
    assert effective_status_signal("job_alert", "applied") is None


def test_unknown_email_type_or_signal_is_ignored() -> None:
    assert effective_status_signal("unknown", "offer") is None
    assert effective_status_signal("application_update", "unknown") is None


@pytest.mark.parametrize("signal", SIGNALS)
@pytest.mark.parametrize("current", CURRENTS)
def test_can_apply_status_matrix(signal: str, current: str) -> None:
    assert can_apply_status(current, signal) is EXPECTED_TRANSITIONS[signal][current]


@pytest.mark.parametrize("signal", SIGNALS)
def test_same_status_is_a_no_op(signal: str) -> None:
    assert can_apply_status(signal, signal) is False


@pytest.mark.parametrize("signal", ("applied", "screening", "interview", "offer"))
def test_rejected_is_terminal_for_automatic_changes(signal: str) -> None:
    assert can_apply_status("rejected", signal) is False


@pytest.mark.parametrize("current", ("interview", "offer"))
def test_applied_never_downgrades_a_later_state(current: str) -> None:
    assert can_apply_status(current, "applied") is False


def test_unknown_signal_is_never_applied() -> None:
    assert can_apply_status("new", "unknown") is False


@pytest.mark.parametrize(
    ("left", "right"),
    [
        ("Acme, Inc.", "Acme"),
        ("ACME   inc.", "acme"),
        ("Wafer Technologies Pvt Ltd", "Wafer Technologies"),
        ("Wafer Technologies Private Limited", "Wafer Technologies"),
        ("Acme LLC", "Acme"),
        ("Acme, Corp.", "Acme Corporation"),
    ],
)
def test_normalize_company_matches_equivalent_names(left: str, right: str) -> None:
    assert normalize_company(left) == normalize_company(right)


def test_normalize_company_keeps_name_words() -> None:
    assert normalize_company("Acme Technologies") != normalize_company("Acme")
    assert normalize_company("Acme Solutions Ltd") == "acme solutions"
    assert normalize_company("Wafer Technologies Pvt Ltd") == "wafer technologies"


@pytest.mark.parametrize("value", ["Inc.", "Ltd", "LLC", "Pvt Ltd", "Corporation"])
def test_normalize_company_keeps_value_when_a_suffix_strip_would_empty_it(value: str) -> None:
    assert normalize_company(value) == value.casefold().replace(".", "").strip()


@pytest.mark.parametrize(
    ("left", "right"),
    [
        ("C++ Engineer", "c++  engineer"),
        ("C# Developer", "C# Developer"),
        ("Backend Engineer!", "backend engineer"),
        ("Backend   Engineer", "BACKEND ENGINEER"),
    ],
)
def test_normalize_title(left: str, right: str) -> None:
    assert normalize_title(left) == normalize_title(right)


def test_normalize_title_keeps_plus_and_hash() -> None:
    assert normalize_title("C++") == "c++"
    assert normalize_title("C#") == "c#"
    assert normalize_title("C++") != normalize_title("C")
