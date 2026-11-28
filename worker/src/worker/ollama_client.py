"""Minimal Ollama client (host machine, never in Docker).

Only URLs, model names, status codes and exception classes are logged. Request
and response bodies — including email content — are never logged.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

import httpx

from worker.config import Settings

logger = logging.getLogger(__name__)

TAGS_TIMEOUT_SECONDS = 5.0
CHAT_CONNECT_TIMEOUT_SECONDS = 5.0
CHAT_READ_TIMEOUT_SECONDS = 120.0
CHAT_WRITE_TIMEOUT_SECONDS = 10.0
CHAT_POOL_TIMEOUT_SECONDS = 5.0
LATEST_TAG = ":latest"


@dataclass(frozen=True, slots=True)
class OllamaStatus:
    url: str
    model: str
    reachable: bool
    model_available: bool
    available_models: tuple[str, ...] = ()


class OllamaUnavailableError(RuntimeError):
    """Raised when Ollama or the configured model cannot be used."""


def _normalise_model(name: str) -> str:
    """Compare names with or without an explicit ``:latest`` tag."""
    name = name.strip()
    if name.endswith(LATEST_TAG):
        return name[: -len(LATEST_TAG)]
    return name


class OllamaClient:
    def __init__(self, settings: Settings, *, client: httpx.Client | None = None) -> None:
        self._settings = settings
        self._client = client if client is not None else httpx.Client()

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> OllamaClient:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def check(self) -> OllamaStatus:
        """GET /api/tags and verify the configured model is present.

        Raises OllamaUnavailableError with an actionable message when Ollama is
        unreachable, returns an error status, or the model has not been pulled.
        """
        url = self._settings.ollama_url
        try:
            response = self._client.get(f"{url}/api/tags", timeout=TAGS_TIMEOUT_SECONDS)
        except httpx.RequestError as exc:
            raise OllamaUnavailableError(
                f"Ollama not reachable at {url} — is it running on the host? "
                f"({type(exc).__name__})"
            ) from exc
        if response.status_code >= 400:
            raise OllamaUnavailableError(
                f"Ollama at {url} returned HTTP {response.status_code} for /api/tags"
            )
        try:
            payload = response.json()
        except ValueError as exc:
            raise OllamaUnavailableError(
                f"Ollama at {url} returned a non-JSON response for /api/tags"
            ) from exc

        models = payload.get("models") if isinstance(payload, dict) else None
        available = tuple(
            str(item.get("name", "")).strip()
            for item in (models or [])
            if isinstance(item, dict) and item.get("name")
        )
        wanted = _normalise_model(self._settings.ollama_model)
        if wanted.casefold() not in {_normalise_model(name).casefold() for name in available}:
            listed = ", ".join(available) or "none"
            raise OllamaUnavailableError(
                f"Ollama model {self._settings.ollama_model!r} is not available at {url} "
                f"(available: {listed}). Pull it on the host with: "
                f"ollama pull {self._settings.ollama_model}"
            )
        logger.debug("Ollama check ok at %s: %d model(s)", url, len(available))
        return OllamaStatus(
            url=url,
            model=self._settings.ollama_model,
            reachable=True,
            model_available=True,
            available_models=available,
        )

    def chat_json(self, system_prompt: str, user_content: str, schema: dict[str, object]) -> str:
        """POST /api/chat with format=schema, temperature=0, stream=false.

        Returns the raw ``message.content`` string. Parsing/validation is the
        caller's job; transport errors are left for the caller to classify.
        """
        timeout = httpx.Timeout(
            connect=CHAT_CONNECT_TIMEOUT_SECONDS,
            read=CHAT_READ_TIMEOUT_SECONDS,
            write=CHAT_WRITE_TIMEOUT_SECONDS,
            pool=CHAT_POOL_TIMEOUT_SECONDS,
        )
        payload = {
            "model": self._settings.ollama_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            "format": schema,
            "stream": False,
            "options": {"temperature": 0},
        }
        logger.debug("Ollama /api/chat request: model=%s", self._settings.ollama_model)
        response = self._client.post(
            f"{self._settings.ollama_url}/api/chat", json=payload, timeout=timeout
        )
        response.raise_for_status()
        try:
            content = response.json()["message"]["content"]
        except (KeyError, TypeError, ValueError) as exc:
            raise OllamaUnavailableError("Ollama /api/chat returned no message.content") from exc
        if not isinstance(content, str):
            raise OllamaUnavailableError("Ollama /api/chat returned a non-string message.content")
        return content
