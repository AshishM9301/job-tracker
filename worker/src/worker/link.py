"""Pure link normalization and dedupe keys (SPEC.md §5.1).

One function produces both the normalized URL stored in ``jobs.link`` and the
deterministic ``dedupe_key``. The raw tracking URL is never stored.
"""

from __future__ import annotations

import re
from hashlib import sha256
from urllib.parse import SplitResult, parse_qsl, urlencode, urlsplit, urlunsplit

from worker.url_safety import is_safe_http_url

_TRACKING_NAMES = frozenset({"ref", "refid", "trk", "trackingid", "sessionid", "src", "campaign"})
_LINKEDIN_VIEW_RE = re.compile(r"/jobs/view/(\d+)\b", re.IGNORECASE)
_NAUKRI_PATH_RE = re.compile(r"job-listings-.*?-(\d+)$", re.IGNORECASE)


def _split(raw: str) -> SplitResult | None:
    """Parse an http(s) URL with a host; return ``None`` for anything else."""
    try:
        parts = urlsplit(raw.strip())
        host = parts.hostname
        port = parts.port
    except ValueError:
        return None
    scheme = parts.scheme.lower()
    if scheme not in {"http", "https"} or not host:
        return None
    default_port = 80 if scheme == "http" else 443
    netloc = host.lower()
    if port is not None and port != default_port:
        netloc = f"{netloc}:{port}"
    return parts._replace(scheme=scheme, netloc=netloc, fragment="")


def _host_matches(host: str, domain: str) -> bool:
    host = host.lower()
    return host == domain or host.endswith(f".{domain}")


def _param_name(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.casefold())


def _clean_query(query: str) -> str:
    pairs = []
    for name, value in parse_qsl(query, keep_blank_values=True):
        lowered = name.casefold()
        if lowered.startswith("utm_") or lowered in _TRACKING_NAMES:
            continue
        pairs.append((name, value))
    return urlencode(sorted(pairs, key=lambda pair: pair[0].casefold()))


def _text_key(title: str, company: str, location: str | None) -> str:
    payload = "|".join(part.strip().casefold() for part in (company, title, location or ""))
    return f"text:{sha256(payload.encode('utf-8')).hexdigest()}"


def normalize_link(
    link: str | None, title: str, company: str, location: str | None
) -> tuple[str | None, str]:
    """Return ``(normalized_link, dedupe_key)`` for one extracted job.

    An unusable URL yields ``(None, text:<sha256>)``; the hash is built from the
    trimmed, casefolded company, title and location in that order.
    """
    parts = _split(link) if link else None
    if parts is None or not is_safe_http_url(link):
        return None, _text_key(title, company, location)

    host = parts.hostname or ""
    path = parts.path
    query = parts.query

    if _host_matches(host, "linkedin.com"):
        match = _LINKEDIN_VIEW_RE.search(path)
        if match:
            job_id = match[1]
            return (
                f"https://www.linkedin.com/jobs/view/{job_id}",
                f"linkedin:{job_id}",
            )

    if _host_matches(host, "indeed.com"):
        jk = next(
            (
                value
                for name, value in parse_qsl(query, keep_blank_values=True)
                if _param_name(name) == "jk" and value
            ),
            None,
        )
        if jk:
            return (
                f"https://www.indeed.com/viewjob?{urlencode({'jk': jk})}",
                f"indeed:{jk}",
            )

    if _host_matches(host, "naukri.com"):
        segment = path.rstrip("/").rsplit("/", 1)[-1]
        match = _NAUKRI_PATH_RE.search(segment)
        job_id = match[1] if match else None
        if not job_id:
            job_id = next(
                (
                    value
                    for name, value in parse_qsl(query, keep_blank_values=True)
                    if _param_name(name) == "jobid" and value
                ),
                None,
            )
        if job_id:
            cleaned = urlunsplit((parts.scheme, parts.netloc, path, _clean_query(query), ""))
            return cleaned, f"naukri:{job_id}"

    cleaned = urlunsplit((parts.scheme, parts.netloc, path, _clean_query(query), ""))
    return cleaned, f"link:{cleaned}"
