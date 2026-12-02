"""Gmail read-only client (SPEC.md §7.2, §8).

Scope is exactly https://www.googleapis.com/auth/gmail.readonly.
Bodies stay in memory and are never logged or persisted.
"""

from __future__ import annotations

import base64
import binascii
import html
import logging
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

from worker.url_safety import is_safe_http_url, safe_links

logger = logging.getLogger(__name__)

GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
MAX_MESSAGES_PER_RUN = 500
PAGE_SIZE = 100
MAX_HREFS = 200
MAX_URL_CHARS = 2_000
MAX_BODY_CHARS = 12_000  # mirrors extractor.MAX_BODY_CHARS


class GmailError(RuntimeError):
    """Base class: auth is run-level, the others leave the email unprocessed."""


class GmailAuthError(GmailError):
    """Missing/invalid/expired Gmail credentials (run-level abort)."""


class GmailMessageNotFoundError(GmailError):
    """Gmail 404/410: the message no longer exists; no ledger row."""


class GmailTransientError(GmailError):
    """Gmail API/network failure; no ledger row, retried on a later run."""


@dataclass(frozen=True, slots=True)
class RawEmail:
    """In-memory representation of one message. Never written to Postgres."""

    email_id: str
    sender: str
    subject: str
    date_header: str
    body: str
    received_at: datetime | None = None


class _HTMLText(HTMLParser):
    """Collect visible text from an HTML body using the stdlib only."""

    _SKIPPED = frozenset({"script", "style", "head"})

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.chunks: list[str] = []
        self.links: list[str] = []
        self._seen_links: set[str] = set()
        self._depth = 0

    def _add_link(self, attrs: list[tuple[str, str | None]]) -> None:
        if self._depth:
            return
        for name, value in attrs:
            if str(name).casefold() != "href" or not value:
                continue
            url = value.strip()
            scheme = url.casefold()
            if not (scheme.startswith("http://") or scheme.startswith("https://")):
                break
            host = scheme.split("://", 1)[1].split("/", 1)[0].split("?", 1)[0].split("#", 1)[0]
            if (
                not host
                or len(url) > MAX_URL_CHARS
                or not is_safe_http_url(url)
                or url in self._seen_links
            ):
                break
            self._seen_links.add(url)
            if len(self.links) < MAX_HREFS:
                self.links.append(url)
            break

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        name = tag.casefold()
        if name in self._SKIPPED:
            self._depth += 1
        elif name == "a":
            self._add_link(attrs)

    def handle_endtag(self, tag: str) -> None:
        if tag.casefold() in self._SKIPPED and self._depth:
            self._depth -= 1

    def handle_data(self, data: str) -> None:
        if not self._depth:
            self.chunks.append(data)


def _decode_body(data: str) -> str:
    padded = data + "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(padded).decode("utf-8", errors="replace")


def _html_text_and_links(markup: str) -> tuple[str, list[str]]:
    parser = _HTMLText()
    try:
        parser.feed(markup)
        parser.close()
    except (ValueError, AssertionError):
        return "", []
    text = html.unescape(" ".join("".join(parser.chunks).split()))
    return text, parser.links


def _strip_html(markup: str) -> str:
    return _html_text_and_links(markup)[0]


def _collect_html(parts: list[str]) -> tuple[str, list[str]]:
    """Visible text of the first part, plus deduped links from every part."""
    text = ""
    links: list[str] = []
    seen: set[str] = set()
    for index, piece in enumerate(parts):
        piece_text, piece_links = _html_text_and_links(piece)
        if index == 0:
            text = piece_text
        for link in piece_links:
            if link in seen:
                continue
            seen.add(link)
            if len(links) < MAX_HREFS:
                links.append(link)
    return text, links


def _with_links(body: str, links: list[str]) -> str:
    """Append a Links block, reserving its space inside the body cap."""
    header = "\n\nLinks:\n"
    room = MAX_BODY_CHARS - len(header)
    lines: list[str] = []
    used = 0
    for link in links:
        addition = len(link) + (1 if lines else 0)
        if used + addition > room:
            break
        lines.append(link)
        used += addition
    if not lines:
        return body[:MAX_BODY_CHARS]
    block = header + "\n".join(lines)
    return body[: MAX_BODY_CHARS - len(block)] + block


def _walk_parts(part: dict[str, Any], plain: list[str], markup: list[str]) -> None:
    """Prefer text/plain; remember HTML as a fallback. Skip attachments."""
    mime = str(part.get("mimeType", "")).casefold()
    body = part.get("body")
    data = body.get("data") if isinstance(body, dict) else None
    if data and not part.get("filename") and mime in {"text/plain", "text/html"}:
        try:
            decoded = _decode_body(str(data))
        except (ValueError, binascii.Error):
            decoded = ""
        if decoded:
            (plain if mime == "text/plain" else markup).append(decoded)
    for child in part.get("parts") or []:
        if isinstance(child, dict):
            _walk_parts(child, plain, markup)


def _translate_error(exc: Exception) -> GmailError:
    """Map Gmail/HTTP failures to the three content-free exception classes."""
    if isinstance(exc, GmailError):
        return exc
    response = getattr(exc, "resp", None)
    status = getattr(response, "status", None)
    name = type(exc).__name__
    if status == 401:
        return GmailAuthError(f"Gmail authorization failed (HTTP 401, {name})")
    if status in (404, 410):
        return GmailMessageNotFoundError(f"Gmail message unavailable (HTTP {status}, {name})")
    if status == 429 or (isinstance(status, int) and 500 <= status < 600):
        return GmailTransientError(f"Gmail HTTP {status} ({name})")
    # Connection resets, socket errors and other API quirks are all transient.
    return GmailTransientError(f"Gmail transport failure ({name})")


def _received_at(payload: dict[str, Any], headers: dict[str, str]) -> datetime | None:
    """Arrival time: Gmail's internalDate (epoch ms), else the Date header.

    The raw header text is never logged or returned; only the parsed datetime
    leaves this function. A naive Date header is treated as UTC.
    """
    internal = payload.get("internalDate")
    if internal is not None:
        try:
            return datetime.fromtimestamp(int(internal) / 1000, tz=UTC)
        except (TypeError, ValueError, OverflowError, OSError):
            pass
    header = headers.get("date")
    if not header:
        return None
    try:
        parsed = parsedate_to_datetime(header)
    except (TypeError, ValueError, IndexError, OverflowError):
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed


class GmailClient:
    def __init__(
        self,
        credentials_file: str,
        token_file: str,
        *,
        service: Any | None = None,
    ) -> None:
        self._credentials_file = credentials_file
        self._token_file = token_file
        self._service = service
        self._owns_service = service is None

    def _build_service(self) -> Any:
        path = Path(self._token_file)
        try:
            path.read_text(encoding="utf-8")
        except OSError as exc:
            raise GmailAuthError(
                f"Gmail token file is not readable ({type(exc).__name__}); "
                "re-run scripts/gmail_auth.py on the host."
            ) from exc
        try:
            from google.auth.exceptions import RefreshError
            from google.auth.transport.requests import Request
            from google.oauth2.credentials import Credentials
            from googleapiclient.discovery import build
        except ImportError as exc:
            raise GmailAuthError(f"Gmail dependencies unavailable ({type(exc).__name__})") from exc

        try:
            creds = Credentials.from_authorized_user_file(str(path), scopes=[GMAIL_READONLY_SCOPE])
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise GmailAuthError(
                f"Gmail token is invalid ({type(exc).__name__}); "
                "re-run scripts/gmail_auth.py on the host."
            ) from exc
        if creds.expired and creds.refresh_token:
            try:
                creds.refresh(Request())
            except RefreshError as exc:
                raise GmailAuthError(
                    "Gmail token refresh failed; re-run scripts/gmail_auth.py on the host."
                ) from exc
        if not creds.valid:
            raise GmailAuthError(
                "Gmail token is not valid; re-run scripts/gmail_auth.py on the host."
            )
        # The credential file is passed for completeness; only the token is
        # consumed here. Neither file's contents are ever logged.
        return build("gmail", "v1", credentials=creds, cache_discovery=False)

    def _get_service(self) -> Any:
        if self._service is None:
            self._service = self._build_service()
        return self._service

    def _call(self, make_request: Callable[[Any], Any]) -> Any:
        try:
            return make_request(self._get_service()).execute()
        except GmailError:
            raise
        except Exception as exc:  # Gmail/httplib2/socket quirks are transient.
            raise _translate_error(exc) from exc

    def list_message_ids(
        self,
        after_epoch: int,
        limit: int = MAX_MESSAGES_PER_RUN,
        *,
        skip_many: Callable[[Sequence[str]], set[str]] | None = None,
    ) -> list[str]:
        """Newest-first ids in ``after:<epoch>``, filtering one page at a time.

        Each page is handed to ``skip_many`` once, so the ledger is queried with
        a single ``ANY`` round trip per page instead of one call per message.
        The limit counts only unprocessed ids, as before.
        """
        if limit <= 0:
            return []
        ids: list[str] = []
        seen: set[str] = set()
        page_token: str | None = None
        while len(ids) < limit:
            max_results = min(PAGE_SIZE, limit - len(ids))
            token = page_token

            def request(service: Any, *, token: str | None = token, size: int = max_results) -> Any:
                return (
                    service.users()
                    .messages()
                    .list(
                        userId="me",
                        q=f"after:{after_epoch}",
                        maxResults=size,
                        pageToken=token,
                    )
                )

            payload = self._call(request)
            page_ids: list[str] = []
            for item in payload.get("messages") or []:
                email_id = item.get("id") if isinstance(item, dict) else None
                if not email_id or email_id in seen:
                    continue
                seen.add(email_id)
                page_ids.append(email_id)
            skipped: set[str] = set()
            if page_ids and skip_many is not None:
                skipped = set(skip_many(tuple(page_ids)))
            for email_id in page_ids:
                if email_id in skipped:
                    continue
                ids.append(email_id)
                if len(ids) == limit:
                    break
            page_token = payload.get("nextPageToken")
            if not page_token:
                break
        return ids

    def get_message(self, email_id: str) -> RawEmail:
        """Fetch one full message and extract headers plus a text body."""
        payload = self._call(
            lambda service: service.users().messages().get(userId="me", id=email_id, format="full")
        )
        message = payload.get("payload") if isinstance(payload, dict) else None
        message = message if isinstance(message, dict) else {}
        headers: dict[str, str] = {}
        for header in message.get("headers") or []:
            if not isinstance(header, dict):
                continue
            name = str(header.get("name", "")).casefold()
            if name in {"from", "subject", "date"} and name not in headers:
                headers[name] = str(header.get("value", ""))

        plain: list[str] = []
        markup: list[str] = []
        _walk_parts(message, plain, markup)
        html_text, links = _collect_html(markup)
        body = (plain[0] if plain else html_text)[:MAX_BODY_CHARS]
        if links:
            present = {link.casefold() for link in safe_links(body, limit=MAX_HREFS)}
            missing = [link for link in links if link.casefold() not in present]
            if missing:
                body = _with_links(body, missing)
        return RawEmail(
            email_id=email_id,
            sender=headers.get("from", ""),
            subject=headers.get("subject", ""),
            date_header=headers.get("date", ""),
            body=body,
            received_at=_received_at(payload, headers),
        )

    def close(self) -> None:
        if self._owns_service and self._service is not None:
            closer = getattr(self._service, "close", None)
            if callable(closer):
                closer()

    def __enter__(self) -> GmailClient:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()
