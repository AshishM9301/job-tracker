# Review — uncommitted fix-2 + task-7 changes

Scope: the year-zero cursor fix and the task-7 scheduler changes, uncommitted
since `2e738c2`. The task-6 board + task-5 pagination fixes are committed at
`2e738c2`; the five findings in the previous review are closed. Read-only review:
no docker/node/npm/pip commands were run, so NOTES.md's 75/124-test, ruff,
typecheck, lint, build and CSV-manual results are unverified. The 5,001-row
export guard was inspected only.

## BLOCKER
None.
- Year-zero is rejected before SQL: `isValidTimestamp` returns false for
  `year < 1` (`web/src/server/jobs/cursor.ts` 34-36) and `dateValue` accepts only
  null or a four-digit year >= 1 (58-65). `decodeCursor` and `encodeCursor` both
  reject `0000-...`, and year 1 round-trips (`cursor.test.ts` 164-191). No
  crafted cursor reaches `$1::date` / `$1::timestamptz`.
- Scheduler matches SPEC §7.3 and task-7 §5: one `gmail-sync` `IntervalTrigger`
  job with `max_instances=1`, `coalesce=True`, `misfire_grace_time=300`
  (`worker/src/worker/scheduler.py` 43-61); startup batch before
  `scheduler.start()`; non-blocking process lock (29-40); run-level failures log
  the class name only; SIGTERM sets the stop event and `shutdown(wait=True)` runs
  in `finally` (72-106); `run_scheduler` delegates (`worker/src/worker/run.py`
  38-40). `run_once` is unchanged.
- Prior findings 1-5 (optimistic target guard, drop guard, stale cursor,
  cursor validation, predicate SQL tests) are resolved in `2e738c2`.

## SHOULD FIX
None.

## NOTE
1. **Unexpected scheduled exceptions bypass the class-name-only guard.**
   `_run_scheduled` catches only `RUN_LEVEL_ERRORS` (`scheduler.py` 36); anything
   else escapes and APScheduler's default job-error log includes the traceback
   and exception text. Expected Gmail/Ollama/DB run-level paths are caught and
   pipeline per-email paths are typed, so this is defense-in-depth. The task-7
   prompt forbids a broad catch; task 8 should confirm that no unexpected path
   can carry email content.
2. **`SYNC_INTERVAL_HOURS` validation is looser than SPEC §11.**
   `Settings.from_env` (`worker/src/worker/config.py` 41-47) accepts any positive
   value, including `nan`/`inf`,
   while SPEC §11 says min 0.25. A low value schedules more often than specified,
   and `nan`/`inf` make `IntervalTrigger` raise from `build_scheduler`, outside
   `serve`'s `try`. Pre-existing and outside the task-7 edit scope; task 8
   should require a finite value >= 0.25.
3. **Prior optional NOTEs remain open and unchanged:** JS `toLowerCase()` vs
   Postgres `lower()` parity (`cursor.ts` 66, 91-94); a pre-fetch double-click
   can push/pop `cursorStack` twice (`JobsView.tsx` 141-154); `orderByFor` and
   posted_date asc are not behavior-tested; task-6 detail read / notes blur /
   mutation tests and task-5 #8 history stack.

## Verified
- Scope: fix-2 touched only `cursor.ts`, `cursor.test.ts` and `NOTES.md`; task-7
  touched only `scheduler.py`, `run.py`, `test_run.py`, new `test_scheduler.py`
  and `NOTES.md`. No schema, migration, contract, package, compose or other web
  change, and no task-8/9/10 work.
- Privacy/secrets: the diff contains no `.env`/`secrets/` content, email body,
  subject, address or new sensitive logging. Scheduler logs contain signal
  numbers, job IDs and exception class names only. The Gmail scope remains
  `gmail.readonly`; the worker has no published port; ignores still cover
  credentials and tokens.
- SQL/idempotency: cursor values remain bound (`$n`); no new raw SQL. The batch
  ledger and 5,000-row export guard are untouched; startup + interval runs stay
  idempotent via the existing ledger.
- CSV: `queries.ts` 108-139 and `csv.ts` 22-51 match task-7 §7.1: 5,000-row cap
  with `BAD_REQUEST`, shared `buildJobsWhere`, RFC 4180 quoting with CRLF and a
  trailing CRLF, UTC filename, stored link unchanged. The manual 3-row export is
  unverified.
- Tests: new cursor cases exercise the real encode/decode helpers; scheduler
  tests use fake batches only (no network, DB, Gmail or secrets), and the
  delegation test monkeypatches `worker.scheduler.serve`. Execution of all
  suites is unverified.

SAFE TO COMMIT
