#!/usr/bin/env python3
"""One-time Gmail compose-scope OAuth helper. RUN THIS ON THE HOST, NOT IN DOCKER.

Opt-in companion to scripts/gmail_auth.py. It asks for exactly gmail.compose and
writes a separate token file so the read-only token used by the worker is never
touched. The token contents are never printed.
"""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from contextlib import suppress
from pathlib import Path

SCOPE = "https://www.googleapis.com/auth/gmail.compose"

DEFAULT_CREDENTIALS = Path("secrets/credentials.json")
DEFAULT_TOKEN = Path("secrets/token.compose.json")
READONLY_TOKEN = Path("secrets/token.json")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Authorize Gmail draft creation (host only)")
    parser.add_argument("--credentials", type=Path, default=DEFAULT_CREDENTIALS)
    parser.add_argument("--token", type=Path, default=DEFAULT_TOKEN)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    if args.token.resolve() == READONLY_TOKEN.resolve():
        print("refusing to overwrite the read-only token file", file=sys.stderr)
        return 1

    if not args.credentials.is_file():
        print(
            f"credentials file not found: {args.credentials}. "
            "Download the OAuth client (Desktop app) from Google Cloud and place it there.",
            file=sys.stderr,
        )
        return 1

    try:
        from google_auth_oauthlib.flow import InstalledAppFlow
    except ImportError as exc:
        print(f"OAuth dependency unavailable: {type(exc).__name__}", file=sys.stderr)
        return 1

    try:
        flow = InstalledAppFlow.from_client_secrets_file(str(args.credentials), scopes=[SCOPE])
        creds = flow.run_local_server(port=0, access_type="offline", prompt="consent")
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"OAuth authorization failed: {type(exc).__name__}", file=sys.stderr)
        return 1

    token_path = args.token
    try:
        token_path.parent.mkdir(parents=True, exist_ok=True)
        token_path.write_text(creds.to_json(), encoding="utf-8")
    except OSError as exc:
        print(f"could not write token file: {type(exc).__name__}", file=sys.stderr)
        return 1
    # Best effort: Windows hosts and some filesystems ignore chmod.
    with suppress(OSError):
        token_path.chmod(0o600)

    print(f"authorized with scope {SCOPE}; token written to {token_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
