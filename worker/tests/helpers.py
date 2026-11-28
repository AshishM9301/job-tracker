"""Helpers for loading the fake email fixtures (see samples/README.md)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

SAMPLES_DIR = Path(__file__).parent / "samples"
EXPECTED_SUFFIX = ".expected.json"

REQUIRED_INPUT_KEYS = frozenset(
    {"id", "thread_id", "from", "to", "subject", "date", "snippet", "body"}
)


def sample_paths() -> list[Path]:
    """All input fixtures, sorted, excluding *.expected.json."""
    return sorted(
        path for path in SAMPLES_DIR.glob("*.json") if not path.name.endswith(EXPECTED_SUFFIX)
    )


def expected_path(sample: Path) -> Path:
    return sample.with_name(f"{sample.stem}{EXPECTED_SUFFIX}")


def load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))
