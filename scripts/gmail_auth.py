#!/usr/bin/env python3
"""One-time Gmail OAuth helper. RUN THIS ON THE HOST, NOT IN DOCKER.

It opens a browser, asks for the read-only Gmail scope, and writes the refresh
token to secrets/token.json. The worker mounts both files read-only.

Scope (exactly one):
    https://www.googleapis.com/auth/gmail.readonly

TODO(NOTES task 4): implement with google_auth_oauthlib.flow.InstalledAppFlow.
Do not add gmail.compose here; the drafts phase uses a separate script and token.
"""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"

DEFAULT_CREDENTIALS = Path("secrets/credentials.json")
DEFAULT_TOKEN = Path("secrets/token.json")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Authorize read-only Gmail access (host only)")
    parser.add_argument("--credentials", type=Path, default=DEFAULT_CREDENTIALS)
    parser.add_argument("--token", type=Path, default=DEFAULT_TOKEN)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    print(
        "gmail_auth.py is a stub and does not authorize anything yet.\n"
        f"  credentials: {args.credentials}\n"
        f"  token:       {args.token}\n"
        f"  scope:       {GMAIL_READONLY_SCOPE}\n"
        "Implement it in NOTES.md task 4 (see SPEC.md §8).",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
