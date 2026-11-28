"""Gmail read-only client (SPEC.md §7.2, §8).

Scope is exactly https://www.googleapis.com/auth/gmail.readonly.
TODO(NOTES task 4): implement message listing, metadata fetch and text/plain
body extraction. Bodies stay in memory and are never logged or persisted.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

logger = logging.getLogger(__name__)

GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
MAX_MESSAGES_PER_RUN = 500
PAGE_SIZE = 100


@dataclass(frozen=True, slots=True)
class RawEmail:
    """In-memory representation of one message. Never written to Postgres."""

    email_id: str
    sender: str
    subject: str
    date_header: str
    body: str


class GmailClient:
    def __init__(self, credentials_file: str, token_file: str) -> None:
        self._credentials_file = credentials_file
        self._token_file = token_file

    def list_message_ids(self, after_epoch: int, limit: int = MAX_MESSAGES_PER_RUN) -> list[str]:
        """TODO(NOTES task 4). Paginated users.messages.list, newest first."""
        raise NotImplementedError("GmailClient.list_message_ids (NOTES.md task 4)")

    def get_message(self, email_id: str) -> RawEmail:
        """TODO(NOTES task 4). Metadata headers + text/plain body."""
        raise NotImplementedError("GmailClient.get_message (NOTES.md task 4)")
