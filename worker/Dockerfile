# syntax=docker/dockerfile:1
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

RUN useradd --create-home --uid 10001 worker

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Package lives at /app/worker so `python -m worker` resolves without installing.
COPY src/worker ./worker

USER worker

# Scheduler mode. One-shot: docker compose run --rm worker python -m worker.run --once
CMD ["python", "-m", "worker"]
