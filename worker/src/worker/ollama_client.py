"""Minimal Ollama client (host machine, never in Docker).

TODO(NOTES task 3): implement with httpx, timeouts, and no body logging.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

from worker.config import Settings

logger = logging.getLogger(__name__)

TAGS_TIMEOUT_SECONDS = 5.0


@dataclass(frozen=True, slots=True)
class OllamaStatus:
    url: str
    model: str
    reachable: bool
    model_available: bool
    available_models: tuple[str, ...] = ()


class OllamaUnavailableError(RuntimeError):
    """Raised when Ollama or the configured model cannot be used."""


class OllamaClient:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def check(self) -> OllamaStatus:
        """GET /api/tags and verify the configured model is present.

        TODO(NOTES task 3). Must raise OllamaUnavailableError with an actionable
        message (is Ollama running on the host? was the model pulled?).
        """
        raise NotImplementedError("OllamaClient.check (NOTES.md task 3)")

    def chat_json(self, system_prompt: str, user_content: str, schema: dict[str, object]) -> str:
        """POST /api/chat with format=schema, temperature=0, stream=false.

        TODO(NOTES task 3). Returns the raw JSON string from the model; parsing
        and validation belong to extractor.py.
        """
        raise NotImplementedError("OllamaClient.chat_json (NOTES.md task 3)")
