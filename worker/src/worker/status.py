"""Pure status-signal policy helpers (SPEC.md §5.2, §6.2).

No I/O and no database access. Status signals are suggestions from the LLM;
only a consistent pair with a forward-only transition is applied by the worker.
"""

from __future__ import annotations

import re

# Which current statuses a signal may advance from. Forward-only: a later
# state is never downgraded and `rejected` is terminal for automatic changes.
ALLOWED: dict[str, frozenset[str]] = {
    "applied": frozenset({"new", "saved"}),
    "screening": frozenset({"new", "saved", "applied"}),
    "interview": frozenset({"new", "saved", "applied", "screening"}),
    "offer": frozenset({"new", "saved", "applied", "screening", "interview"}),
    "rejected": frozenset({"new", "saved", "applied", "screening", "interview", "offer"}),
}

# A signal is honoured only for these (email_type, signal) pairs. Recruiter
# outreach is never an offer; an alert or an unrelated mail carries no signal.
_CONSISTENT: dict[str, frozenset[str]] = {
    "application_update": frozenset({"applied", "screening", "offer"}),
    "interview_invite": frozenset({"interview"}),
    "rejection": frozenset({"rejected"}),
}

_PUNCT_RE = re.compile(r"[^\w\s]+", re.UNICODE)
_TITLE_KEEP = frozenset("+#")

# Longest first: "pvt ltd" must be removed before "ltd", and "corporation"
# before "corp". Only trailing legal suffixes are stripped.
_LEGAL_SUFFIXES = (
    "private limited",
    "pvt ltd",
    "corporation",
    "limited",
    "ltd",
    "llc",
    "inc",
    "corp",
)


def effective_status_signal(email_type: str, signal: str | None) -> str | None:
    """Return the signal only for a consistent email type/signal pair."""
    allowed = _CONSISTENT.get(email_type)
    if allowed is None or signal not in allowed:
        return None
    return signal


def can_apply_status(current: str, signal: str) -> bool:
    """True only for a real, forward transition. Same-state/no-op is False."""
    if current == signal:
        return False
    return current in ALLOWED.get(signal, frozenset())


def normalize_company(value: str) -> str:
    """Casefold, collapse whitespace, drop punctuation, strip legal suffixes.

    Used for matching only, never for storage. Words such as "technologies"
    or "solutions" are part of the name and are deliberately kept.
    """
    folded = value.casefold()
    cleaned = " ".join(_PUNCT_RE.sub(" ", folded).split())
    for suffix in _LEGAL_SUFFIXES:
        if cleaned == suffix or cleaned.endswith(f" {suffix}"):
            stripped = cleaned[: -(len(suffix) + 1)].strip() if cleaned != suffix else ""
            if stripped:
                return stripped
            break
    return cleaned


def normalize_title(value: str) -> str:
    """Casefold and drop punctuation except ``+`` and ``#`` (C++/C#)."""
    folded = value.casefold()
    kept = "".join(
        char if char.isalnum() or char.isspace() or char in _TITLE_KEEP else " " for char in folded
    )
    return " ".join(kept.split())
