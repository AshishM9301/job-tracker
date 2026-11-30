# Task 7 — scheduling + CSV export re-verification

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Implement **only NOTES.md task 7**. Read this whole prompt, then
`SPEC.md` §0, §7.1–§7.3, §9 (`jobs.exportCsv`), §11 and §12 (decision 16), and
`NOTES.md` task 7 + Conventions before editing anything.

`REVIEW.md` still lists the year-zero cursor finding as SHOULD FIX, but the
working tree already contains the fix (`web/src/server/jobs/cursor.ts:36`
rejects `year < 1`; `cursor.test.ts:164-187` covers year-zero and year-one
boundaries) and `NOTES.md` records 75 passing web tests. Treat that review item
as stale and do **not** edit any cursor file. Task 7 is not blocked.

Do not start task 8, 9 or 10. Do not implement `jobs.create`, `jobs.delete`,
`emails.list`, Redis, a "Sync now" button or Gmail drafts.

---

## 1. Goal

Deliver the task 7 definition of done from `NOTES.md`:

1. `worker/src/worker/scheduler.py` — an APScheduler `BackgroundScheduler` with
   one interval job, run-on-start, `max_instances=1`, `coalesce=True`,
   `misfire_grace_time=300`, a process-wide batch lock and graceful SIGTERM
   shutdown.
2. `worker/src/worker/run.py` — `run_scheduler()` delegates to the real
   scheduler; `run_once()` behaviour and exit codes stay unchanged.
3. Scheduler tests using **fake batches only** — no Gmail, no Ollama, no
   database, no real mailbox, no `secrets/`.
4. Verify the Docker `CMD` still means scheduler mode. It should already be
   `["python", "-m", "worker"]`; change it only if the current file is wrong.
5. Re-verify the already-implemented `jobs.exportCsv`: filtered row count,
   RFC 4180 escaping, 5,000-row guard and UTC filename. **Do not re-implement
   the export.** If it is defective, stop and report the exact failure.

`SYNC_INTERVAL_HOURS=0.25` is the task-7 test interval: the built trigger must
be exactly 15 minutes (900 seconds), and a fake-batch unit test must prove the
batch runs once on start and again after the interval.

---

## 2. Hard rules (non-negotiable)

- **Scope.** Only the files in §3. If a change outside them is needed, stop and
  report instead of editing.
- **No live Gmail or Ollama.** Do not run a real batch, do not start the
  `worker` compose service, and do not read, request or reproduce the owner's
  mailbox. Scheduler tests inject fake batch callables. Live Gmail OAuth remains
  pending owner action.
- **Secrets.** Never print, `Get-Content`, `cat` or echo `.env`. Never read or
  write `secrets/`. Never run `docker compose config` or
  `docker compose exec db env`. Build and run the worker with plain
  `docker run` from the image, **not** `docker compose run worker`, so the
  `secrets/` bind mounts are never attached. If a command prints a connection
  string or password, do not paste it into NOTES or the report.
- **Containers only.** All Python/pytest/ruff commands run in the worker
  container. Never run host Python, `pytest`, `pip`, `ruff`, `npm`, `npx`,
  `node`, `tsc`, `vitest` or `psql`. The CSV re-verification is a web check and
  runs in the existing web builder container or the running web app; never host
  Node or Python.
- **No schema, migration, contract, package or compose change.** APScheduler
  `3.10.4` is already pinned in `worker/requirements.txt`. Do not edit
  `schema.ts`, `drizzle/`, `contracts.ts`, the tRPC routers, `package.json`,
  `package-lock.json`, `docker-compose.yml` or the web Dockerfile.
- **Privacy.** Scheduler logs may contain only job IDs, counts, durations,
  signal numbers and exception class names. Never log a batch error string,
  email body, subject, sender, address or snippet.
- **Web binding.** Keep the compose mapping
  `127.0.0.1:${WEB_PORT:-3000}:3000`. If port 3000 is held by another project,
  set `$env:WEB_PORT=3001` for this session; never stop the other project. Do
  not run `docker compose down -v`.
- **No commits.** Leave everything uncommitted. Do not `git add` or
  `git commit`.

---

## 3. Scope — files that may be edited

Create:

- `worker/tests/test_scheduler.py`

Edit:

- `worker/src/worker/scheduler.py`
- `worker/src/worker/run.py`
- `worker/tests/test_run.py` (add the delegation test)
- `NOTES.md`

Verify only; do not edit unless a real defect is found, in which case stop and
report:

- `worker/Dockerfile` — `CMD ["python", "-m", "worker"]` is already scheduler
  mode.
- `worker/requirements.txt` — APScheduler is already present.
- `worker/src/worker/config.py` — `SYNC_INTERVAL_HOURS` is already parsed as a
  positive float.
- `docker-compose.yml` — the `worker` service already supplies
  `SYNC_INTERVAL_HOURS` and `restart: unless-stopped`.
- `web/src/server/jobs/csv.ts`, `web/src/server/jobs/queries.ts`,
  `web/src/server/jobs/csv.test.ts`,
  `web/src/server/trpc/routers/jobs.ts` — `jobs.exportCsv` already exists.
- `web/src/components/jobs/JobsView.tsx` — the Export CSV button already calls
  the mutation.

Do **not** edit `pipeline.py`, `db.py`, `gmail_client.py`, `ollama_client.py`,
`extractor.py`, `cli.py`, `logging_setup.py`, `__main__.py`, any test fixture,
`SPEC.md`, `REVIEW.md`, or any web file other than `NOTES.md`.

---

## 4. Environment

- Windows + PowerShell. Run every command from
  `E:\projects\endev\job-tracker`, one at a time.
- Build the worker image after every edit:
  `docker build -t job-tracker-worker ./worker`.
- Run checks in that image:
  `docker run --rm job-tracker-worker pytest`,
  `docker run --rm job-tracker-worker ruff check --no-cache .`,
  `docker run --rm job-tracker-worker ruff format --check --no-cache .`.
  `--no-cache` is required because the image runs as a non-root user and cannot
  write `/app/.ruff_cache`.
- Do not use `docker compose run --rm --no-deps worker ...`; it still mounts
  `secrets/`. Plain `docker run` is sufficient because the image copies `src/`
  and `tests/`.
- For the CSV re-verification only, use `docker compose up -d db migrate web`
  and the existing `job-tracker-web-builder` image. Do not start the worker.
- If you start `web` only for verification, you may leave it running and report
  the URL; do not stop unrelated containers.

---

## 5. Scheduler implementation

### 5.1 `worker/src/worker/scheduler.py`

Replace the stub with this shape (adapt names/types only if the local code
requires it):

```python
"""APScheduler wiring (SPEC.md §7.3)."""

from __future__ import annotations

import logging
import signal
import threading
from collections.abc import Callable
from typing import Any

import psycopg
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger

from worker.config import Settings
from worker.gmail_client import GmailError
from worker.ollama_client import OllamaUnavailableError
from worker.pipeline import run_batch

logger = logging.getLogger(__name__)

BATCH_JOB_ID = "gmail-sync"
RUN_LEVEL_ERRORS = (OllamaUnavailableError, GmailError, psycopg.OperationalError)
BatchFn = Callable[[Settings], Any]

_batch_lock = threading.Lock()


def _run_scheduled(settings: Settings, batch_fn: BatchFn) -> None:
    """One scheduled run. The non-blocking lock prevents overlap."""
    if not _batch_lock.acquire(blocking=False):
        logger.warning("scheduled batch skipped: previous batch still running")
        return
    try:
        batch_fn(settings)
    except RUN_LEVEL_ERRORS as exc:
        # Class name only: never log the exception text or email content.
        logger.error("scheduled batch aborted: %s", type(exc).__name__)
    finally:
        _batch_lock.release()


def build_scheduler(
    settings: Settings,
    *,
    batch_fn: BatchFn = run_batch,
    trigger: IntervalTrigger | None = None,
) -> BackgroundScheduler:
    """Return a configured, not started scheduler with exactly one job."""
    scheduler = BackgroundScheduler()
    scheduler.add_job(
        _run_scheduled,
        trigger=trigger or IntervalTrigger(hours=settings.sync_interval_hours),
        args=(settings, batch_fn),
        id=BATCH_JOB_ID,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
        replace_existing=True,
    )
    return scheduler


def _make_stop_handler(stop_event: threading.Event):
    def handle(signum: int, frame: Any) -> None:
        logger.info("shutdown requested: signal %s", signum)
        stop_event.set()

    return handle


def serve(
    settings: Settings,
    *,
    batch_fn: BatchFn = run_batch,
    scheduler: BackgroundScheduler | None = None,
    stop_event: threading.Event | None = None,
    install_signal_handler: bool = True,
    poll_seconds: float = 0.5,
) -> int:
    """Run once at startup, then on the interval, until SIGTERM."""
    stop = stop_event if stop_event is not None else threading.Event()
    previous = None
    if install_signal_handler:
        previous = signal.signal(signal.SIGTERM, _make_stop_handler(stop))

    sched = scheduler if scheduler is not None else build_scheduler(settings, batch_fn=batch_fn)

    try:
        try:
            batch_fn(settings)  # run once at startup, before the first interval
        except RUN_LEVEL_ERRORS as exc:
            logger.error("startup batch aborted: %s", type(exc).__name__)
            return 1

        if not stop.is_set():
            sched.start()
            while not stop.wait(poll_seconds):
                pass
    finally:
        if sched.running:
            sched.shutdown(wait=True)
        if install_signal_handler:
            signal.signal(signal.SIGTERM, previous)

    return 0
```

Requirements:

- Exactly one job, id `gmail-sync`.
- Trigger is `IntervalTrigger(hours=settings.sync_interval_hours)` in
  production; the optional `trigger` argument exists only so tests can use a
  short interval.
- `max_instances=1`, `coalesce=True`, `misfire_grace_time=300`.
- The startup batch runs synchronously before the scheduler starts. A run-level
  startup failure returns 1 and never starts the scheduler (SPEC §7.1: fail
  fast; compose restart policy handles retries).
- Scheduled run-level failures log the class name and keep the scheduler alive.
- SIGTERM sets the stop event; `serve` then calls `shutdown(wait=True)` so a
  running batch can finish, restores the previous signal handler and returns 0.
- Do not catch bare `except:` or broad `except Exception`.

### 5.2 `worker/src/worker/run.py`

Keep `run_once()` exactly as it is. Replace the `run_scheduler()` stub with
delegation:

```python
from worker import scheduler

def run_scheduler(settings: Settings) -> int:
    """Run one batch at startup, then one per SYNC_INTERVAL_HOURS until SIGTERM."""
    return scheduler.serve(settings)
```

Do not duplicate the scheduler loop in `run.py`. `cli.py` and `__main__.py`
must remain unchanged.

### 5.3 Docker

Verify (do not edit unless wrong):

- `worker/Dockerfile` ends with `CMD ["python", "-m", "worker"]`, which selects
  `run_scheduler` without `--once`.
- `docker-compose.yml` passes `SYNC_INTERVAL_HOURS` and keeps
  `restart: unless-stopped`.
- `worker/requirements.txt` pins APScheduler.

There is no `ports:` mapping for the worker. Keep it that way.

---

## 6. Scheduler tests

Create `worker/tests/test_scheduler.py` with no network, no database and no
credentials. Reuse the `Settings` construction style from `test_run.py`.

Required cases:

1. **Configuration.** Build with
   `Settings(..., sync_interval_hours=0.25, ...)` and assert:
   - exactly one job and its id is `BATCH_JOB_ID`;
   - `job.trigger` is an `IntervalTrigger` with
     `interval == timedelta(seconds=900)` (0.25 h);
   - `job.max_instances == 1`, `job.coalesce is True`,
     `job.misfire_grace_time == 300`.
2. **Run-on-start then interval.** Use a fake batch that appends to a list and
   sets a `threading.Event` on the second call. Pass
   `trigger=IntervalTrigger(seconds=0.05)`, `stop_event=...`,
   `install_signal_handler=False`, `poll_seconds=0.01` to `serve`. Assert:
   - `serve` returns 0;
   - the fake batch ran at least twice;
   - the real scheduler is no longer running afterwards.
   This is the unit-test equivalent of `SYNC_INTERVAL_HOURS=0.25`; do not wait
   15 minutes in a test.
3. **Startup failure.** Parametrize `OllamaUnavailableError`,
   `GmailAuthError` and `psycopg.OperationalError`. A fake batch raises the
   error; `serve` returns 1, the fake ran once, and the scheduler was never
   started. Do not assert on exception text.
4. **Overlap lock.** Acquire `_batch_lock` manually with
   `blocking=False`, call `_run_scheduled(settings, fake_batch)`, and assert the
   fake batch did **not** run; release the lock in `finally`.
5. **Privacy on scheduled failure.** A fake batch raises
   `GmailTransientError("secret-body-marker")`; with `caplog`, assert
   `"GmailTransientError"` appears and `"secret-body-marker"` does not.
6. **SIGTERM.** Install `_make_stop_handler(stop_event)` with
   `signal.signal(signal.SIGTERM, ...)`, send `signal.SIGTERM` to
   `os.getpid()`, assert the event is set within one second, and restore the
   previous handler in `finally`. The worker image is Linux, so this is safe;
   tests are never run on the host.
7. **Delegation.** In `worker/tests/test_run.py`, monkeypatch
   `worker.scheduler.serve` and assert `run_scheduler(settings)` returns its
   value and receives the same settings. Keep the existing `run_once` tests
   green.

Do not add a test dependency. Do not start threads that are not joined or
stopped before the test ends. Do not use a real 15-minute sleep.

---

## 7. CSV export re-verification (no re-implementation)

`jobs.exportCsv` already exists. Verify it, do not rewrite it.

### 7.1 Code review

Confirm in `web/src/server/jobs/queries.ts` and `csv.ts`:

- `MAX_EXPORT_ROWS = 5_000`;
- the query uses `.limit(MAX_EXPORT_ROWS + 1)` and throws `BAD_REQUEST` above
  5,000;
- the same `buildJobsWhere(filters)` as `jobs.list` is used;
- RFC 4180 quoting for comma, quote, CR and LF; CRLF line endings and trailing
  CRLF;
- `csvFilename(new Date())` uses the UTC date;
- the CSV renders the stored `jobs.link` unchanged (no reconstruction, no
  tracking parameters added).

Do **not** insert 5,001 rows to exercise the guard. Report it as
"inspected, not exercised".

### 7.2 Manual filtered export check (fake rows only)

Start only the database, migration and web:

```powershell
docker compose up -d db migrate web
docker compose ps migrate
```

`migrate` must show `Exited (0)`. Then:

1. Create a per-run token `task7-<8 hex chars>`.
2. Insert exactly three fake rows with `dedupe_key` values
   `$token-1` … `$token-3`, unique clean links, and one company value
   `Acme, Inc. "North"` so quoting is exercised. Example values:
   - title `$token Backend, Engineer`, company
     `Acme, Inc. "North"`, status `applied`;
   - title `$token Data Engineer`, company `Beta Corp`, status `new`;
   - title `$token Platform Engineer`, company `Gamma, LLC`, status `saved`.
   Use `docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d
   "$POSTGRES_DB" -v ON_ERROR_STOP=1'` and pipe the SQL via stdin. Do not print
   the env values.
3. Open `http://127.0.0.1:${WEB_PORT:-3000}/?q=$token&limit=25`. The table must
   show exactly three rows.
4. Click **Export CSV**, save the download, and in PowerShell run
   `Import-Csv` on the file. Assert:
   - `Count` is 3 (header excluded);
   - the `Acme, Inc. "North"` company round-trips exactly;
   - the stored links appear unchanged and contain no `utm_`/`trk`;
   - the filename matches `jobs-<UTC date>.csv`.
5. Delete only the seeded rows:
   `DELETE FROM jobs WHERE dedupe_key LIKE '$token-%';`
   Expect `DELETE 3`. Do not truncate, drop or `down -v`.
6. Remove the downloaded CSV from the temp folder.

If no browser is available, report `CSV manual: not run — no browser` and do
not claim it passed. The existing `csv.test.ts` cases still run in the web
suite.

---

## 8. Tests to run

### 8.1 Worker (every check in the worker image)

```powershell
docker build -t job-tracker-worker ./worker
docker run --rm job-tracker-worker pytest
docker run --rm job-tracker-worker ruff check --no-cache .
docker run --rm job-tracker-worker ruff format --check --no-cache .
```

All must pass. Report the exact new count; the worker suite size has changed
across sessions, so do not copy an old number. DB and LLM tests are skipped
unless opted in; do not enable them.

Container smoke for the image and trigger (no secrets, no network):

```powershell
docker run --rm job-tracker-worker python -c "from datetime import timedelta; from worker.config import Settings; from worker.scheduler import build_scheduler; s = Settings(database_url='postgresql://unused', ollama_url='http://127.0.0.1:1', ollama_model='unused', sync_interval_hours=0.25, gmail_credentials_file='/nonexistent', gmail_token_file='/nonexistent', gmail_lookback_days=7, log_level='INFO'); j = build_scheduler(s).get_jobs()[0]; assert j.trigger.interval == timedelta(seconds=900); assert j.max_instances == 1; assert j.coalesce is True; assert j.misfire_grace_time == 300; print('scheduler config ok')"
```

### 8.2 Web CSV re-verification

Rebuild the check image only if `web/` changed (it should not):

```powershell
docker build --target builder -t job-tracker-web-builder ./web
docker run --rm job-tracker-web-builder npm test
docker run --rm job-tracker-web-builder npm run typecheck
docker run --rm job-tracker-web-builder npm run lint
docker run --rm job-tracker-web-builder npm run build
```

The existing suite had 75 passing tests. All must still pass.

### 8.3 What is explicitly not run

- **No live worker / Gmail batch.** It would mount `secrets/` and read the
  owner's real mailbox. The fake-batch tests prove run-on-start, interval,
  overlap lock and SIGTERM handling. Report this plainly.
- **No 5,001-row guard execution.** Inspect the code and say so.
- **No Ollama or database-dependent worker tests.** They are opt-in and not
  needed for the scheduler.

---

## 9. NOTES.md

Update `NOTES.md`:

- Mark `### [x] 7. scheduling + CSV export` checked.
- Set current status to "Tasks 1–7 complete"; next action task 8. Keep "live
  Gmail access pending owner action".
- Add a `## Session notes — task 7 (scheduler + CSV re-verification)` section
  with:
  - files touched and the fact that `run_once`, pipeline, schema, contracts,
    compose and web code were untouched;
  - the scheduler contract (one `gmail-sync` job, 0.25 h = 900 s,
    `max_instances=1`, `coalesce=True`, `misfire_grace_time=300`, startup run,
    non-blocking lock, SIGTERM → `shutdown(wait=True)` → exit 0);
  - the fake-batch tests added and the exact pytest/ruff results;
  - the CSV code-review result and the manual three-row export result, or
    "not run — no browser";
  - the explicit not-run items from §8.3 and why;
  - a note that `REVIEW.md`'s year-zero item is stale because the fix is in the
    working tree and covered by tests.
- Do not commit anything.

---

## 10. Report format

Reply with exactly this shape, short and factual:

```text
Task 7 complete.

Done:
- Scheduler: <one line>
- Worker entry point: <one line>
- CSV re-verification: <one line>

Files:
- <created/edited paths>

Verification:
- worker pytest: <N passed, N skipped>
- worker ruff: <pass/fail>
- worker format: <pass/fail>
- scheduler container smoke: <pass/fail/not run>
- web tests: <N passed>
- typecheck: <pass/fail>
- lint: <pass/fail>
- build: <pass/fail>
- CSV manual: <pass/not run — reason>
- live worker/Gmail: not run — would read the real mailbox; fake-batch tests cover startup/interval/SIGTERM

NOTES.md: updated, not committed.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Do not
include `.env` values, connection strings, tokens, real email data or long logs.

STOP
