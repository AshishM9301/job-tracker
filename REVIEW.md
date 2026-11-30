# Review — task-8 changes since cb37b9c

Scope: the uncommitted task-8 set (`NOTES.md`, `REVIEW.md`, `config.py`,
`logging_setup.py`, `scheduler.py`, `test_scheduler.py`; untracked `test_config.py`
and `test_logging_setup.py`; `prompts/task-8.md` is a workflow input). The
`2e738c2..cb37b9c` cursor/scheduler set was reviewed at HEAD; its NOTE 1 and
NOTE 2 are the inputs closed here. Read-only review: no docker/python/node/npm/pip
commands were run, so NOTES' 142/11 worker tests, 75 web tests, ruff, format,
typecheck, lint, build, compose and fresh-clone results are unverified.

## BLOCKER
None.
- NOTE 1 is closed: `_run_scheduled` now ends with `except Exception` logging only
  `type(exc).__name__` (`worker/src/worker/scheduler.py` 39-42), and `serve`
  applies the same boundary to the startup batch (99-102); neither logs `str(exc)`
  or a traceback, and the scheduler stays alive. Tests cover class-name-only
  logging, survival after a scheduled failure, and startup return 1
  (`worker/tests/test_scheduler.py` 130-193).
- NOTE 2 is closed: `Settings.from_env` rejects non-finite and <0.25 values
  (`worker/src/worker/config.py` 48-51); 0.25 and 3 are accepted, while
  0.24/0/-1/nan/inf/-inf/abc are rejected (`worker/tests/test_config.py` 21-33).

## SHOULD FIX
None.

## NOTE
1. **Redaction stops at the log message.** `EmailRedactionFilter` rewrites
   `record.msg`/`args` (`worker/src/worker/logging_setup.py` 32-49) but not
   `exc_info`/`exc_text`, so a future `logger.exception` or an uncaught traceback
   still prints exception text. `cli.main` catches only `KeyboardInterrupt`
   (`worker/src/worker/cli.py` 35-38), and scheduler construction/start/shutdown
   sit outside the batch guards (`scheduler.py` 91-112). No current
   `logger.exception` call exists, so this is defence-in-depth. Suggested:
   redact the fully formatted record in a `Formatter` (including exception
   output) and/or add a class-name-only boundary in `cli.main`.
2. **Token redaction has gaps.** `_TOKEN_KV_RE` covers authorization/token/
   api-key keys only (`logging_setup.py` 23-26); `password=`, `secret=`,
   `client_secret=` and `database_url=` are not redacted, and
   `Authorization: Basic <base64>` leaves the base64 value because the pattern
   stops at whitespace. A `DATABASE_URL` with no dot in the host also escapes
   `_EMAIL_RE`. Suggested: extend the key list, consume the rest of an
   authorization header, and add sentinel tests. No current log line does this.
3. **Scheduler construction is still ungated.** Validation blocks nan/inf, but
   `build_scheduler` remains outside `serve`'s `try` (`scheduler.py` 91), and a
   huge finite interval (e.g. 1e300) is accepted and would overflow `timedelta`
   in `IntervalTrigger`; the resulting traceback is uncaught. Suggested: build
   the scheduler inside the guarded block or cap the interval. Execution
   unverified.
4. **Two scheduler tests can hang.** The survival test depends on a 0.05 s
   wall clock and has no timeout (`test_scheduler.py` 144-175); if the job
   stops firing, it waits forever.
   The startup test's `assert not sched.running` (193) is vacuous because that
   scheduler was never started. Suggested: bounded wait/watchdog, assert a
   started flag, and add SIGTERM-during-batch and handler-restore coverage.
5. **Prior optional NOTE 3 remains:** cursor `toLowerCase()`/Postgres `lower()`
   parity, pre-fetch double-click `cursorStack`, untested `orderByFor`/
   posted_date asc, task-6 detail/notes/mutation tests, task-5 history stack.
   Task 8 did not touch these.

## Verified
- Privacy/secrets: the diff adds no `.env`/`secrets/` content, real address or
  email data; tests use `example.test` and `postgresql://unused`. The filter
  redacts addresses/bearer/token values and caps messages at 500 chars; scheduler
  logs class names only. Gmail scope, ignores, no-port DB/worker and loopback web
  are unchanged.
- Spec/scope/code quality: `SYNC_INTERVAL_HOURS` finite >=0.25 matches SPEC §11;
  the §7.3 job contract is unchanged; the filter and boundary match task-8
  §4-§5. Only allowed files changed; no schema, migration, contract, package,
  compose, UI or pipeline edit. New code is typed; broad catches are documented
  boundaries (NOTEs 1-4).
- Idempotency/failure isolation: no pipeline/db write changed; ledger, retry,
  fill-empty upserts and per-email isolation are untouched. The new broad catches
  are limited to the two run boundaries; no `BaseException` catch.
- Tests: new tests call the real `Settings.from_env`, real filter and real
  APScheduler/`serve` with fake batches. Execution of all suites is unverified.

SAFE TO COMMIT
STOP
