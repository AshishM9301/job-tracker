"""Cheap pre-LLM filter: sender domains + keywords (SPEC.md §7.2 step 4).

Pure functions only: no network, no I/O. Unit-tested against tests/samples/.
TODO(NOTES task 4): implement is_candidate().
"""

from __future__ import annotations

from dataclasses import dataclass

# Sender domains that are always worth a look.
SENDER_DOMAINS: frozenset[str] = frozenset(
    {
        "linkedin.com",
        "naukri.com",
        "indeed.com",
        "glassdoor.com",
        "wellfound.com",
        "lever.co",
        "greenhouse.io",
        "workday.com",
        "smartrecruiters.com",
        "myworkdayjobs.com",
    }
)

# Keywords that justify sending an unknown sender to the LLM.
KEYWORDS: frozenset[str] = frozenset(
    {
        "job",
        "jobs",
        "hiring",
        "application",
        "interview",
        "opportunity",
        "vacancy",
        "role",
        "position",
        "recruiter",
        "offer",
    }
)


@dataclass(frozen=True, slots=True)
class EmailHeaders:
    """The only parts of an email the filter is allowed to inspect."""

    sender: str
    subject: str
    body: str


def is_candidate(email: EmailHeaders) -> bool:
    """Return True when the email should be sent to the LLM.

    TODO(NOTES task 4). Match on sender domain OR keyword presence; be
    conservative in the direction of false positives (the LLM confirms).
    """
    raise NotImplementedError("is_candidate (NOTES.md task 4)")
