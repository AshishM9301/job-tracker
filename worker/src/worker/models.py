"""Strict models for the LLM contract (SPEC.md §6).

The JSON Schema sent to Ollama is generated from these models, so the document
and the runtime cannot drift. Validation is strict: extra keys are rejected.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

EmailType = Literal[
    "job_alert",
    "recruiter_message",
    "interview_invite",
    "application_update",
    "rejection",
    "other",
]

StatusSignal = Literal["applied", "screening", "interview", "offer", "rejected"]


class ExtractedJob(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=200)
    company: str = Field(min_length=1, max_length=200)
    location: str | None = Field(default=None, max_length=200)
    link: str | None = Field(default=None, max_length=2000)
    apply_email: str | None = Field(default=None, max_length=320)


class Extraction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_job_related: bool
    email_type: EmailType
    # Required and nullable: the schema must list it, and the model must emit
    # null when the email carries no explicit status signal.
    status_signal: StatusSignal | None
    # No default: SPEC §6.1 requires `jobs` in the generated schema.
    jobs: list[ExtractedJob] = Field(max_length=25)


class ResolvedLink(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job: int = Field(ge=0, le=24)
    link: int | None = Field(default=None, ge=0)


class LinkResolution(BaseModel):
    model_config = ConfigDict(extra="forbid")

    links: list[ResolvedLink] = Field(max_length=25)


def extraction_json_schema() -> dict[str, object]:
    """Schema passed as `format` to Ollama's /api/chat."""
    return Extraction.model_json_schema()
