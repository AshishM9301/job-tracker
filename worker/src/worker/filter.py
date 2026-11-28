"""Cheap pre-LLM filter: sender domains + keywords (SPEC.md §7.2 step 4).

Pure functions only: no network, no I/O. Unit-tested against tests/samples/.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from email.utils import parseaddr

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

_DOMAIN_SOURCES: dict[str, str] = {
    "linkedin.com": "linkedin",
    "naukri.com": "naukri",
    "indeed.com": "indeed",
    "glassdoor.com": "glassdoor",
    "wellfound.com": "wellfound",
    "lever.co": "recruiter",
    "greenhouse.io": "recruiter",
    "workday.com": "recruiter",
    "myworkdayjobs.com": "recruiter",
    "smartrecruiters.com": "recruiter",
    "gmail.com": "gmail",
    "googlemail.com": "gmail",
}

_RECRUITER_LABELS = ("recruit", "talent", "career", "jobs")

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
_KEYWORD_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(word) for word in sorted(KEYWORDS)) + r")\b",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class EmailHeaders:
    """The only parts of an email the filter is allowed to inspect."""

    sender: str
    subject: str
    body: str


def sender_domain(sender: str) -> str:
    """Lowercase host from ``Display Name <user@host>``; ``""`` when absent."""
    _name, address = parseaddr(sender or "")
    if "@" not in address:
        return ""
    return address.rsplit("@", 1)[1].strip().lower().rstrip(".")


def _domain_matches(domain: str, known: str) -> bool:
    return bool(domain) and (domain == known or domain.endswith(f".{known}"))


def source_for_sender(sender: str) -> str:
    """Derive the job source from the sender domain, never from the LLM."""
    domain = sender_domain(sender)
    if domain:
        for known, source in _DOMAIN_SOURCES.items():
            if _domain_matches(domain, known):
                return source
        if any(fragment in label for label in domain.split(".") for fragment in _RECRUITER_LABELS):
            return "recruiter"
    return "other"


def is_candidate(email: EmailHeaders) -> bool:
    """True when the email should be sent to the LLM.

    Known sender domains and keyword matches are OR-ed. False positives are
    cheap (the LLM confirms); false negatives are not acceptable.
    """
    domain = sender_domain(email.sender)
    if any(_domain_matches(domain, known) for known in SENDER_DOMAINS):
        return True
    return _KEYWORD_RE.search(f"{email.subject}\n{email.body}") is not None
