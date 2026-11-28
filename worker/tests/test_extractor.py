"""Extractor tests.

Two layers:
  * offline: every .expected.json must validate against the pydantic contract
    (runs now, no Ollama required);
  * llm: replay each sample through Ollama and compare (task 3).
"""

from __future__ import annotations

import pytest

from tests.helpers import expected_path, load_json, sample_paths
from worker.models import Extraction, extraction_json_schema


@pytest.mark.parametrize("sample", sample_paths(), ids=lambda path: path.stem)
def test_expected_outputs_validate_against_model(sample) -> None:
    expected = load_json(expected_path(sample))
    extraction = Extraction.model_validate(expected)

    assert extraction.is_job_related == expected["is_job_related"]


def test_non_job_fixtures_have_no_jobs() -> None:
    for sample in sample_paths():
        expected = load_json(expected_path(sample))
        if not expected["is_job_related"]:
            assert expected["jobs"] == [], f"{sample.name} must not list jobs"


def test_schema_is_strict_at_the_top_level() -> None:
    schema = extraction_json_schema()

    assert schema["additionalProperties"] is False
    assert set(schema["required"]) == {"is_job_related", "email_type", "jobs"}


@pytest.mark.llm
@pytest.mark.skip(reason="NOTES.md task 3: extractor.extract_email is not implemented")
@pytest.mark.parametrize("sample", sample_paths(), ids=lambda path: path.stem)
def test_extractor_matches_expected(sample) -> None:
    raise AssertionError("unreachable")
