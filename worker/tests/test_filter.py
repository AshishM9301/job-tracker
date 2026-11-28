"""Fixture integrity + cheap-filter tests.

The filter implementation lands in NOTES.md task 4; until then the behaviour
test is skipped but the fixture contract is enforced.
"""

from __future__ import annotations

import pytest

from tests.helpers import REQUIRED_INPUT_KEYS, load_json, sample_paths


def test_every_sample_has_required_keys() -> None:
    paths = sample_paths()
    assert len(paths) == 8, f"expected 8 sample emails, found {len(paths)}"

    for path in paths:
        data = load_json(path)
        missing = REQUIRED_INPUT_KEYS - data.keys()
        assert not missing, f"{path.name} is missing {sorted(missing)}"
        assert isinstance(data["body"], str) and data["body"].strip(), f"{path.name} has empty body"


def test_samples_use_only_example_domains() -> None:
    for path in sample_paths():
        data = load_json(path)
        sender = str(data["from"])
        assert "example.com" in sender or "example.com" in str(data["to"]), (
            f"{path.name} must use fake example.com addresses"
        )


@pytest.mark.skip(reason="NOTES.md task 4: filter.is_candidate is not implemented")
def test_filter_classifies_samples() -> None:
    """Expected: newsletters and personal mail are rejected; the rest are candidates."""
    raise AssertionError("unreachable")
