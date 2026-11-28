# syntax=docker/dockerfile:1
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

RUN useradd --create-home --uid 10001 worker

# Dev requirements include pytest and ruff so the task-3 checks can run inside
# the worker image: docker compose run --rm --no-deps worker pytest
COPY requirements.txt requirements-dev.txt ./
RUN pip install --no-cache-dir -r requirements-dev.txt

# Package lives at /app/worker so `python -m worker` resolves without installing.
ENV PYTHONPATH=/app \
    PYTEST_ADDOPTS="-p no:cacheprovider"
COPY src/worker ./worker
COPY pyproject.toml ./
COPY tests ./tests

USER worker

# Scheduler mode. One-shot: docker compose run --rm worker python -m worker.run --once
CMD ["python", "-m", "worker"]
