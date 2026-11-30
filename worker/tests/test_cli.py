"""CLI mode dispatch tests. Settings use throwaway values only."""

from __future__ import annotations

import pytest
from worker import cli


@pytest.fixture(autouse=True)
def _base_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql://unused")
    monkeypatch.setenv("REDIS_URL", "redis://redis.invalid:6379/0")


@pytest.fixture
def dispatched(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    calls: list[str] = []

    monkeypatch.setattr(cli, "configure_logging", lambda level: None)
    monkeypatch.setattr(cli, "run_once", lambda settings: calls.append("once") or 0)
    monkeypatch.setattr(cli, "run_queue", lambda settings: calls.append("queue") or 0)
    monkeypatch.setattr(cli, "run_scheduler", lambda settings: calls.append("scheduler") or 0)
    return calls


def test_queue_flag_dispatches_run_queue(dispatched: list[str]) -> None:
    assert cli.main(["--queue"]) == 0
    assert dispatched == ["queue"]


def test_no_flag_dispatches_run_scheduler(dispatched: list[str]) -> None:
    assert cli.main([]) == 0
    assert dispatched == ["scheduler"]


def test_once_flag_dispatches_run_once(dispatched: list[str]) -> None:
    assert cli.main(["--once"]) == 0
    assert dispatched == ["once"]


def test_once_and_queue_are_mutually_exclusive(dispatched: list[str]) -> None:
    with pytest.raises(SystemExit) as caught:
        cli.main(["--once", "--queue"])
    assert caught.value.code == 2
    assert dispatched == []
