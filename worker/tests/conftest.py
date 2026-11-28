from __future__ import annotations

from pathlib import Path

import pytest

from tests.helpers import SAMPLES_DIR


@pytest.fixture(scope="session")
def samples_dir() -> Path:
    return SAMPLES_DIR
