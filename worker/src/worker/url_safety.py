"""Deterministic URL policy for links found in email (SPEC.md §5.1).

String-only rules: this module never resolves, fetches, or contacts a URL. It
does not decode punycode or perform DNS lookups.
"""

from __future__ import annotations

import ipaddress
import re
import socket
from urllib.parse import urlsplit

MAX_URL_CHARS = 2_000

_SHORTENERS = frozenset(
    {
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
    }
)
_LOCAL_SUFFIXES = (".localhost", ".local", ".internal")
_TRAILING_PUNCTUATION = ").,;:!?]}'\""
_URL_RE = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)
_NUMERIC_HOST_RE = re.compile(r"^(0x[0-9a-f]+|[0-9]+)(\.[0-9]+)*$", re.IGNORECASE)


def is_safe_http_url(url: str | None) -> bool:
    """True only for a plain http(s) URL that passes the local string policy."""
    if not url or len(url) > MAX_URL_CHARS:
        return False
    try:
        parts = urlsplit(url.strip())
        host = parts.hostname
        _ = parts.port  # rejects malformed ports without ever connecting
    except ValueError:
        return False
    if parts.scheme.casefold() not in {"http", "https"} or not host:
        return False
    if "@" in parts.netloc or parts.username is not None or parts.password is not None:
        return False
    host = host.casefold().rstrip(".")
    if not host or host == "localhost" or host.endswith(_LOCAL_SUFFIXES):
        return False
    if host in _SHORTENERS:
        return False
    if host in {"google.com", "www.google.com"} and parts.path.casefold() == "/url":
        return False
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        return False
    # inet_aton parses legacy numeric IPv4 spellings; it is used for string
    # parsing only and never resolves a name or opens a socket.
    try:
        socket.inet_aton(host)
    except OSError:
        pass
    else:
        return False
    return not _NUMERIC_HOST_RE.fullmatch(host)


def safe_links(text: str, *, limit: int = 60) -> list[str]:
    """Extract vetted, deduplicated http(s) URLs from text, in encounter order."""
    if limit <= 0:
        return []
    result: list[str] = []
    seen: set[str] = set()
    for match in _URL_RE.finditer(text):
        candidate = match.group(0).rstrip(_TRAILING_PUNCTUATION)
        if not is_safe_http_url(candidate) or candidate in seen:
            continue
        seen.add(candidate)
        result.append(candidate)
        if len(result) == limit:
            break
    return result
